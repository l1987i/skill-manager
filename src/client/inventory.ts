import type { SkillRecord, SourceKind, Tag } from '../shared/types.js';

const SOURCE_KIND_RECORD = {
  codex: true,
  agents: true,
  'cc-switch': true,
  plugin: true,
  workbuddy: true,
  claude: true,
  custom: true,
} as const satisfies Record<SourceKind, true>;

const SOURCE_SEARCH_LABELS: Record<SourceKind, string> = {
  codex: 'Codex',
  agents: 'Agents',
  'cc-switch': 'CC Switch',
  plugin: '插件 plugin',
  workbuddy: 'WorkBuddy',
  claude: 'Claude Code',
  custom: '自定义 custom',
};

export type HealthFilter = 'healthy' | 'warning';
export type ScopeFilter = 'all' | 'favorites' | 'usage-ranking' | 'untagged';
export type ViewMode = 'grid' | 'list';
export type TagDisplayMode = 'list' | 'chips';

export interface InventoryFilters {
  query: string;
  source: SourceKind | null;
  health: readonly HealthFilter[];
  scope: ScopeFilter;
  selectedTagIds: readonly string[];
  tagNames?: Readonly<Record<string, string>>;
}

export interface InventoryPreferences {
  version: 2;
  view: ViewMode;
  tagDisplay: TagDisplayMode;
  source: SourceKind | null;
  health: HealthFilter[];
  scope: ScopeFilter;
  selectedTagIds: string[];
}

export interface InventoryCounts {
  all: number;
  favorites: number;
  untagged: number;
  tags: Record<string, number>;
  sources: Record<SourceKind, number>;
  healthy: number;
  warning: number;
}

export const PREFERENCES_KEY = 'codex-skill-manager:inventory:v2';
export const LEGACY_PREFERENCES_KEY = 'codex-skill-manager:inventory:v1';

export const DEFAULT_PREFERENCES: InventoryPreferences = {
  version: 2,
  view: 'grid',
  tagDisplay: 'list',
  source: null,
  health: [],
  scope: 'all',
  selectedTagIds: [],
};

const defaultPreferences = (): InventoryPreferences =>
  structuredClone(DEFAULT_PREFERENCES);

const normalizeText = (value: string): string =>
  value
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, ' ')
    .toLocaleLowerCase();

export const skillHasWarning = (skill: SkillRecord): boolean =>
  skill.warnings.length > 0 ||
  skill.sources.some(
    (source) => !source.healthy || source.warnings.length > 0,
  );

const matchesScope = (skill: SkillRecord, scope: ScopeFilter): boolean => {
  switch (scope) {
    case 'all':
    case 'usage-ranking':
      return true;
    case 'favorites':
      return skill.favorite;
    case 'untagged':
      return skill.tagIds.length === 0;
    default: {
      const exhaustiveScope: never = scope;
      throw new Error(`Unknown inventory scope: ${exhaustiveScope}`);
    }
  }
};

const getTagName = (
  tagNames: Readonly<Record<string, string>> | undefined,
  tagId: string,
): string =>
  tagNames !== undefined && Object.hasOwn(tagNames, tagId)
    ? (tagNames[tagId] ?? '')
    : '';

export const filterSkills = (
  skills: readonly SkillRecord[],
  filters: InventoryFilters,
): SkillRecord[] => {
  const query = normalizeText(filters.query);

  return skills.filter((skill) => {
    if (!matchesScope(skill, filters.scope)) return false;
    if (
      filters.source !== null &&
      !skill.sources.some(({ kind }) => kind === filters.source)
    ) {
      return false;
    }
    if (filters.health.length > 0) {
      const health: HealthFilter = skillHasWarning(skill)
        ? 'warning'
        : 'healthy';
      if (!filters.health.includes(health)) return false;
    }
    if (!filters.selectedTagIds.every((tagId) => skill.tagIds.includes(tagId))) {
      return false;
    }
    if (query.length === 0) return true;

    return normalizeText(
      [
        skill.canonicalName,
        skill.title,
        skill.description,
        skill.prompt.text,
        skill.note,
        ...skill.tagIds.map((tagId) => getTagName(filters.tagNames, tagId)),
        ...skill.sources.flatMap(({ kind }) => [kind, SOURCE_SEARCH_LABELS[kind]]),
      ].join(' '),
    ).includes(query);
  });
};

export const deriveInventoryCounts = (
  skills: readonly SkillRecord[],
  tags: readonly Tag[],
): InventoryCounts => {
  const tagCounts = Object.create(null) as Record<string, number>;
  for (const { id } of tags) tagCounts[id] = 0;

  const counts: InventoryCounts = {
    all: skills.length,
    favorites: 0,
    untagged: 0,
    tags: tagCounts,
    sources: {
      codex: 0,
      agents: 0,
      'cc-switch': 0,
      plugin: 0,
      workbuddy: 0,
      claude: 0,
      custom: 0,
    },
    healthy: 0,
    warning: 0,
  };

  for (const skill of skills) {
    if (skill.favorite) counts.favorites += 1;
    if (skill.tagIds.length === 0) counts.untagged += 1;
    for (const tagId of new Set(skill.tagIds)) {
      counts.tags[tagId] = (counts.tags[tagId] ?? 0) + 1;
    }
    for (const kind of new Set(skill.sources.map(({ kind }) => kind))) {
      counts.sources[kind] += 1;
    }
    counts[skillHasWarning(skill) ? 'warning' : 'healthy'] += 1;
  }

  return counts;
};

