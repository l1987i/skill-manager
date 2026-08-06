import { randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import type {
  Category,
  UpdateSkillStateRequest,
  UserData,
  UserSkillState,
} from '../shared/types.js';

const STORE_VERSION = 1;
export const MAX_NOTE_LENGTH = 10_000;
const MISSING_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;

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
  #data: UserData | null = null;
  #mutationQueue: Promise<void> = Promise.resolve();

  constructor(dataPath: string, options: UserStoreOptions = {}) {
    this.#dataPath = dataPath;
    this.#now = options.now ?? (() => new Date());
    this.#generateId = options.generateId ?? randomUUID;
    this.#beforeRename = options.beforeRename ?? (() => undefined);
    this.#syncDirectory = options.syncDirectory ?? syncDirectory;
  }

  async load(): Promise<UserData> {
    let contents: string;
    try {
      contents = await readFile(this.#dataPath, 'utf8');
    } catch (error) {
      if (!isMissingFile(error)) {
        throw error;
      }
      const now = this.#timestamp();
      const emptyData: UserData = {
        version: STORE_VERSION,
        categories: [],
        skills: createSkillRecord(),
        updatedAt: now,
      };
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
    this.#data = validateUserData(parsed);
    return cloneUserData(this.#data);
  }

  async createCategory(name: string): Promise<Category> {
    return this.#mutate((data) => {
      const normalizedName = this.#categoryName(data, name);
      const now = this.#timestamp();
      const id = this.#generateId();
      if (
        typeof id !== 'string' ||
        id.trim().length === 0 ||
        data.categories.some((category) => category.id === id)
      ) {
        throw new StoreError(
          'VALIDATION_ERROR',
          'Generated category ID must be non-empty and unique',
        );
      }
      const category: Category = {
        id,
        name: normalizedName,
        createdAt: now,
        updatedAt: now,
      };
      data.categories.push(category);
      data.updatedAt = now;
      return category;
    });
  }

  async renameCategory(categoryId: string, name: string): Promise<Category> {
    return this.#mutate((data) => {
      const category = data.categories.find(({ id }) => id === categoryId);
      if (category === undefined) {
        throw new StoreError('NOT_FOUND', `Unknown category: ${categoryId}`);
      }
      const normalizedName = this.#categoryName(data, name, categoryId);
      const now = this.#timestamp();
      category.name = normalizedName;
      category.updatedAt = now;
      data.updatedAt = now;
      return category;
    });
  }

  async reorderCategories(orderedCategoryIds: string[]): Promise<Category[]> {
    return this.#mutate((data) => {
      const existingIds = new Set(data.categories.map(({ id }) => id));
      const orderedIds = new Set(orderedCategoryIds);
      if (
        orderedCategoryIds.length !== data.categories.length ||
        orderedIds.size !== orderedCategoryIds.length ||
        orderedCategoryIds.some((id) => !existingIds.has(id))
      ) {
        throw new StoreError(
          'VALIDATION_ERROR',
          'Category order must contain every existing category exactly once',
        );
      }
      const byId = new Map(
        data.categories.map((category) => [category.id, category]),
      );
      data.categories = orderedCategoryIds.map((id) => {
        const category = byId.get(id);
        if (category === undefined) {
          throw new StoreError('VALIDATION_ERROR', `Unknown category: ${id}`);
        }
        return category;
      });
      data.updatedAt = this.#timestamp();
      return data.categories;
    });
  }

  async updateSkill(
    skillId: string,
    patch: UpdateSkillStateRequest,
  ): Promise<UserSkillState> {
    return this.#mutate((data) => {
      validateSkillUpdate(data, skillId, patch);
      const now = this.#timestamp();
      const state = Object.hasOwn(data.skills, skillId)
        ? data.skills[skillId]
        : createSkillState(skillId, now);
      if (state === undefined) {
        throw new StoreError('INVALID_DATA', `Missing skill state: ${skillId}`);
      }
      if (patch.favorite !== undefined) state.favorite = patch.favorite;
      if (patch.categoryId !== undefined) state.categoryId = patch.categoryId;
      if (patch.note !== undefined) state.note = normalizeLineEndings(patch.note);
      state.updatedAt = now;
      data.skills[skillId] = state;
      data.updatedAt = now;
      return state;
    });
  }

  async deleteCategory(categoryId: string): Promise<string[]> {
    return this.#mutate((data) => {
      if (!data.categories.some(({ id }) => id === categoryId)) {
        throw new StoreError('NOT_FOUND', `Unknown category: ${categoryId}`);
      }
      data.categories = data.categories.filter(({ id }) => id !== categoryId);
      const now = this.#timestamp();
      const updatedSkillIds: string[] = [];
      for (const state of Object.values(data.skills)) {
        if (state.categoryId === categoryId) {
          state.categoryId = null;
          state.updatedAt = now;
          updatedSkillIds.push(state.skillId);
        }
      }
      data.updatedAt = now;
      return updatedSkillIds;
    });
  }

  async reconcileSeenSkills(seenIds: string[]): Promise<UserData> {
    return this.#mutate((data) => {
      if (
        !Array.isArray(seenIds) ||
        seenIds.some((id) => typeof id !== 'string' || id.trim().length === 0)
      ) {
        throw new StoreError(
          'VALIDATION_ERROR',
          'Seen skill IDs must be non-empty strings',
        );
      }
      const now = this.#timestamp();
      const nowMs = Date.parse(now);
      for (const [skillId, state] of Object.entries(data.skills)) {
        if (
          state.missingSince !== null &&
          nowMs - Date.parse(state.missingSince) > MISSING_RETENTION_MS
        ) {
          delete data.skills[skillId];
        }
      }

      const seen = new Set(seenIds);
      for (const skillId of seen) {
        const existing = Object.hasOwn(data.skills, skillId)
          ? data.skills[skillId]
          : undefined;
        if (existing === undefined) {
          data.skills[skillId] = createSkillState(skillId, now);
        } else {
          existing.lastSeenAt = now;
          existing.missingSince = null;
          existing.updatedAt = now;
        }
      }
      for (const state of Object.values(data.skills)) {
        if (!seen.has(state.skillId) && state.missingSince === null) {
          state.missingSince = now;
          state.updatedAt = now;
        }
      }
      data.updatedAt = now;
      return data;
    });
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

  #timestamp(): string {
    return this.#now().toISOString();
  }

  #categoryName(data: UserData, name: string, ignoredId?: string): string {
    if (typeof name !== 'string') {
      throw new StoreError('VALIDATION_ERROR', 'Category name must be a string');
    }
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      throw new StoreError('VALIDATION_ERROR', 'Category name must not be empty');
    }
    const key = categoryNameKey(trimmed);
    if (
      data.categories.some(
        (category) =>
          category.id !== ignoredId && categoryNameKey(category.name) === key,
      )
    ) {
      throw new StoreError('VALIDATION_ERROR', 'Category name must be unique');
    }
    return trimmed;
  }

  #mutate<Result>(mutation: (data: UserData) => Result): Promise<Result> {
    const run = async (): Promise<Result> => {
      const draft = cloneUserData(this.#loadedData());
      const result = mutation(draft);
      await this.#writeData(draft);
      this.#data = draft;
      return structuredClone(result);
    };
    const operation = this.#mutationQueue.then(run, run);
    this.#mutationQueue = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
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
      try {
        await link(this.#dataPath, backupPath);
        backupCreated = true;
      } catch (error) {
        if (!isMissingFile(error)) throw error;
      }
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

function isMissingFile(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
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
    categoryId: null,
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
    categories: structuredClone(data.categories),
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
  if (
    patch.favorite !== undefined &&
    typeof patch.favorite !== 'boolean'
  ) {
    throw new StoreError('VALIDATION_ERROR', 'favorite must be a boolean');
  }
  if (
    patch.categoryId !== undefined &&
    patch.categoryId !== null &&
    typeof patch.categoryId !== 'string'
  ) {
    throw new StoreError(
      'VALIDATION_ERROR',
      'categoryId must be a string or null',
    );
  }
  if (
    typeof patch.categoryId === 'string' &&
    !data.categories.some(({ id }) => id === patch.categoryId)
  ) {
    throw new StoreError('NOT_FOUND', `Unknown category: ${patch.categoryId}`);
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

function validateUserData(value: unknown): UserData {
  if (!isRecord(value)) {
    throw invalidData('User data must be an object');
  }
  if (value.version !== STORE_VERSION) {
    if (typeof value.version === 'number') {
      throw new StoreError(
        'UNSUPPORTED_VERSION',
        `Unsupported user data version: ${value.version}`,
      );
    }
    throw invalidData('User data version must be a number');
  }
  if (!Array.isArray(value.categories)) {
    throw invalidData('categories must be an array');
  }
  if (!isRecord(value.skills)) {
    throw invalidData('skills must be an object');
  }
  assertTimestamp(value.updatedAt, 'updatedAt');

  const categories: Category[] = [];
  const categoryIds = new Set<string>();
  const categoryNames = new Set<string>();
  for (const candidate of value.categories) {
    if (!isRecord(candidate)) throw invalidData('Invalid category record');
    assertNonEmptyString(candidate.id, 'category.id');
    assertNonEmptyString(candidate.name, 'category.name');
    if (candidate.name !== candidate.name.trim()) {
      throw invalidData('category.name must not have surrounding whitespace');
    }
    assertTimestamp(candidate.createdAt, 'category.createdAt');
    assertTimestamp(candidate.updatedAt, 'category.updatedAt');
    if (categoryIds.has(candidate.id)) {
      throw invalidData(`Duplicate category ID: ${candidate.id}`);
    }
    const nameKey = categoryNameKey(candidate.name.trim());
    if (categoryNames.has(nameKey)) {
      throw invalidData(`Duplicate category name: ${candidate.name}`);
    }
    categoryIds.add(candidate.id);
    categoryNames.add(nameKey);
    categories.push({
      id: candidate.id,
      name: candidate.name,
      createdAt: candidate.createdAt,
      updatedAt: candidate.updatedAt,
    });
  }

  const skills = createSkillRecord();
  for (const [skillId, candidate] of Object.entries(value.skills)) {
    if (!isRecord(candidate)) {
      throw invalidData(`Invalid skill record: ${skillId}`);
    }
    assertNonEmptyString(skillId, 'skill key');
    assertNonEmptyString(candidate.skillId, 'skill.skillId');
    if (candidate.skillId !== skillId) {
      throw invalidData(`Skill key does not match skillId: ${skillId}`);
    }
    if (typeof candidate.favorite !== 'boolean') {
      throw invalidData(`Invalid favorite for skill: ${skillId}`);
    }
    if (
      candidate.categoryId !== null &&
      (typeof candidate.categoryId !== 'string' ||
        !categoryIds.has(candidate.categoryId))
    ) {
      throw invalidData(`Invalid categoryId for skill: ${skillId}`);
    }
    if (
      typeof candidate.note !== 'string' ||
      candidate.note.length > MAX_NOTE_LENGTH
    ) {
      throw invalidData(`Invalid note for skill: ${skillId}`);
    }
    assertTimestamp(candidate.updatedAt, `skills.${skillId}.updatedAt`);
    assertTimestamp(candidate.firstSeenAt, `skills.${skillId}.firstSeenAt`);
    assertTimestamp(candidate.lastSeenAt, `skills.${skillId}.lastSeenAt`);
    if (candidate.missingSince !== null) {
      assertTimestamp(candidate.missingSince, `skills.${skillId}.missingSince`);
    }
    skills[skillId] = {
      skillId,
      favorite: candidate.favorite,
      categoryId: candidate.categoryId,
      note: candidate.note,
      updatedAt: candidate.updatedAt,
      firstSeenAt: candidate.firstSeenAt,
      lastSeenAt: candidate.lastSeenAt,
      missingSince: candidate.missingSince,
    };
  }

  return {
    version: STORE_VERSION,
    categories,
    skills,
    updatedAt: value.updatedAt,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
