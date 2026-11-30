import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import {
  copyFile,
  link,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
} from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

import type {
  SkillRecord,
  Tag,
  UpdateSkillStateRequest,
  UserData,
  UserSkillState,
} from '../shared/types.js';
import {
  BUILTIN_TAGS,
  classifySkillRules,
  ensureBuiltInTags,
} from './tagger.js';

const STORE_VERSION = 2;
export const MAX_NOTE_LENGTH = 10_000;
const MISSING_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;
// A single LaunchAgent owns the file; this coordinates its in-process instances.
const pathOperationTails = new Map<string, Promise<void>>();

export type StoreErrorCode =
  | 'NOT_LOADED'
  | 'INVALID_DATA'
  | 'UNSUPPORTED_VERSION'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'PERSISTENCE_ERROR';

export class StoreError extends Error {
  constructor(
    readonly code: StoreErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'StoreError';
  }
}

export interface UserStoreOptions {
  now?: () => Date;
  generateId?: () => string;
  beforeRename?: (
    temporaryPath: string,
    dataPath: string,
  ) => void | Promise<void>;
  syncDirectory?: (directory: string) => Promise<void>;
  linkFile?: (existingPath: string, newPath: string) => Promise<void>;
}

export class UserStore {
  readonly #dataPath: string;
  readonly #now: () => Date;
  readonly #generateId: () => string;
  readonly #beforeRename: (
    temporaryPath: string,
    dataPath: string,
  ) => void | Promise<void>;
  readonly #syncDirectory: (directory: string) => Promise<void>;
  readonly #linkFile: (existingPath: string, newPath: string) => Promise<void>;
  #data: UserData | null = null;

  constructor(dataPath: string, options: UserStoreOptions = {}) {
    this.#dataPath = resolve(dataPath);
    this.#now = options.now ?? (() => new Date());
    this.#generateId = options.generateId ?? randomUUID;
    this.#beforeRename = options.beforeRename ?? (() => undefined);
    this.#syncDirectory = options.syncDirectory ?? syncDirectory;
    this.#linkFile = options.linkFile ?? link;
  }

  async load(): Promise<UserData> {
    return withPathLock(this.#dataPath, async () => this.#loadUnlocked());
  }

  async #loadUnlocked(): Promise<UserData> {
    let contents: string;
    try {
      contents = await readFile(this.#dataPath, 'utf8');
    } catch (error) {
      if (!isMissingFile(error)) {
        throw new StoreError('PERSISTENCE_ERROR', 'Could not read user data', {
          cause: error,
        });
      }
      const now = this.#timestamp();
      const emptyData = ensureValidBuiltInTags(
        {
          version: STORE_VERSION,
          tags: [],
          disabledRuleKeys: [],
          skills: createSkillRecord(),
          updatedAt: now,
        },
        now,
      );
      await this.#writeData(emptyData);
      this.#data = emptyData;
      return cloneUserData(emptyData);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(contents) as unknown;
    } catch (error) {
      throw new StoreError('INVALID_DATA', 'User data is not valid JSON', {
        cause: error,
      });
    }
    let loadedData: UserData;
    let needsMigrationWrite = false;
    if (isRecord(parsed) && parsed.version === 1) {
      const legacyData = validateLegacyUserData(parsed);
      const now = this.#timestamp({ updatedAt: legacyData.updatedAt });
      loadedData = migrateLegacyUserData(legacyData, now);
      needsMigrationWrite = true;
    } else {
      loadedData = validateUserData(parsed);
    }
    await this.#cleanupStaleArtifacts();
    if (needsMigrationWrite) await this.#writeData(loadedData);
    this.#data = loadedData;
    return cloneUserData(loadedData);
  }

  async createTag(name: string): Promise<Tag> {
    return this.#mutate((data) => {
      const normalizedName = this.#tagName(data, name);
      const now = this.#timestamp(data);
      const id = this.#generateId();
      if (
        typeof id !== 'string' ||
        id.trim().length === 0 ||
        id.startsWith('builtin:') ||
        data.tags.some((tag) => tag.id === id)
      ) {
        throw new StoreError(
          'VALIDATION_ERROR',
          'Generated tag ID must be non-empty, unique, and outside the built-in namespace',
        );
      }
      const tag: Tag = {
        id,
        name: normalizedName,
        ruleKey: null,
        createdAt: now,
        updatedAt: now,
      };
      data.tags.push(tag);
      data.updatedAt = now;
      return tag;
    });
  }

  async renameTag(tagId: string, name: string): Promise<Tag> {
    return this.#mutate((data) => {
      const tag = data.tags.find(({ id }) => id === tagId);
      if (tag === undefined) {
        throw new StoreError('NOT_FOUND', `Unknown tag: ${tagId}`);
      }
      const normalizedName = this.#tagName(data, name, tagId);
      const now = this.#timestamp(data);
      tag.name = normalizedName;
      tag.updatedAt = now;
      data.updatedAt = now;
      return tag;
    });
  }

  async reorderTags(orderedTagIds: readonly string[]): Promise<Tag[]> {
    return this.#mutate((data) => {
      if (!Array.isArray(orderedTagIds)) {
        throw new StoreError('VALIDATION_ERROR', 'Tag order must be an array');
      }
      const existingIds = new Set(data.tags.map(({ id }) => id));
      const orderedIds = new Set(orderedTagIds);
      if (
        orderedTagIds.length !== data.tags.length ||
        orderedIds.size !== orderedTagIds.length ||
        orderedTagIds.some(
          (id) => typeof id !== 'string' || !existingIds.has(id),
        )
      ) {
        throw new StoreError(
          'VALIDATION_ERROR',
          'Tag order must contain every existing tag exactly once',
        );
      }
      const byId = new Map(data.tags.map((tag) => [tag.id, tag]));
      data.tags = orderedTagIds.map((id) => {
        const tag = byId.get(id);
        if (tag === undefined) {
          throw new StoreError('VALIDATION_ERROR', `Unknown tag: ${id}`);
        }
        return tag;
      });
      data.updatedAt = this.#timestamp(data);
      return data.tags;
    });
  }

  async updateSkill(
    skillId: string,
    patch: UpdateSkillStateRequest,
  ): Promise<UserSkillState> {
    return this.#mutate((data) => {
      validateSkillUpdate(data, skillId, patch);
      const now = this.#timestamp(data);
      const state = Object.hasOwn(data.skills, skillId)
        ? data.skills[skillId]
        : createSkillState(skillId, now);
      if (state === undefined) {
        throw new StoreError('INVALID_DATA', `Missing skill state: ${skillId}`);
      }
      if (patch.favorite !== undefined) state.favorite = patch.favorite;
      if (patch.tagIds !== undefined) {
        state.tagIds = [...patch.tagIds];
        state.tagsInitialized = true;
      }
      if (patch.note !== undefined) state.note = normalizeLineEndings(patch.note);
      state.updatedAt = now;
      data.skills[skillId] = state;
      data.updatedAt = now;
      return state;
    });
  }

  async deleteTag(tagId: string): Promise<string[]> {
    return this.#mutate((data) => {
      const tag = data.tags.find(({ id }) => id === tagId);
      if (tag === undefined) {
        throw new StoreError('NOT_FOUND', `Unknown tag: ${tagId}`);
      }
      data.tags = data.tags.filter(({ id }) => id !== tagId);
      const now = this.#timestamp(data);
      const updatedSkillIds: string[] = [];
      for (const state of Object.values(data.skills)) {
        if (state.tagIds.includes(tagId)) {
          state.tagIds = state.tagIds.filter((id) => id !== tagId);
          state.updatedAt = now;
          updatedSkillIds.push(state.skillId);
        }
      }
      if (tag.ruleKey !== null && !data.disabledRuleKeys.includes(tag.ruleKey)) {
        data.disabledRuleKeys.push(tag.ruleKey);
      }
      data.updatedAt = now;
      return updatedSkillIds;
    });
  }

  async previewReconcileSeenSkills(
    seenSkills: readonly SkillRecord[],
  ): Promise<UserData> {
    const data = cloneUserData(this.#loadedData());
    return reconcileSeenSkillData(data, seenSkills, this.#timestamp(data));
  }

  async reconcileSeenSkills(
    seenSkills: readonly SkillRecord[],
  ): Promise<UserData> {
    return this.#mutate((data) =>
      reconcileSeenSkillData(data, seenSkills, this.#timestamp(data)),
    );
  }

  #loadedData(): UserData {
    if (this.#data === null) {
      throw new StoreError(
        'NOT_LOADED',
        'UserStore.load() must be called before use',
      );
    }
    return this.#data;
  }

  #timestamp(data?: Pick<UserData, 'updatedAt'>): string {
    const clockTime = this.#now().getTime();
    const baseline =
      data === undefined ? Number.NEGATIVE_INFINITY : Date.parse(data.updatedAt);
    return new Date(Math.max(clockTime, baseline)).toISOString();
  }

  #tagName(data: UserData, name: string, ignoredId?: string): string {
    if (typeof name !== 'string') {
      throw new StoreError('VALIDATION_ERROR', 'Tag name must be a string');
    }
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      throw new StoreError('VALIDATION_ERROR', 'Tag name must not be empty');
    }
    const key = categoryNameKey(trimmed);
    if (
      data.tags.some(
        (tag) => tag.id !== ignoredId && categoryNameKey(tag.name) === key,
      )
    ) {
      throw new StoreError('VALIDATION_ERROR', 'Tag name must be unique');
    }
    return trimmed;
  }

  #mutate<Result>(mutation: (data: UserData) => Result): Promise<Result> {
    return withPathLock(this.#dataPath, async () => {
      this.#loadedData();
      const draft = await this.#readExistingData();
      const result = mutation(draft);
      const validatedDraft = validateUserData(draft);
      await this.#writeData(validatedDraft);
      this.#data = validatedDraft;
      return result === draft
        ? (cloneUserData(validatedDraft) as Result)
        : structuredClone(result);
    });
  }

  async #readExistingData(): Promise<UserData> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(this.#dataPath, 'utf8')) as unknown;
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new StoreError('INVALID_DATA', 'User data is not valid JSON', {
          cause: error,
        });
      }
      throw new StoreError('PERSISTENCE_ERROR', 'Could not read user data', {
        cause: error,
      });
    }
    return validateUserData(parsed);
  }

  async #cleanupStaleArtifacts(): Promise<void> {
    const directory = dirname(this.#dataPath);
    const prefix = `.${basename(this.#dataPath)}.skill-manager-`;
    let entries: string[];
    try {
      entries = await readdir(directory);
    } catch (error) {
      throw new StoreError(
        'PERSISTENCE_ERROR',
        'Could not inspect user-data transaction artifacts',
        { cause: error },
      );
    }
    const staleNames = entries.filter(
      (name) =>
        name.startsWith(prefix) &&
        (name.endsWith('.tmp') || name.endsWith('.backup')),
    );
    if (staleNames.length === 0) return;
    try {
      for (const name of staleNames) {
        await rm(join(directory, name), { force: true });
      }
      await this.#syncDirectory(directory);
    } catch (error) {
      throw new StoreError(
        'PERSISTENCE_ERROR',
        'Could not clean stale user-data transaction artifacts',
        { cause: error },
      );
    }
  }

  async #backupTarget(backupPath: string): Promise<boolean> {
    try {
      await this.#linkFile(this.#dataPath, backupPath);
      return true;
    } catch (error) {
      if (isMissingFile(error)) return false;
      if (!isUnsupportedHardLink(error)) throw error;
    }
    try {
      await copyFile(this.#dataPath, backupPath, fsConstants.COPYFILE_EXCL);
    } catch (error) {
      if (isMissingFile(error)) return false;
      throw error;
    }
    const backupHandle = await open(backupPath, 'r');
    try {
      await backupHandle.sync();
    } finally {
      await backupHandle.close();
    }
    return true;
  }

  async #writeData(data: UserData): Promise<void> {
    const directory = dirname(this.#dataPath);
    const transactionId = `${process.pid}-${randomUUID()}`;
    const temporaryPath = join(
      directory,
      `.${basename(this.#dataPath)}.skill-manager-${transactionId}.tmp`,
    );
    const backupPath = join(
      directory,
      `.${basename(this.#dataPath)}.skill-manager-${transactionId}.backup`,
    );
    let handle: Awaited<ReturnType<typeof open>> | null = null;
    let backupCreated = false;
    let preserveBackup = false;
    try {
      await mkdir(directory, { recursive: true });
      handle = await open(temporaryPath, 'wx', 0o600);
      await handle.writeFile(`${JSON.stringify(data, null, 2)}\n`, 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;
      await this.#beforeRename(temporaryPath, this.#dataPath);
      backupCreated = await this.#backupTarget(backupPath);
      await rename(temporaryPath, this.#dataPath);
      try {
        await this.#syncDirectory(directory);
      } catch (error) {
        try {
          if (backupCreated) {
            await rename(backupPath, this.#dataPath);
            backupCreated = false;
          } else {
            await rm(this.#dataPath, { force: true });
          }
          await this.#syncDirectory(directory);
        } catch (rollbackError) {
          preserveBackup = backupCreated;
          throw new StoreError(
            'PERSISTENCE_ERROR',
            'Could not roll back user data after a durability failure',
            { cause: new AggregateError([error, rollbackError]) },
          );
        }
        throw new StoreError(
          'PERSISTENCE_ERROR',
          'Could not durably persist user data; the prior file was restored',
          { cause: error },
        );
      }
      if (backupCreated) {
        try {
          await rm(backupPath);
          backupCreated = false;
        } catch (error) {
          try {
            await rename(backupPath, this.#dataPath);
            backupCreated = false;
            await this.#syncDirectory(directory);
          } catch (rollbackError) {
            preserveBackup = backupCreated;
            throw new StoreError(
              'PERSISTENCE_ERROR',
              'Could not roll back user data after backup cleanup failed',
              { cause: new AggregateError([error, rollbackError]) },
            );
          }
          throw new StoreError(
            'PERSISTENCE_ERROR',
            'Could not clean up the transaction backup; the prior file was restored',
            { cause: error },
          );
        }
      }
    } catch (error) {
      if (error instanceof StoreError) throw error;
      throw new StoreError('PERSISTENCE_ERROR', 'Could not persist user data', {
        cause: error,
      });
    } finally {
      if (handle !== null) {
        await handle.close().catch(() => undefined);
      }
      await rm(temporaryPath, { force: true }).catch(() => undefined);
      if (backupCreated && !preserveBackup) {
        await rm(backupPath, { force: true }).catch(() => undefined);
      }
    }
  }
}

async function withPathLock<Result>(
  dataPath: string,
  operation: () => Promise<Result>,
): Promise<Result> {
  const previous = pathOperationTails.get(dataPath) ?? Promise.resolve();
  let release: (() => void) | undefined;
  const current = new Promise<void>((resolveCurrent) => {
    release = resolveCurrent;
  });
  pathOperationTails.set(dataPath, current);
  await previous.catch(() => undefined);
  try {
    return await operation();
  } finally {
    release?.();
    if (pathOperationTails.get(dataPath) === current) {
      pathOperationTails.delete(dataPath);
    }
  }
}

function isMissingFile(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function isUnsupportedHardLink(error: unknown): boolean {
  if (!(error instanceof Error) || !('code' in error)) return false;
  return ['EXDEV', 'EPERM', 'EOPNOTSUPP', 'ENOTSUP'].includes(
    String(error.code),
  );
}

function categoryNameKey(name: string): string {
  return name.normalize('NFKC').toUpperCase().toLowerCase();
}

function normalizeLineEndings(value: string): string {
  return value.replace(/\r\n?/g, '\n');
}

function createSkillState(skillId: string, now: string): UserSkillState {
  return {
    skillId,
    favorite: false,
    tagIds: [],
    tagsInitialized: false,
    note: '',
    updatedAt: now,
    firstSeenAt: now,
    lastSeenAt: now,
    missingSince: null,
  };
}

function createSkillRecord(): Record<string, UserSkillState> {
  return Object.create(null) as Record<string, UserSkillState>;
}

function cloneUserData(data: UserData): UserData {
  const skills = createSkillRecord();
  for (const [skillId, state] of Object.entries(data.skills)) {
    skills[skillId] = structuredClone(state);
  }
  return {
    version: data.version,
    tags: structuredClone(data.tags),
    disabledRuleKeys: [...data.disabledRuleKeys],
    skills,
    updatedAt: data.updatedAt,
  };
}

function validateSkillUpdate(
  data: UserData,
  skillId: string,
  patch: UpdateSkillStateRequest,
): void {
  if (typeof skillId !== 'string' || skillId.trim().length === 0) {
    throw new StoreError('VALIDATION_ERROR', 'Skill ID must not be empty');
  }
  if (!isRecord(patch)) {
    throw new StoreError('VALIDATION_ERROR', 'Skill update must be an object');
  }
  const allowedKeys = new Set(['favorite', 'tagIds', 'note']);
  if (Object.keys(patch).some((key) => !allowedKeys.has(key))) {
    throw new StoreError('VALIDATION_ERROR', 'Skill update has an unknown field');
  }
  if (
    patch.favorite !== undefined &&
    typeof patch.favorite !== 'boolean'
  ) {
    throw new StoreError('VALIDATION_ERROR', 'favorite must be a boolean');
  }
  if (patch.tagIds !== undefined) {
    if (
      !Array.isArray(patch.tagIds) ||
      patch.tagIds.some((id) => typeof id !== 'string')
    ) {
      throw new StoreError(
        'VALIDATION_ERROR',
        'tagIds must be an array of strings',
      );
    }
    if (new Set(patch.tagIds).size !== patch.tagIds.length) {
      throw new StoreError(
        'VALIDATION_ERROR',
        'tagIds must not contain duplicates',
      );
    }
    const knownTagIds = new Set(data.tags.map(({ id }) => id));
    const unknownTagId = patch.tagIds.find((id) => !knownTagIds.has(id));
    if (unknownTagId !== undefined) {
      throw new StoreError('NOT_FOUND', `Unknown tag: ${unknownTagId}`);
    }
  }
  if (patch.note !== undefined && typeof patch.note !== 'string') {
    throw new StoreError('VALIDATION_ERROR', 'note must be a string');
  }
  if (patch.note !== undefined && patch.note.length > MAX_NOTE_LENGTH) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `note must be at most ${MAX_NOTE_LENGTH} characters`,
    );
  }
}

function initializeSkillTags(
  state: UserSkillState,
  skill: SkillRecord,
  data: UserData,
): void {
  const canonicalTagIds = new Map<string, string>();
  for (const tag of data.tags) {
    if (tag.ruleKey !== null) canonicalTagIds.set(tag.ruleKey, tag.id);
  }
  const classifiedTagIds = classifySkillRules(skill, data.disabledRuleKeys).map(
    (ruleKey) => {
      const tagId = canonicalTagIds.get(ruleKey);
      if (tagId === undefined) {
        throw new StoreError(
          'INVALID_DATA',
          `No canonical tag exists for enabled rule: ${ruleKey}`,
        );
      }
      return tagId;
    },
  );
  const merged = [...state.tagIds.slice(0, 4)];
  for (const tagId of classifiedTagIds) {
    if (merged.length >= 4) break;
    if (!merged.includes(tagId)) merged.push(tagId);
  }
  state.tagIds = merged;
  state.tagsInitialized = true;
}

function reconcileSeenSkillData(
  data: UserData,
  seenSkills: readonly SkillRecord[],
  now: string,
): UserData {
  validateSeenSkills(seenSkills);
  const ensured = ensureValidBuiltInTags(data, now);
  data.tags = ensured.tags;
  data.updatedAt = ensured.updatedAt;
  const nowMs = Date.parse(now);
  for (const [skillId, state] of Object.entries(data.skills)) {
    if (
      state.missingSince !== null &&
      nowMs - Date.parse(state.missingSince) > MISSING_RETENTION_MS
    ) {
      delete data.skills[skillId];
    }
  }

  const seen = new Map(seenSkills.map((skill) => [skill.id, skill]));
  for (const [skillId, skill] of seen) {
    const existing = Object.hasOwn(data.skills, skillId)
      ? data.skills[skillId]
      : undefined;
    if (existing === undefined) {
      const state = createSkillState(skillId, now);
      initializeSkillTags(state, skill, data);
      data.skills[skillId] = state;
    } else {
      existing.lastSeenAt = now;
      existing.missingSince = null;
      existing.updatedAt = now;
      if (!existing.tagsInitialized) {
        initializeSkillTags(existing, skill, data);
      }
    }
  }
  for (const state of Object.values(data.skills)) {
    if (!seen.has(state.skillId) && state.missingSince === null) {
      state.missingSince = now;
      state.updatedAt = now;
    }
  }
  data.updatedAt = now;
  validateUserData(data);
  return data;
}

function validateSeenSkills(
  seenSkills: readonly SkillRecord[],
): asserts seenSkills is readonly SkillRecord[] {
  if (!Array.isArray(seenSkills)) {
    throw new StoreError('VALIDATION_ERROR', 'Seen skills must be an array');
  }
  const seenIds = new Set<string>();
  for (const candidate of seenSkills as readonly unknown[]) {
    if (!isRecord(candidate)) {
      throw new StoreError('VALIDATION_ERROR', 'Seen skill must be an object');
    }
    const stringFields = [
      'id',
      'canonicalName',
      'title',
      'description',
      'note',
    ] as const;
    if (
      stringFields.some((field) => typeof candidate[field] !== 'string') ||
      (candidate.id as string).trim().length === 0 ||
      !isRecord(candidate.prompt) ||
      typeof candidate.prompt.text !== 'string' ||
      typeof candidate.prompt.generated !== 'boolean' ||
      !Array.isArray(candidate.sources) ||
      !isStringArray(candidate.tagIds) ||
      !isStringArray(candidate.warnings) ||
      typeof candidate.favorite !== 'boolean'
    ) {
      throw new StoreError(
        'VALIDATION_ERROR',
        'Seen skill metadata is invalid',
      );
    }
    for (const source of candidate.sources) {
      if (
        !isRecord(source) ||
        typeof source.kind !== 'string' ||
        !SOURCE_KINDS.has(source.kind) ||
        typeof source.root !== 'string' ||
        typeof source.path !== 'string' ||
        typeof source.healthy !== 'boolean' ||
        !isStringArray(source.warnings) ||
        !isValidOptionalNullableString(source, 'version') ||
        !isValidOptionalTimestamp(source, 'modifiedAt') ||
        !isValidOptionalSourceMetadata(source)
      ) {
        throw new StoreError(
          'VALIDATION_ERROR',
          'Seen skill source metadata is invalid',
        );
      }
      if (!isValidOptionalPlugin(source)) {
        throw new StoreError(
          'VALIDATION_ERROR',
          'Seen skill plugin metadata is invalid',
        );
      }
    }
    const id = candidate.id as string;
    if (seenIds.has(id)) {
      throw new StoreError('VALIDATION_ERROR', `Duplicate seen skill ID: ${id}`);
    }
    seenIds.add(id);
  }
}

const SOURCE_KINDS: ReadonlySet<string> = new Set([
  'codex',
  'agents',
  'cc-switch',
  'plugin',
  'workbuddy',
  'claude',
  'custom',
]);

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isValidOptionalNullableString(
  value: Record<string, unknown>,
  key: string,
): boolean {
  if (!Object.hasOwn(value, key)) return true;
  return value[key] === null || typeof value[key] === 'string';
}

function isValidOptionalTimestamp(
  value: Record<string, unknown>,
  key: string,
): boolean {
  if (!Object.hasOwn(value, key)) return true;
  const timestamp = value[key];
  return timestamp === null || isIsoTimestamp(timestamp);
}

function isValidOptionalSourceMetadata(
  source: Record<string, unknown>,
): boolean {
  if (!Object.hasOwn(source, 'metadata')) return true;
  if (!isRecord(source.metadata)) return false;
  return Object.values(source.metadata).every(
    (value) =>
      value === null ||
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value)),
  );
}

function isValidOptionalPlugin(source: Record<string, unknown>): boolean {
  if (!Object.hasOwn(source, 'plugin')) return true;
  if (source.plugin === null) return true;
  if (!isRecord(source.plugin)) return false;
  return (
    typeof source.plugin.name === 'string' &&
    Object.hasOwn(source.plugin, 'version') &&
    (source.plugin.version === null ||
      typeof source.plugin.version === 'string') &&
    Object.hasOwn(source.plugin, 'marketplace') &&
    (source.plugin.marketplace === null ||
      typeof source.plugin.marketplace === 'string')
  );
}

function isIsoTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

async function syncDirectory(directory: string): Promise<void> {
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(directory, 'r');
    await handle.sync();
  } catch (error) {
    if (!isUnsupportedDirectorySync(error)) throw error;
  } finally {
    if (handle !== null) await handle.close().catch(() => undefined);
  }
}

