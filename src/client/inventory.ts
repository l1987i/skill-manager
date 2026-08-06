import type { Category, SkillRecord, SourceKind } from '../shared/types.js';

const SOURCE_KINDS = [
  'codex',
  'agents',
  'cc-switch',
  'plugin',
  'custom',
] as const satisfies readonly SourceKind[];

const SOURCE_SEARCH_LABELS: Record<SourceKind, string> = {
  codex: 'Codex',
  agents: 'Agents',
  'cc-switch': 'CC Switch',
  plugin: '插件 plugin',
  custom: '自定义 custom',
};

export type HealthFilter = 'healthy' | 'warning';

export type CollectionFilter =
  | { kind: 'all' }
  | { kind: 'favorites' }
  | { kind: 'uncategorized' }
  | { kind: 'category'; categoryId: string };

export interface InventoryFilters {
  query: string;
  sources: readonly SourceKind[];
  health: readonly HealthFilter[];
  collection: CollectionFilter;
  categoryNames?: Readonly<Record<string, string>>;
}

export type ViewMode = 'grid' | 'list';

export interface InventoryPreferences {
  version: 1;
  view: ViewMode;
  sources: SourceKind[];
  health: HealthFilter[];
  collection: CollectionFilter;
}

export interface InventoryCounts {
  all: number;
  favorites: number;
  uncategorized: number;
  categories: Record<string, number>;
  sources: Record<SourceKind, number>;
  healthy: number;
  warning: number;
}

export const PREFERENCES_KEY = 'codex-skill-manager:inventory:v1';

export const DEFAULT_PREFERENCES: InventoryPreferences = {
  version: 1,
  view: 'grid',
  sources: [],
  health: [],
  collection: { kind: 'all' },
};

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

const matchesCollection = (
  skill: SkillRecord,
  collection: CollectionFilter,
): boolean => {
  switch (collection.kind) {
    case 'all':
      return true;
    case 'favorites':
      return skill.favorite;
    case 'uncategorized':
      return skill.categoryId === null;
    case 'category':
      return skill.categoryId === collection.categoryId;
  }
};

export const filterSkills = (
  skills: readonly SkillRecord[],
  filters: InventoryFilters,
): SkillRecord[] => {
  const query = normalizeText(filters.query);

  return skills.filter((skill) => {
    if (!matchesCollection(skill, filters.collection)) return false;
    if (
      filters.sources.length > 0 &&
      !skill.sources.some((source) => filters.sources.includes(source.kind))
    ) {
      return false;
    }
    if (filters.health.length > 0) {
      const health: HealthFilter = skillHasWarning(skill)
        ? 'warning'
        : 'healthy';
      if (!filters.health.includes(health)) return false;
    }
    if (query.length === 0) return true;
    const categoryName =
      skill.categoryId === null
        ? ''
        : (filters.categoryNames?.[skill.categoryId] ?? '');
    return normalizeText(
      [
        skill.canonicalName,
        skill.title,
        skill.description,
        skill.prompt.text,
        skill.note,
        categoryName,
        ...skill.sources.flatMap(({ kind }) => [kind, SOURCE_SEARCH_LABELS[kind]]),
      ].join(' '),
    ).includes(query);
  });
};

export const deriveInventoryCounts = (
  skills: readonly SkillRecord[],
  categories: readonly Category[],
): InventoryCounts => {
  const counts: InventoryCounts = {
    all: skills.length,
    favorites: 0,
    uncategorized: 0,
    categories: Object.fromEntries(
      categories.map(({ id }) => [id, 0]),
    ) as Record<string, number>,
    sources: { codex: 0, agents: 0, 'cc-switch': 0, plugin: 0, custom: 0 },
    healthy: 0,
    warning: 0,
  };

  for (const skill of skills) {
    if (skill.favorite) counts.favorites += 1;
    if (skill.categoryId === null) {
      counts.uncategorized += 1;
    } else {
      counts.categories[skill.categoryId] =
        (counts.categories[skill.categoryId] ?? 0) + 1;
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
  categories: readonly Category[],
  filters: InventoryFilters,
): InventoryCounts => {
  const collectionCounts = deriveInventoryCounts(
    filterSkills(skills, { ...filters, collection: { kind: 'all' } }),
    categories,
  );
  const sourceCounts = deriveInventoryCounts(
    filterSkills(skills, { ...filters, sources: [] }),
    categories,
  );
  const healthCounts = deriveInventoryCounts(
    filterSkills(skills, { ...filters, health: [] }),
    categories,
  );

  return {
    ...collectionCounts,
    sources: sourceCounts.sources,
    healthy: healthCounts.healthy,
    warning: healthCounts.warning,
  };
};

const isSourceKind = (value: unknown): value is SourceKind =>
  typeof value === 'string' && SOURCE_KINDS.some((kind) => kind === value);

const isHealthFilter = (value: unknown): value is HealthFilter =>
  value === 'healthy' || value === 'warning';

const parseCollection = (value: unknown): CollectionFilter | undefined => {
  if (typeof value !== 'object' || value === null || !('kind' in value)) {
    return undefined;
  }
  if (
    value.kind === 'all' ||
    value.kind === 'favorites' ||
    value.kind === 'uncategorized'
  ) {
    return { kind: value.kind };
  }
  if (
    value.kind === 'category' &&
    'categoryId' in value &&
    typeof value.categoryId === 'string' &&
    value.categoryId.length > 0
  ) {
    return { kind: 'category', categoryId: value.categoryId };
  }
  return undefined;
};

const parsePreferences = (raw: string | null): InventoryPreferences => {
  if (raw === null) return structuredClone(DEFAULT_PREFERENCES);
  try {
    const value: unknown = JSON.parse(raw);
    if (
      typeof value !== 'object' ||
      value === null ||
      !('version' in value) ||
      value.version !== 1 ||
      !('view' in value) ||
      (value.view !== 'grid' && value.view !== 'list') ||
      !('sources' in value) ||
      !Array.isArray(value.sources) ||
      !value.sources.every(isSourceKind) ||
      !('health' in value) ||
      !Array.isArray(value.health) ||
      !value.health.every(isHealthFilter) ||
      !('collection' in value)
    ) {
      return structuredClone(DEFAULT_PREFERENCES);
    }
    const collection = parseCollection(value.collection);
    if (collection === undefined) return structuredClone(DEFAULT_PREFERENCES);
    return {
      version: 1,
      view: value.view,
      sources: [...new Set(value.sources)],
      health: [...new Set(value.health)],
      collection,
    };
  } catch {
    return structuredClone(DEFAULT_PREFERENCES);
  }
};

export const loadPreferences = (
  storage: Pick<Storage, 'getItem'>,
): InventoryPreferences => {
  try {
    return parsePreferences(storage.getItem(PREFERENCES_KEY));
  } catch {
    return structuredClone(DEFAULT_PREFERENCES);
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
