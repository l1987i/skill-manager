import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PREFERENCES,
  deriveFacetCounts,
  deriveInventoryCounts,
  filterSkills,
  LEGACY_PREFERENCES_KEY,
  loadPreferences,
  PREFERENCES_KEY,
  savePreferences,
} from '../../src/client/inventory.js';
import type { SkillRecord, Tag } from '../../src/shared/types.js';

const makeSkill = (overrides: Partial<SkillRecord> = {}): SkillRecord => ({
  id: 'skill-one',
  canonicalName: 'skill-one',
  title: 'Skill One',
  description: 'A useful skill.',
  prompt: { text: 'Use this skill.', generated: false },
  sources: [
    {
      kind: 'custom',
      root: '/safe/root',
      path: '/safe/root/skill-one/SKILL.md',
      healthy: true,
      warnings: [],
    },
  ],
  favorite: false,
  tagIds: [],
  note: '',
  warnings: [],
  ...overrides,
});

const makeTag = (id: string, name: string): Tag => ({
  id,
  name,
  ruleKey: null,
  createdAt: '2026-08-07T00:00:00.000Z',
  updatedAt: '2026-08-07T00:00:00.000Z',
});

const baseFilters = {
  query: '',
  source: null,
  health: [],
  scope: 'all',
  selectedTagIds: [],
} as const;

describe('filterSkills', () => {
  it('uses AND semantics for multiple selected tags', () => {
    const skills = [
      makeSkill({ id: 'both', tagIds: ['product', 'research'] }),
      makeSkill({ id: 'product-only', tagIds: ['product'] }),
      makeSkill({ id: 'research-only', tagIds: ['research'] }),
    ];

    expect(
      filterSkills(skills, {
        ...baseFilters,
        selectedTagIds: ['product', 'research'],
      }).map(({ id }) => id),
    ).toEqual(['both']);
  });

  it('combines favorites and tags across filter groups', () => {
    const skills = [
      makeSkill({ id: 'favorite-match', favorite: true, tagIds: ['product'] }),
      makeSkill({ id: 'not-favorite', tagIds: ['product'] }),
      makeSkill({ id: 'wrong-tag', favorite: true, tagIds: ['research'] }),
    ];

    expect(
      filterSkills(skills, {
        ...baseFilters,
        scope: 'favorites',
        selectedTagIds: ['product'],
      }).map(({ id }) => id),
    ).toEqual(['favorite-match']);
  });

  it('treats only skills with no tag IDs as untagged', () => {
    const skills = [
      makeSkill({ id: 'untagged', tagIds: [] }),
      makeSkill({ id: 'tagged', tagIds: ['product'] }),
    ];

    expect(
      filterSkills(skills, { ...baseFilters, scope: 'untagged' }).map(
        ({ id }) => id,
      ),
    ).toEqual(['untagged']);
  });

  it('uses one source selection and preserves OR within health', () => {
    const source = (kind: 'codex' | 'agents') => ({
      kind,
      root: `/${kind}`,
      path: `/${kind}/SKILL.md`,
      healthy: true,
      warnings: [],
    });
    const skills = [
      makeSkill({ id: 'codex-healthy', sources: [source('codex')] }),
      makeSkill({
        id: 'codex-warning',
        sources: [source('codex')],
        warnings: ['Prompt conflict'],
      }),
      makeSkill({ id: 'agents-healthy', sources: [source('agents')] }),
    ];

    expect(
      filterSkills(skills, {
        ...baseFilters,
        source: 'codex',
        health: ['healthy', 'warning'],
      }).map(({ id }) => id),
    ).toEqual(['codex-healthy', 'codex-warning']);
    expect(
      filterSkills(skills, {
        ...baseFilters,
        source: 'codex',
        health: ['healthy'],
      }).map(({ id }) => id),
    ).toEqual(['codex-healthy']);
  });

  it.each([
    ['标签中文名称', '产品 策划'],
    ['source kind', 'CC-SWITCH'],
    ['中文来源名', '插件'],
    ['备注', 'PRD 前使用'],
    ['NFKC 全角字符', 'ＰＲＤ　前使用'],
    ['prompt', '确认目标'],
  ])('searches %s with normalized text', (_field, query) => {
    const skill = makeSkill({
      id: 'match',
      tagIds: ['product'],
      note: '适合在  PRD\n前使用',
      prompt: { text: '先确认目标。', generated: false },
      sources: [
        {
          kind: 'cc-switch',
          root: '/switch',
          path: '/switch/SKILL.md',
          healthy: true,
          warnings: [],
        },
        {
          kind: 'plugin',
          root: '/plugin',
          path: '/plugin/SKILL.md',
          healthy: true,
          warnings: [],
        },
      ],
    });

    expect(
      filterSkills([makeSkill({ id: 'other' }), skill], {
        ...baseFilters,
        query,
        tagNames: { product: '产品 策划' },
      }).map(({ id }) => id),
    ).toEqual(['match']);
  });

  it('does not search inherited properties for missing tag names', () => {
    const skills = [
      makeSkill({ id: 'constructor', tagIds: ['constructor'] }),
      makeSkill({ id: 'to-string', tagIds: ['toString'] }),
    ];

    expect(
      filterSkills(skills, {
        ...baseFilters,
        query: 'native code',
        tagNames: {},
      }),
    ).toEqual([]);
  });
});

