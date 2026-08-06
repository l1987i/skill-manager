import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PREFERENCES,
  deriveFacetCounts,
  deriveInventoryCounts,
  filterSkills,
  loadPreferences,
  PREFERENCES_KEY,
  savePreferences,
} from '../../src/client/inventory.js';
import type { Category, SkillRecord } from '../../src/shared/types.js';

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
  categoryId: null,
  note: '',
  warnings: [],
  ...overrides,
});

describe('filterSkills', () => {
  it('matches a skill by canonical name', () => {
    const skill = makeSkill({
      canonicalName: 'maie-requirement-clarifier',
      title: '需求澄清',
      description: '把模糊想法变清晰。',
      prompt: { text: '先确认目标。', generated: false },
    });

    expect(
      filterSkills([skill], {
        query: 'MAIE-REQUIREMENT',
        sources: [],
        health: [],
        collection: { kind: 'all' },
      }).map(({ id }) => id),
    ).toEqual(['skill-one']);
  });

  it('matches normalized Unicode text in a personal note', () => {
    const skills = [
      makeSkill({ id: 'other', title: 'Other' }),
      makeSkill({
        id: 'pm-make',
        canonicalName: 'pm-make',
        title: 'PM Make',
        note: '适合在  PRD\n前使用',
      }),
    ];

    expect(
      filterSkills(skills, {
        query: '  prd   前使用 ',
        sources: [],
        health: [],
        collection: { kind: 'all' },
      }).map(({ id }) => id),
    ).toEqual(['pm-make']);
  });

  it('uses OR within sources and health but AND across filter groups', () => {
    const skills = [
      makeSkill({
        id: 'codex-healthy',
        favorite: true,
        categoryId: 'product',
        sources: [
          {
            kind: 'codex',
            root: '/codex',
            path: '/codex/healthy/SKILL.md',
            healthy: true,
            warnings: [],
          },
        ],
      }),
      makeSkill({
        id: 'agents-warning',
        favorite: true,
        categoryId: 'product',
        warnings: ['Prompt conflict'],
        sources: [
          {
            kind: 'agents',
            root: '/agents',
            path: '/agents/warning/SKILL.md',
            healthy: true,
            warnings: [],
          },
        ],
      }),
      makeSkill({
        id: 'plugin-warning',
        favorite: false,
        categoryId: 'product',
        sources: [
          {
            kind: 'plugin',
            root: '/plugin',
            path: '/plugin/warning/SKILL.md',
            healthy: false,
            warnings: ['Root unavailable'],
          },
        ],
      }),
      makeSkill({ id: 'uncategorized' }),
    ];

    expect(
      filterSkills(skills, {
        query: '',
        sources: ['codex', 'agents'],
        health: ['healthy', 'warning'],
        collection: { kind: 'favorites' },
      }).map(({ id }) => id),
    ).toEqual(['codex-healthy', 'agents-warning']);
  });

  it('matches category name and source kind while preserving server order', () => {
    const skills = [
      makeSkill({
        id: 'second',
        categoryId: 'product',
        sources: [
          {
            kind: 'cc-switch',
            root: '/switch',
            path: '/switch/second/SKILL.md',
            healthy: true,
            warnings: [],
          },
        ],
      }),
      makeSkill({ id: 'first', categoryId: 'product' }),
    ];

    const categoryMatch = filterSkills(skills, {
      query: '产品 策划',
      sources: [],
      health: [],
      collection: { kind: 'all' },
      categoryNames: { product: '产品 策划' },
    });
    const sourceMatch = filterSkills(skills, {
      query: 'CC Switch',
      sources: [],
      health: [],
      collection: { kind: 'all' },
    });

    expect(categoryMatch.map(({ id }) => id)).toEqual(['second', 'first']);
    expect(sourceMatch.map(({ id }) => id)).toEqual(['second']);
  });

  it('supports uncategorized and category collections', () => {
    const skills = [
      makeSkill({ id: 'uncategorized', categoryId: null }),
      makeSkill({ id: 'product', categoryId: 'product' }),
      makeSkill({ id: 'research', categoryId: 'research' }),
    ];

    const base = { query: '', sources: [], health: [] } as const;
    expect(
      filterSkills(skills, {
        ...base,
        collection: { kind: 'uncategorized' },
      }).map(({ id }) => id),
    ).toEqual(['uncategorized']);
    expect(
      filterSkills(skills, {
        ...base,
        collection: { kind: 'category', categoryId: 'product' },
      }).map(({ id }) => id),
    ).toEqual(['product']);
  });
});