function isUnsupportedDirectorySync(error: unknown): boolean {
  if (!(error instanceof Error) || !('code' in error)) return false;
  return ['EINVAL', 'ENOTSUP', 'EPERM', 'EISDIR'].includes(String(error.code));
}

interface LegacyCategory {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

interface LegacySkillState {
  skillId: string;
  favorite: boolean;
  categoryId: string | null;
  note: string;
  updatedAt: string;
  firstSeenAt: string;
  lastSeenAt: string;
  missingSince: string | null;
}

interface LegacyUserData {
  version: 1;
  categories: LegacyCategory[];
  skills: Record<string, LegacySkillState>;
  updatedAt: string;
}

const BUILTIN_RULE_KEYS: ReadonlySet<string> = new Set(
  BUILTIN_TAGS.map(({ ruleKey }) => ruleKey),
);
const BUILTIN_RULE_BY_NAME = new Map(
  BUILTIN_TAGS.map(({ name, ruleKey }) => [categoryNameKey(name), ruleKey]),
);

function validateUserData(value: unknown): UserData {
  if (!isRecord(value)) throw invalidData('User data must be an object');
  if (value.version !== STORE_VERSION) {
    if (typeof value.version === 'number') {
      throw new StoreError(
        'UNSUPPORTED_VERSION',
        `Unsupported user data version: ${value.version}`,
      );
    }
    throw invalidData('User data version must be a number');
  }
  assertExactKeys(
    value,
    ['version', 'tags', 'disabledRuleKeys', 'skills', 'updatedAt'],
    'root',
  );
  if (!Array.isArray(value.tags)) throw invalidData('tags must be an array');
  if (!Array.isArray(value.disabledRuleKeys)) {
    throw invalidData('disabledRuleKeys must be an array');
  }
  if (!isRecord(value.skills)) throw invalidData('skills must be an object');
  assertTimestamp(value.updatedAt, 'updatedAt');

  const disabledRuleKeys: string[] = [];
  const disabledSet = new Set<string>();
  for (const ruleKey of value.disabledRuleKeys) {
    if (typeof ruleKey !== 'string' || !BUILTIN_RULE_KEYS.has(ruleKey)) {
      throw invalidData(`Unknown disabled ruleKey: ${String(ruleKey)}`);
    }
    if (disabledSet.has(ruleKey)) {
      throw invalidData(`Duplicate disabled ruleKey: ${ruleKey}`);
    }
    disabledSet.add(ruleKey);
    disabledRuleKeys.push(ruleKey);
  }

  const tags: Tag[] = [];
  const tagIds = new Set<string>();
  const tagNames = new Set<string>();
  const tagRuleKeys = new Set<string>();
  for (const [index, candidate] of value.tags.entries()) {
    if (!isRecord(candidate)) throw invalidData(`Invalid tag: ${index}`);
    assertExactKeys(
      candidate,
      ['id', 'name', 'ruleKey', 'createdAt', 'updatedAt'],
      `tags[${index}]`,
    );
    assertNonEmptyString(candidate.id, `tags[${index}].id`);
    assertNonEmptyString(candidate.name, `tags[${index}].name`);
    if (candidate.name !== candidate.name.trim()) {
      throw invalidData(`tags[${index}].name must be trimmed`);
    }
    if (
      candidate.ruleKey !== null &&
      (typeof candidate.ruleKey !== 'string' ||
        !BUILTIN_RULE_KEYS.has(candidate.ruleKey))
    ) {
      throw invalidData(`Unknown tag ruleKey: ${String(candidate.ruleKey)}`);
    }
    assertTimestamp(candidate.createdAt, `tags[${index}].createdAt`);
    assertTimestamp(candidate.updatedAt, `tags[${index}].updatedAt`);
    if (isAfter(candidate.createdAt, candidate.updatedAt)) {
      throw invalidData(`tags[${index}].createdAt must not be after updatedAt`);
    }
    if (isAfter(candidate.updatedAt, value.updatedAt)) {
      throw invalidData(`tags[${index}].updatedAt must not be after root updatedAt`);
    }
    if (tagIds.has(candidate.id)) {
      throw invalidData(`Duplicate tag ID: ${candidate.id}`);
    }
    const nameKey = categoryNameKey(candidate.name);
    if (tagNames.has(nameKey)) {
      throw invalidData(`Duplicate tag name: ${candidate.name}`);
    }
    if (candidate.ruleKey !== null) {
      if (tagRuleKeys.has(candidate.ruleKey)) {
        throw invalidData(`Duplicate tag ruleKey: ${candidate.ruleKey}`);
      }
      if (disabledSet.has(candidate.ruleKey)) {
        throw invalidData(`Disabled ruleKey still has a tag: ${candidate.ruleKey}`);
      }
      tagRuleKeys.add(candidate.ruleKey);
    }
    tagIds.add(candidate.id);
    tagNames.add(nameKey);
    tags.push({
      id: candidate.id,
      name: candidate.name,
      ruleKey: candidate.ruleKey,
      createdAt: candidate.createdAt,
      updatedAt: candidate.updatedAt,
    });
  }

  const skills = validatePersistedSkills(value.skills, tagIds, value.updatedAt);
  return {
    version: 2,
    tags,
    disabledRuleKeys,
    skills,
    updatedAt: value.updatedAt,
  };
}

function validateLegacyUserData(value: Record<string, unknown>): LegacyUserData {
  assertExactKeys(
    value,
    ['version', 'categories', 'skills', 'updatedAt'],
    'root',
  );
  if (!Array.isArray(value.categories)) {
    throw invalidData('categories must be an array');
  }
  if (!isRecord(value.skills)) throw invalidData('skills must be an object');
  assertTimestamp(value.updatedAt, 'updatedAt');
  const categories: LegacyCategory[] = [];
  const categoryIds = new Set<string>();
  const categoryNames = new Set<string>();
  for (const [index, candidate] of value.categories.entries()) {
    if (!isRecord(candidate)) throw invalidData(`Invalid category: ${index}`);
    assertExactKeys(
      candidate,
      ['id', 'name', 'createdAt', 'updatedAt'],
      `categories[${index}]`,
    );
    assertNonEmptyString(candidate.id, `categories[${index}].id`);
    assertNonEmptyString(candidate.name, `categories[${index}].name`);
    assertTimestamp(candidate.createdAt, `categories[${index}].createdAt`);
    assertTimestamp(candidate.updatedAt, `categories[${index}].updatedAt`);
    if (
      isAfter(candidate.createdAt, candidate.updatedAt) ||
      isAfter(candidate.updatedAt, value.updatedAt)
    ) {
      throw invalidData(`Invalid category timestamps: ${candidate.id}`);
    }
    if (categoryIds.has(candidate.id)) {
      throw invalidData(`Duplicate category ID: ${candidate.id}`);
    }
    const trimmedName = candidate.name.trim();
    const nameKey = categoryNameKey(trimmedName);
    if (categoryNames.has(nameKey)) {
      throw invalidData(`Duplicate category name: ${trimmedName}`);
    }
    categoryIds.add(candidate.id);
    categoryNames.add(nameKey);
    categories.push({
      id: candidate.id,
      name: trimmedName,
      createdAt: candidate.createdAt,
      updatedAt: candidate.updatedAt,
    });
  }

  const skills = createLegacySkillRecord();
  for (const [skillId, candidate] of Object.entries(value.skills)) {
    if (!isRecord(candidate)) throw invalidData(`Invalid skill record: ${skillId}`);
    assertExactKeys(
      candidate,
      [
        'skillId',
        'favorite',
        'categoryId',
        'note',
        'updatedAt',
        'firstSeenAt',
        'lastSeenAt',
        'missingSince',
      ],
      `skills.${skillId}`,
    );
    validateCommonSkillFields(skillId, candidate, value.updatedAt);
    if (
      candidate.categoryId !== null &&
      (typeof candidate.categoryId !== 'string' ||
        !categoryIds.has(candidate.categoryId))
    ) {
      throw invalidData(`Invalid categoryId for skill: ${skillId}`);
    }
    skills[skillId] = {
      skillId,
      favorite: candidate.favorite as boolean,
      categoryId: candidate.categoryId,
      note: candidate.note as string,
      updatedAt: candidate.updatedAt as string,
      firstSeenAt: candidate.firstSeenAt as string,
      lastSeenAt: candidate.lastSeenAt as string,
      missingSince: candidate.missingSince as string | null,
    };
  }
  return { version: 1, categories, skills, updatedAt: value.updatedAt };
}

function migrateLegacyUserData(data: LegacyUserData, now: string): UserData {
  const tags: Tag[] = data.categories.map((category) => ({
    id: category.id,
    name: category.name,
    ruleKey: BUILTIN_RULE_BY_NAME.get(categoryNameKey(category.name)) ?? null,
    createdAt: category.createdAt,
    updatedAt: category.updatedAt,
  }));
  const skills = createSkillRecord();
  for (const [skillId, state] of Object.entries(data.skills)) {
    skills[skillId] = {
      skillId,
      favorite: state.favorite,
      tagIds: state.categoryId === null ? [] : [state.categoryId],
      tagsInitialized: false,
      note: state.note,
      updatedAt: state.updatedAt,
      firstSeenAt: state.firstSeenAt,
      lastSeenAt: state.lastSeenAt,
      missingSince: state.missingSince,
    };
  }
  return ensureValidBuiltInTags(
    {
      version: 2,
      tags,
      disabledRuleKeys: [],
      skills,
      updatedAt: now,
    },
    now,
  );
}

function ensureValidBuiltInTags(data: UserData, now: string): UserData {
  try {
    const coordinatedNow = isAfter(data.updatedAt, now) ? data.updatedAt : now;
    const coordinatedData = { ...data, updatedAt: coordinatedNow };
    return validateUserData(
      ensureBuiltInTags(coordinatedData, coordinatedNow),
    );
  } catch (error) {
    if (error instanceof StoreError && error.code === 'INVALID_DATA') {
      throw error;
    }
    throw new StoreError('INVALID_DATA', 'Could not ensure valid built-in tags', {
      cause: error,
    });
  }
}

function validatePersistedSkills(
  value: Record<string, unknown>,
  tagIds: ReadonlySet<string>,
  rootUpdatedAt: string,
): Record<string, UserSkillState> {
  const skills = createSkillRecord();
  for (const [skillId, candidate] of Object.entries(value)) {
    if (!isRecord(candidate)) {
      throw invalidData(`Invalid skill record: ${skillId}`);
    }
    assertExactKeys(
      candidate,
      [
        'skillId',
        'favorite',
        'tagIds',
        'tagsInitialized',
        'note',
        'updatedAt',
        'firstSeenAt',
        'lastSeenAt',
        'missingSince',
      ],
      `skills.${skillId}`,
    );
    validateCommonSkillFields(skillId, candidate, rootUpdatedAt);
    if (!Array.isArray(candidate.tagIds)) {
      throw invalidData(`Invalid tagIds for skill: ${skillId}`);
    }
    const uniqueTagIds = new Set<string>();
    for (const tagId of candidate.tagIds) {
      if (
        typeof tagId !== 'string' ||
        uniqueTagIds.has(tagId) ||
        !tagIds.has(tagId)
      ) {
        throw invalidData(`Invalid tagId for skill: ${skillId}`);
      }
      uniqueTagIds.add(tagId);
    }
    if (typeof candidate.tagsInitialized !== 'boolean') {
      throw invalidData(`Invalid tagsInitialized for skill: ${skillId}`);
    }
    skills[skillId] = {
      skillId,
      favorite: candidate.favorite as boolean,
      tagIds: [...uniqueTagIds],
      tagsInitialized: candidate.tagsInitialized,
      note: candidate.note as string,
      updatedAt: candidate.updatedAt as string,
      firstSeenAt: candidate.firstSeenAt as string,
      lastSeenAt: candidate.lastSeenAt as string,
      missingSince: candidate.missingSince as string | null,
    };
  }
  return skills;
}

function validateCommonSkillFields(
  skillId: string,
  candidate: Record<string, unknown>,
  rootUpdatedAt: string,
): void {
  assertNonEmptyString(skillId, 'skill key');
  assertNonEmptyString(candidate.skillId, 'skill.skillId');
  if (candidate.skillId !== skillId) {
    throw invalidData(`Skill key does not match skillId: ${skillId}`);
  }
  if (typeof candidate.favorite !== 'boolean') {
    throw invalidData(`Invalid favorite for skill: ${skillId}`);
  }
  if (typeof candidate.note !== 'string' || candidate.note.length > MAX_NOTE_LENGTH) {
    throw invalidData(`Invalid note for skill: ${skillId}`);
  }
  assertTimestamp(candidate.updatedAt, `skills.${skillId}.updatedAt`);
  assertTimestamp(candidate.firstSeenAt, `skills.${skillId}.firstSeenAt`);
  assertTimestamp(candidate.lastSeenAt, `skills.${skillId}.lastSeenAt`);
  if (
    isAfter(candidate.firstSeenAt, candidate.lastSeenAt) ||
    isAfter(candidate.firstSeenAt, candidate.updatedAt) ||
    isAfter(candidate.lastSeenAt, candidate.updatedAt)
  ) {
    throw invalidData(`Invalid lifecycle timestamps for skill: ${skillId}`);
  }
  if (candidate.missingSince !== null) {
    assertTimestamp(candidate.missingSince, `skills.${skillId}.missingSince`);
    if (
      isAfter(candidate.lastSeenAt, candidate.missingSince) ||
      isAfter(candidate.missingSince, candidate.updatedAt)
    ) {
      throw invalidData(`Invalid missing timestamp for skill: ${skillId}`);
    }
  }
  if (isAfter(candidate.updatedAt, rootUpdatedAt)) {
    throw invalidData(`skills.${skillId}.updatedAt must not be after updatedAt`);
  }
}

function createLegacySkillRecord(): Record<string, LegacySkillState> {
  return Object.create(null) as Record<string, LegacySkillState>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertExactKeys(
  value: Record<string, unknown>,
  allowedKeys: readonly string[],
  path: string,
): void {
  const allowed = new Set(allowedKeys);
  const unknownKey = Object.keys(value).find((key) => !allowed.has(key));
  if (unknownKey !== undefined) {
    throw invalidData(`Unknown field: ${path}.${unknownKey}`);
  }
}

function assertNonEmptyString(
  value: unknown,
  field: string,
): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw invalidData(`${field} must be a non-empty string`);
  }
}

function assertTimestamp(
  value: unknown,
  field: string,
): asserts value is string {
  if (
    typeof value !== 'string' ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  ) {
    throw invalidData(`${field} must be an ISO timestamp`);
  }
}

function invalidData(message: string): StoreError {
  return new StoreError('INVALID_DATA', message);
}

function isAfter(left: string, right: string): boolean {
  return Date.parse(left) > Date.parse(right);
}