describe('deriveInventoryCounts', () => {
  it('counts one skill in every associated tag and deduplicates source kinds', () => {
    const tags = [makeTag('product', '产品'), makeTag('research', '研究')];
    const duplicateCodexSource = {
      kind: 'codex' as const,
      root: '/codex',
      path: '/codex/SKILL.md',
      healthy: true,
      warnings: [],
    };
    const skills = [
      makeSkill({
        id: 'both',
        favorite: true,
        tagIds: ['product', 'research'],
        sources: [duplicateCodexSource, { ...duplicateCodexSource }],
      }),
      makeSkill({
        id: 'untagged-warning',
        warnings: ['Conflict'],
        tagIds: [],
      }),
    ];

    expect(deriveInventoryCounts(skills, tags)).toEqual({
      all: 2,
      favorites: 1,
      untagged: 1,
      tags: { product: 1, research: 1 },
      sources: { codex: 1, agents: 0, 'cc-switch': 0, plugin: 0, custom: 1 },
      healthy: 1,
      warning: 1,
    });
  });

  it('counts undeclared prototype-key tag IDs as numbers', () => {
    const counts = deriveInventoryCounts(
      [
        makeSkill({
          tagIds: ['__proto__', 'constructor', 'toString'],
        }),
      ],
      [],
    );

    for (const tagId of ['__proto__', 'constructor', 'toString']) {
      expect(typeof counts.tags[tagId]).toBe('number');
      expect(counts.tags[tagId]).toBe(1);
    }
  });
});

describe('deriveFacetCounts', () => {
  const tags = [
    makeTag('a', '标签 A'),
    makeTag('b', '标签 B'),
    makeTag('c', '标签 C'),
  ];
  const source = (kind: 'codex' | 'agents' | 'plugin') => ({
    kind,
    root: `/${kind}`,
    path: `/${kind}/SKILL.md`,
    healthy: true,
    warnings: [],
  });
  const skills = [
    makeSkill({
      id: 'codex-ab',
      favorite: true,
      tagIds: ['a', 'b'],
      sources: [source('codex')],
    }),
    makeSkill({
      id: 'codex-abc',
      favorite: true,
      tagIds: ['a', 'b', 'c'],
      sources: [source('codex')],
    }),
    makeSkill({
      id: 'agents-ab',
      tagIds: ['a', 'b'],
      sources: [source('agents')],
    }),
    makeSkill({
      id: 'plugin-abc',
      favorite: true,
      tagIds: ['a', 'b', 'c'],
      sources: [source('plugin')],
    }),
    makeSkill({
      id: 'codex-warning-ab',
      favorite: true,
      tagIds: ['a', 'b'],
      sources: [source('codex')],
      warnings: ['Conflict'],
    }),
    makeSkill({
      id: 'codex-a',
      tagIds: ['a'],
      sources: [source('codex')],
    }),
    makeSkill({
      id: 'codex-untagged',
      favorite: true,
      sources: [source('codex')],
    }),
  ];

  it('removes only the candidate tag while retaining all other filters', () => {
    expect(
      deriveFacetCounts(skills, tags, {
        ...baseFilters,
        source: 'codex',
        health: ['healthy'],
        scope: 'favorites',
        selectedTagIds: ['a', 'b'],
      }),
    ).toEqual({
      all: 2,
      favorites: 2,
      untagged: 0,
      tags: { a: 2, b: 2, c: 1 },
      sources: { codex: 2, agents: 0, 'cc-switch': 0, plugin: 1, custom: 0 },
      healthy: 2,
      warning: 1,
    });
  });

  it('ignores the current scope while retaining query, source, and health', () => {
    expect(
      deriveFacetCounts(skills, tags, {
        ...baseFilters,
        source: 'codex',
        health: ['healthy'],
        scope: 'untagged',
      }),
    ).toMatchObject({ all: 4, favorites: 3, untagged: 1 });
  });

  it('returns correct facet counts for prototype-key tag IDs', () => {
    const specialTags = [
      makeTag('__proto__', '原型'),
      makeTag('constructor', '构造器'),
      makeTag('toString', '字符串化'),
    ];
    const specialSkills = [
      makeSkill({
        tagIds: ['__proto__', 'constructor', 'toString'],
      }),
    ];

    const inventoryCounts = deriveInventoryCounts(specialSkills, specialTags);
    const facetCounts = deriveFacetCounts(
      specialSkills,
      specialTags,
      baseFilters,
    );

    expect(Object.getPrototypeOf(inventoryCounts.tags)).toBeNull();
    expect(Object.getPrototypeOf(facetCounts.tags)).toBeNull();
    for (const tagId of ['__proto__', 'constructor', 'toString']) {
      expect(inventoryCounts.tags[tagId]).toBe(1);
      expect(facetCounts.tags[tagId]).toBe(1);
    }
  });
});

