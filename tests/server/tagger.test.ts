import { describe, expect, it } from 'vitest';

import {
  BUILTIN_TAG_DEFINITIONS,
  BUILTIN_TAGS,
  builtInTagId,
  classifySkillRules,
  ensureBuiltInTags,
} from '../../src/server/tagger.js';
import type { SkillRecord, UserData } from '../../src/shared/types.js';

const NOW = '2026-08-07T00:00:00.000Z';

const makeSkill = (
  id: string,
  overrides: Partial<SkillRecord> = {},
): SkillRecord => ({
  id,
  canonicalName: id,
  title: id,
  description: '',
  prompt: { text: '', generated: false },
  sources: [
    {
      kind: 'custom',
      root: '/skills',
      path: `/skills/${id}/SKILL.md`,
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

const makeData = (overrides: Partial<UserData> = {}): UserData => ({
  version: 2,
  tags: [],
  disabledRuleKeys: [],
  skills: {},
  updatedAt: '2026-08-06T00:00:00.000Z',
  ...overrides,
});

describe('built-in tags', () => {
  it('defines exactly 29 unique IDs, rule keys, and names', () => {
    expect(BUILTIN_TAG_DEFINITIONS).toHaveLength(29);
    expect(BUILTIN_TAGS).toHaveLength(29);
    expect(new Set(BUILTIN_TAGS.map(({ id }) => id)).size).toBe(29);
    expect(new Set(BUILTIN_TAGS.map(({ ruleKey }) => ruleKey)).size).toBe(29);
    expect(new Set(BUILTIN_TAGS.map(({ name }) => name)).size).toBe(29);
    expect(Object.isFrozen(BUILTIN_TAG_DEFINITIONS)).toBe(true);
    expect(
      BUILTIN_TAG_DEFINITIONS.every((definition) =>
        Object.isFrozen(definition),
      ),
    ).toBe(true);
    expect(Object.isFrozen(BUILTIN_TAGS)).toBe(true);
    expect(BUILTIN_TAGS.every((tag) => Object.isFrozen(tag))).toBe(true);
  });

  it('builds stable IDs from rule keys', () => {
    expect(builtInTagId('product-design')).toBe('builtin:product-design');
    expect(builtInTagId('chart')).toBe('builtin:chart');
    expect(BUILTIN_TAGS.map(({ id }) => id)).toEqual(
      BUILTIN_TAG_DEFINITIONS.map(([ruleKey]) => builtInTagId(ruleKey)),
    );
  });
});

describe('classifySkillRules', () => {
  it.each([
    [
      'platform',
      makeSkill('figma-library', {
        description: 'Build Figma variables, components, and visual design tokens.',
        sources: [
          {
            kind: 'plugin',
            root: '/plugins',
            path: '/plugins/design/figma-library/SKILL.md',
            healthy: true,
            warnings: [],
            plugin: {
              name: 'figma-tools',
              version: '1.0.0',
              marketplace: 'openai-api-curated',
            },
          },
        ],
      }),
      'figma',
    ],
    [
      'artifact',
      makeSkill('deck-builder', {
        title: 'Presentation builder',
        description: 'Create and edit PowerPoint slide decks.',
      }),
      'presentation',
    ],
    [
      'core task',
      makeSkill('interview-planner', {
        description: 'Plan user interviews and synthesize customer research.',
        prompt: { text: 'Create a user research plan.', generated: false },
      }),
      'user-research',
    ],
  ])('recognizes %s signals with stable 2-4 rule output', (_, skill, expected) => {
    const first = classifySkillRules(skill);
    const second = classifySkillRules(skill);

    expect(first).toEqual(second);
    expect(first.length).toBeGreaterThanOrEqual(2);
    expect(first.length).toBeLessThanOrEqual(4);
    expect(first).toContain(expected);
  });

  it.each([
    [
      'platform',
      makeSkill('design-tool', { description: 'Figma visual design' }),
      ['figma', 'visual-design'],
    ],
    [
      'artifact',
      makeSkill('authoring', { description: 'Writing document' }),
      ['document', 'writing'],
    ],
    [
      'core task',
      makeSkill('discovery', { description: 'User research writing' }),
      ['user-research', 'writing'],
    ],
  ])('ranks explicit %s signals above generic terms', (_, skill, expected) => {
    expect(classifySkillRules(skill).slice(0, 2)).toEqual(expected);
  });

  it('calibrates known ambiguous Skills exactly', () => {
    expect(classifySkillRules(makeSkill('make-prd'))).toEqual([
      'product-design',
      'writing',
      'document',
    ]);
    expect(classifySkillRules(makeSkill('obsidian-markdown'))).toEqual([
      'knowledge-management',
      'obsidian',
      'document',
    ]);
  });

  it('uses strong scored signals when disabled rules leave an override short', () => {
    const skill = makeSkill('make-prd', { description: 'Figma prototype' });

    expect(classifySkillRules(skill, ['product-design'])).toEqual([
      'writing',
      'document',
    ]);
    expect(
      classifySkillRules(skill, ['product-design', 'writing']),
    ).toEqual(['document', 'figma']);
    expect(
      classifySkillRules(skill, ['product-design', 'writing', 'document']),
    ).toEqual(['figma', 'prototype']);
  });

  it('uses normalized canonical metadata and plugin context', () => {
    const skill = makeSkill('opaque-id', {
      canonicalName: '  FIGMA-CODE-CONNECT  ',
      title: 'Component mapping',
      sources: [
        {
          kind: 'plugin',
          root: '/plugins',
          path: '/plugins/code-connect/SKILL.md',
          healthy: true,
          warnings: [],
          plugin: {
            name: 'Ｆｉｇｍａ',
            version: null,
            marketplace: 'OpenAI API Curated',
          },
        },
      ],
    });

    expect(classifySkillRules(skill)).toContain('figma');
  });

  it.each([
    'digital-marketing',
    'paragraph',
    'password',
    'protesting',
  ])('does not match English rule terms inside %s', (identity) => {
    expect(classifySkillRules(makeSkill(identity))).toEqual([
      'automation',
      'project-collaboration',
    ]);
  });

  it('does not multiply duplicate identity text across ID, canonical name, and title', () => {
    expect(
      classifySkillRules(makeSkill('writing', { description: 'Figma' })),
    ).toEqual(['figma', 'writing']);
  });

  it('gives a vague unknown Skill a deterministic two-rule fallback', () => {
    const skill = makeSkill('unknown', { title: '', canonicalName: '' });

    expect(classifySkillRules(skill)).toEqual([
      'automation',
      'project-collaboration',
    ]);
  });

  it('treats object prototype names as ordinary unknown Skill identities', () => {
    expect(classifySkillRules(makeSkill('__proto__'))).toEqual([
      'automation',
      'project-collaboration',
    ]);
  });

  it('uses the technical fallback for Chinese software development metadata', () => {
    const skill = makeSkill('gongju', { description: '软件开发' });

    expect(classifySkillRules(skill)).toEqual([
      'software-development',
      'development-workflow',
    ]);
    expect(classifySkillRules(skill, ['development-workflow'])).toEqual([
      'software-development',
      'automation',
    ]);
  });

  it('fully excludes disabled and unknown rules while preserving stable fallback', () => {
    const skill = makeSkill('make-prd');
    const result = classifySkillRules(skill, [
      'product-design',
      'writing',
      'not-a-built-in-rule',
    ]);

    expect(result).not.toContain('product-design');
    expect(result).not.toContain('writing');
    expect(result).not.toContain('not-a-built-in-rule');
    expect(result).toEqual(['document', 'automation']);
  });

  it('returns only the remaining enabled rules when almost all are disabled', () => {
    const enabled = 'chart';
    const disabled = BUILTIN_TAGS.map(({ ruleKey }) => ruleKey).filter(
      (ruleKey) => ruleKey !== enabled,
    );

    expect(classifySkillRules(makeSkill('unknown'), disabled)).toEqual([enabled]);
  });
});

describe('ensureBuiltInTags', () => {
  it('creates missing tags in catalog order and skips disabled rules', () => {
    const data = makeData({ disabledRuleKeys: ['writing', 'unknown-rule'] });
    const result = ensureBuiltInTags(data, NOW);

    expect(result.tags).toHaveLength(28);
    expect(result.tags[0]).toEqual({
      id: 'builtin:product-design',
      ruleKey: 'product-design',
      name: '产品设计',
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(result.tags.some(({ ruleKey }) => ruleKey === 'writing')).toBe(false);
  });

  it('preserves existing order and treats a legacy ID with the same rule as canonical', () => {
    const legacy = {
      id: 'legacy:migrated-product-design',
      ruleKey: 'product-design',
      name: '产品设计（已迁移）',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-02T00:00:00.000Z',
    };
    const custom = {
      id: 'custom:team',
      ruleKey: null,
      name: '团队自定义',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    };
    const result = ensureBuiltInTags(makeData({ tags: [custom, legacy] }), NOW);

    expect(result.tags.slice(0, 2)).toEqual([custom, legacy]);
    expect(
      result.tags.filter(({ ruleKey }) => ruleKey === 'product-design'),
    ).toEqual([legacy]);
    expect(result.tags.some(({ id }) => id === 'builtin:product-design')).toBe(
      false,
    );
  });

  it('rejects a reserved default ID owned by a different rule', () => {
    const data = makeData({
      tags: [
        {
          id: 'builtin:product-design',
          ruleKey: null,
          name: '自定义标签',
          createdAt: '2026-08-01T00:00:00.000Z',
          updatedAt: '2026-08-01T00:00:00.000Z',
        },
      ],
    });

    expect(() => ensureBuiltInTags(data, NOW)).toThrowError(
      'Built-in tag ID conflict',
    );
  });

  it('is idempotent and does not mutate its input', () => {
    const data = makeData();
    const original = structuredClone(data);

    const first = ensureBuiltInTags(data, NOW);
    const second = ensureBuiltInTags(first, NOW);

    expect(data).toEqual(original);
    expect(first.tags).toHaveLength(29);
    expect(second).toBe(first);
  });
});