describe('deriveInventoryCounts', () => {
  it('derives collection, category, source, and warning counts', () => {
    const categories: Category[] = [
      {
        id: 'product',
        name: '产品',
        createdAt: '2026-08-07T00:00:00.000Z',
        updatedAt: '2026-08-07T00:00:00.000Z',
      },
    ];
    const skills = [
      makeSkill({ id: 'favorite', favorite: true, categoryId: 'product' }),
      makeSkill({
        id: 'warning',
        warnings: ['Conflict'],
        sources: [
          {
            kind: 'agents',
            root: '/agents',
            path: '/agents/warning/SKILL.md',
            healthy: true,
            warnings: [],
          },
        ],
      }),
    ];

    expect(deriveInventoryCounts(skills, categories)).toEqual({
      all: 2,
      favorites: 1,
      uncategorized: 1,
      categories: { product: 1 },
      sources: { codex: 0, agents: 1, 'cc-switch': 0, plugin: 0, custom: 1 },
      healthy: 1,
      warning: 1,
    });
  });
});

describe('deriveFacetCounts', () => {
  it('ignores each facet selection while honoring query and the other groups', () => {
    const categories: Category[] = [
      {
        id: 'product',
        name: '产品',
        createdAt: '2026-08-07T00:00:00.000Z',
        updatedAt: '2026-08-07T00:00:00.000Z',
      },
    ];
    const skills = [
      makeSkill({
        id: 'codex-healthy',
        favorite: true,
        categoryId: 'product',
        sources: [
          {
            kind: 'codex',
            root: '/codex',
            path: '/codex/healthy/SKILL.md',
            healthy: true,
            warnings: [],
          },
        ],
      }),
      makeSkill({
        id: 'agents-healthy',
        categoryId: 'product',
        sources: [
          {
            kind: 'agents',
            root: '/agents',
            path: '/agents/healthy/SKILL.md',
            healthy: true,
            warnings: [],
          },
        ],
      }),
      makeSkill({
        id: 'codex-warning',
        categoryId: 'product',
        warnings: ['Conflict'],
        sources: [
          {
            kind: 'codex',
            root: '/codex',
            path: '/codex/warning/SKILL.md',
            healthy: true,
            warnings: [],
          },
        ],
      }),
      makeSkill({ id: 'outside', categoryId: null }),
    ];

    expect(
      deriveFacetCounts(skills, categories, {
        query: '',
        sources: ['codex'],
        health: ['healthy'],
        collection: { kind: 'category', categoryId: 'product' },
        categoryNames: { product: '产品' },
      }),
    ).toEqual({
      all: 1,
      favorites: 1,
      uncategorized: 0,
      categories: { product: 1 },
      sources: { codex: 1, agents: 1, 'cc-switch': 0, plugin: 0, custom: 0 },
      healthy: 1,
      warning: 1,
    });
  });
});

describe('inventory preferences', () => {
  it('falls back for missing, malformed, or stale storage', () => {
    for (const raw of [null, '{oops', JSON.stringify({ version: 0, view: 'list' })]) {
      const storage = { getItem: () => raw };
      expect(loadPreferences(storage)).toEqual(DEFAULT_PREFERENCES);
    }
  });

  it('round-trips only versioned view and filter preferences', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    };

    savePreferences(storage, {
      version: 1,
      view: 'list',
      sources: ['codex', 'plugin'],
      health: ['warning'],
      collection: { kind: 'category', categoryId: 'product' },
    });

    expect([...values.keys()]).toEqual([PREFERENCES_KEY]);
    expect(loadPreferences(storage)).toEqual({
      version: 1,
      view: 'list',
      sources: ['codex', 'plugin'],
      health: ['warning'],
      collection: { kind: 'category', categoryId: 'product' },
    });
  });
});