export const deriveFacetCounts = (
  skills: readonly SkillRecord[],
  tags: readonly Tag[],
  filters: InventoryFilters,
): InventoryCounts => {
  const scopeCounts = deriveInventoryCounts(
    filterSkills(skills, { ...filters, scope: 'all' }),
    tags,
  );
  const sourceCounts = deriveInventoryCounts(
    filterSkills(skills, { ...filters, source: null }),
    tags,
  );
  const healthCounts = deriveInventoryCounts(
    filterSkills(skills, { ...filters, health: [] }),
    tags,
  );
  const tagCounts = Object.create(null) as Record<string, number>;
  for (const { id } of tags) {
    const selectedTagIds = filters.selectedTagIds.filter(
      (selectedId) => selectedId !== id,
    );
    tagCounts[id] = filterSkills(skills, {
      ...filters,
      selectedTagIds,
    }).filter((skill) => skill.tagIds.includes(id)).length;
  }

  return {
    ...scopeCounts,
    tags: tagCounts,
    sources: sourceCounts.sources,
    healthy: healthCounts.healthy,
    warning: healthCounts.warning,
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isSourceKind = (value: unknown): value is SourceKind =>
  typeof value === 'string' && Object.hasOwn(SOURCE_KIND_RECORD, value);

const isHealthFilter = (value: unknown): value is HealthFilter =>
  value === 'healthy' || value === 'warning';

const isScopeFilter = (value: unknown): value is ScopeFilter =>
  value === 'all' ||
  value === 'favorites' ||
  value === 'usage-ranking' ||
  value === 'untagged';

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

const isNonEmptyStringArray = (value: unknown): value is string[] =>
  isStringArray(value) && value.every((item) => item.length > 0);

const parseV2Preferences = (raw: string): InventoryPreferences => {
  try {
    const value: unknown = JSON.parse(raw);
    if (
      !isRecord(value) ||
      value.version !== 2 ||
      (value.view !== 'grid' && value.view !== 'list') ||
      (value.source !== null && !isSourceKind(value.source)) ||
      !Array.isArray(value.health) ||
      !value.health.every(isHealthFilter) ||
      !isScopeFilter(value.scope) ||
      !isNonEmptyStringArray(value.selectedTagIds)
    ) {
      return defaultPreferences();
    }

    const tagDisplay = value.tagDisplay === 'chips' ? 'chips' : 'list';
    const selectedTagIds = [...new Set(value.selectedTagIds)];
    return {
      version: 2,
      view: value.view,
      tagDisplay,
      source: value.source,
      health: [...new Set(value.health)],
      scope: value.scope,
      selectedTagIds:
        tagDisplay === 'chips' && selectedTagIds.length > 1
          ? []
          : selectedTagIds,
    };
  } catch {
    return defaultPreferences();
  }
};

interface LegacyCollection {
  kind: 'all' | 'favorites' | 'uncategorized' | 'category';
  categoryId?: string;
}

const parseLegacyCollection = (value: unknown): LegacyCollection | undefined => {
  if (!isRecord(value)) return undefined;
  if (
    value.kind === 'all' ||
    value.kind === 'favorites' ||
    value.kind === 'uncategorized'
  ) {
    return { kind: value.kind };
  }
  if (
    value.kind === 'category' &&
    typeof value.categoryId === 'string' &&
    value.categoryId.length > 0
  ) {
    return { kind: 'category', categoryId: value.categoryId };
  }
  return undefined;
};

const parseLegacyPreferences = (raw: string): InventoryPreferences => {
  try {
    const value: unknown = JSON.parse(raw);
    if (
      !isRecord(value) ||
      value.version !== 1 ||
      (value.view !== 'grid' && value.view !== 'list') ||
      !Array.isArray(value.sources) ||
      !value.sources.every(isSourceKind) ||
      !Array.isArray(value.health) ||
      !value.health.every(isHealthFilter)
    ) {
      return defaultPreferences();
    }
    const collection = parseLegacyCollection(value.collection);
    if (collection === undefined) return defaultPreferences();

    const sources = [...new Set(value.sources)];
    const source = sources.length === 1 ? (sources[0] ?? null) : null;
    const scope: ScopeFilter =
      collection.kind === 'favorites'
        ? 'favorites'
        : collection.kind === 'uncategorized'
          ? 'untagged'
          : 'all';
    const selectedTagIds =
      collection.kind === 'category' && collection.categoryId !== undefined
        ? [collection.categoryId]
        : [];

    return {
      version: 2,
      view: value.view,
      tagDisplay: 'list',
      source,
      health: [...new Set(value.health)],
      scope,
      selectedTagIds,
    };
  } catch {
    return defaultPreferences();
  }
};

export const loadPreferences = (
  storage: Pick<Storage, 'getItem'>,
): InventoryPreferences => {
  try {
    const current = storage.getItem(PREFERENCES_KEY);
    if (current !== null) return parseV2Preferences(current);

    const legacy = storage.getItem(LEGACY_PREFERENCES_KEY);
    return legacy === null ? defaultPreferences() : parseLegacyPreferences(legacy);
  } catch {
    return defaultPreferences();
  }
};

export const savePreferences = (
  storage: Pick<Storage, 'setItem'>,
  preferences: InventoryPreferences,
): void => {
  try {
    storage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    // A blocked or full storage area must not make the manager unusable.
  }
};