describe('inventory preferences', () => {
  it('round-trips v2 preferences through only the v2 key', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    };

    savePreferences(storage, {
      version: 2,
      view: 'list',
      tagDisplay: 'chips',
      source: 'plugin',
      health: ['warning'],
      scope: 'favorites',
      selectedTagIds: ['product'],
    });

    expect([...values.keys()]).toEqual([PREFERENCES_KEY]);
    expect(loadPreferences(storage)).toEqual({
      version: 2,
      view: 'list',
      tagDisplay: 'chips',
      source: 'plugin',
      health: ['warning'],
      scope: 'favorites',
      selectedTagIds: ['product'],
    });
  });

  it('deduplicates v2 arrays and clears multiple selected tags in chips mode', () => {
    const raw = JSON.stringify({
      version: 2,
      view: 'grid',
      tagDisplay: 'chips',
      source: null,
      health: ['warning', 'warning', 'healthy'],
      scope: 'all',
      selectedTagIds: ['a', 'a', 'b'],
    });

    expect(loadPreferences({ getItem: () => raw })).toEqual({
      version: 2,
      view: 'grid',
      tagDisplay: 'chips',
      source: null,
      health: ['warning', 'healthy'],
      scope: 'all',
      selectedTagIds: [],
    });
  });

  it('keeps loaded array preferences isolated from defaults and later loads', () => {
    const storage = { getItem: () => null };
    const first = loadPreferences(storage);

    first.health.push('warning');
    first.selectedTagIds.push('mutated');

    expect(DEFAULT_PREFERENCES.health).toEqual([]);
    expect(DEFAULT_PREFERENCES.selectedTagIds).toEqual([]);
    expect(DEFAULT_PREFERENCES.tagDisplay).toBe('list');
    expect(loadPreferences(storage)).toEqual(DEFAULT_PREFERENCES);
  });

  it.each([
    ['missing', undefined],
    ['invalid', 'tiles'],
  ] as const)(
    'falls back to list for a %s tag display while preserving other valid v2 fields',
    (_label, tagDisplay) => {
      const raw = JSON.stringify({
        version: 2,
        view: 'list',
        ...(tagDisplay === undefined ? {} : { tagDisplay }),
        source: 'agents',
        health: ['warning'],
        scope: 'favorites',
        selectedTagIds: ['product', 'research'],
      });

      expect(loadPreferences({ getItem: () => raw })).toEqual({
        version: 2,
        view: 'list',
        tagDisplay: 'list',
        source: 'agents',
        health: ['warning'],
        scope: 'favorites',
        selectedTagIds: ['product', 'research'],
      });
    },
  );

  it.each([
    null,
    '{oops',
    JSON.stringify({
      version: 1,
      view: 'grid',
      source: null,
      health: [],
      scope: 'all',
      selectedTagIds: [],
    }),
    JSON.stringify({
      version: 2,
      view: 'tiles',
      source: null,
      health: [],
      scope: 'all',
      selectedTagIds: [],
    }),
    JSON.stringify({
      version: 2,
      view: 'grid',
      source: 'unknown',
      health: [],
      scope: 'all',
      selectedTagIds: [],
    }),
    JSON.stringify({
      version: 2,
      view: 'grid',
      source: null,
      health: ['broken'],
      scope: 'all',
      selectedTagIds: [],
    }),
    JSON.stringify({
      version: 2,
      view: 'grid',
      source: null,
      health: [],
      scope: 'category',
      selectedTagIds: [],
    }),
    JSON.stringify({
      version: 2,
      view: 'grid',
      source: null,
      health: [],
      scope: 'all',
      selectedTagIds: [1],
    }),
    JSON.stringify({
      version: 2,
      view: 'grid',
      source: null,
      health: [],
      scope: 'all',
      selectedTagIds: [''],
    }),
  ])('falls back for an invalid v2 value %#', (raw) => {
    expect(loadPreferences({ getItem: () => raw })).toEqual(
      DEFAULT_PREFERENCES,
    );
  });

  it.each([
    [{ kind: 'all' }, 'all', []],
    [{ kind: 'favorites' }, 'favorites', []],
    [{ kind: 'uncategorized' }, 'untagged', []],
    [{ kind: 'category', categoryId: 'product' }, 'all', ['product']],
  ] as const)('migrates the v1 %o collection', (collection, scope, selectedTagIds) => {
    const legacy = JSON.stringify({
      version: 1,
      view: 'list',
      sources: ['codex'],
      health: ['warning', 'warning'],
      collection,
    });
    const storage = {
      getItem: (key: string) =>
        key === LEGACY_PREFERENCES_KEY ? legacy : null,
    };

    expect(loadPreferences(storage)).toEqual({
      version: 2,
      view: 'list',
      tagDisplay: 'list',
      source: 'codex',
      health: ['warning'],
      scope,
      selectedTagIds: [...selectedTagIds],
    });
  });

  it.each([
    [[], null],
    [['agents'], 'agents'],
    [['codex', 'agents'], null],
  ] as const)('migrates v1 sources %o to one source', (sources, source) => {
    const legacy = JSON.stringify({
      version: 1,
      view: 'grid',
      sources,
      health: [],
      collection: { kind: 'all' },
    });

    expect(
      loadPreferences({
        getItem: (key: string) =>
          key === LEGACY_PREFERENCES_KEY ? legacy : null,
      }),
    ).toEqual({ ...DEFAULT_PREFERENCES, source });
  });

  it('prefers a present v2 value over the legacy key', () => {
    const storage = {
      getItem: (key: string) =>
        key === PREFERENCES_KEY
          ? '{malformed'
          : JSON.stringify({
              version: 1,
              view: 'list',
              sources: ['codex'],
              health: [],
              collection: { kind: 'favorites' },
            }),
    };

    expect(loadPreferences(storage)).toEqual(DEFAULT_PREFERENCES);
  });

  it.each([
    {
      version: 1,
      view: 'grid',
      sources: ['unknown'],
      health: [],
      collection: { kind: 'all' },
    },
    {
      version: 1,
      view: 'grid',
      sources: [],
      health: [],
      collection: { kind: 'category', categoryId: '' },
    },
  ])('falls back when legacy preferences are malformed', (legacy) => {
    const storage = {
      getItem: (key: string) =>
        key === LEGACY_PREFERENCES_KEY ? JSON.stringify(legacy) : null,
    };

    expect(loadPreferences(storage)).toEqual(DEFAULT_PREFERENCES);
  });

  it('falls back when storage reads throw and ignores write failures', () => {
    expect(
      loadPreferences({
        getItem: () => {
          throw new Error('blocked');
        },
      }),
    ).toEqual(DEFAULT_PREFERENCES);

    expect(() =>
      savePreferences(
        {
          setItem: () => {
            throw new Error('full');
          },
        },
        DEFAULT_PREFERENCES,
      ),
    ).not.toThrow();
  });
});
