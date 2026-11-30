import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { UserStore } from '../../src/server/store.js';
import {
  BUILTIN_TAGS,
  builtInTagId,
} from '../../src/server/tagger.js';
import type {
  SkillRecord,
  SkillSource,
  UpdateSkillStateRequest,
  UserData,
} from '../../src/shared/types.js';

const temporaryDirectories: string[] = [];
const OLD = '2026-08-01T00:00:00.000Z';
const NOW = '2026-08-07T10:00:00.000Z';

async function temporaryStorePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'skill-manager-store-'));
  temporaryDirectories.push(directory);
  return join(directory, 'user-data.json');
}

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

const makeV2 = (overrides: Partial<UserData> = {}): UserData => ({
  version: 2,
  tags: [],
  disabledRuleKeys: [],
  skills: {},
  updatedAt: NOW,
  ...overrides,
});

const legacySkill = (categoryId: string | null) => ({
  skillId: 'legacy-skill',
  favorite: true,
  categoryId,
  note: 'legacy note',
  updatedAt: OLD,
  firstSeenAt: OLD,
  lastSeenAt: OLD,
  missingSince: null,
});

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe('UserStore v1 migration and v2 loading', () => {
  it('creates a complete version-2 store with enabled built-in tags', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath, { now: () => new Date(NOW) });

    const data = await store.load();

    expect(data).toMatchObject({
      version: 2,
      disabledRuleKeys: [],
      skills: {},
      updatedAt: NOW,
    });
    expect(data.tags).toHaveLength(29);
    expect(data.tags.map(({ id }) => id)).toEqual(
      BUILTIN_TAGS.map(({ id }) => id),
    );
    expect(Object.getPrototypeOf(data.skills)).toBeNull();
    expect(JSON.parse(await readFile(dataPath, 'utf8'))).toEqual(data);
  });

  it('migrates literal v1 categories and skills before publishing data', async () => {
    const dataPath = await temporaryStorePath();
    const v1 = {
      version: 1,
      categories: [
        {
          id: 'legacy-figma',
          name: '  Ｆｉｇｍａ  ',
          createdAt: OLD,
          updatedAt: OLD,
        },
        {
          id: 'legacy-team',
          name: '团队常用',
          createdAt: OLD,
          updatedAt: OLD,
        },
      ],
      skills: {
        'with-category': {
          ...legacySkill('legacy-team'),
          skillId: 'with-category',
        },
        'without-category': {
          ...legacySkill(null),
          skillId: 'without-category',
          favorite: false,
          note: '',
        },
      },
      updatedAt: OLD,
    };
    await writeFile(dataPath, JSON.stringify(v1));

    const data = await new UserStore(dataPath, {
      now: () => new Date(NOW),
    }).load();

    expect(data.version).toBe(2);
    expect(data.tags).toHaveLength(30);
    expect(data.tags.slice(0, 2)).toEqual([
      {
        id: 'legacy-figma',
        name: 'Ｆｉｇｍａ',
        ruleKey: 'figma',
        createdAt: OLD,
        updatedAt: OLD,
      },
      {
        id: 'legacy-team',
        name: '团队常用',
        ruleKey: null,
        createdAt: OLD,
        updatedAt: OLD,
      },
    ]);
    expect(
      data.tags.some(({ id }) => id === builtInTagId('figma')),
    ).toBe(false);
    expect(data.skills['with-category']).toEqual({
      skillId: 'with-category',
      favorite: true,
      tagIds: ['legacy-team'],
      tagsInitialized: false,
      note: 'legacy note',
      updatedAt: OLD,
      firstSeenAt: OLD,
      lastSeenAt: OLD,
      missingSince: null,
    });
    expect(data.skills['without-category']).toMatchObject({
      tagIds: [],
      tagsInitialized: false,
      updatedAt: OLD,
      firstSeenAt: OLD,
      lastSeenAt: OLD,
    });
    expect(Object.getPrototypeOf(data.skills)).toBeNull();
    expect(JSON.parse(await readFile(dataPath, 'utf8'))).toEqual(data);
  });

  it.each([
    ['malformed v1', { version: 1, categories: [], skills: 'bad', updatedAt: NOW }, 'INVALID_DATA'],
    ['unsupported version', { version: 3, tags: [], disabledRuleKeys: [], skills: {}, updatedAt: NOW }, 'UNSUPPORTED_VERSION'],
  ])('rejects %s without overwriting source bytes', async (_label, value, code) => {
    const dataPath = await temporaryStorePath();
    const contents = JSON.stringify(value);
    await writeFile(dataPath, contents);

    await expect(new UserStore(dataPath).load()).rejects.toMatchObject({ code });
    expect(await readFile(dataPath, 'utf8')).toBe(contents);
  });

  it.each(['beforeRename', 'syncDirectory'] as const)(
    'keeps v1 bytes and memory unpublished when migration %s fails',
    async (failurePoint) => {
      const dataPath = await temporaryStorePath();
      const contents = JSON.stringify({
        version: 1,
        categories: [],
        skills: {},
        updatedAt: OLD,
      });
      await writeFile(dataPath, contents);
      const store = new UserStore(dataPath, {
        now: () => new Date(NOW),
        ...(failurePoint === 'beforeRename'
          ? { beforeRename: () => { throw new Error('injected rename failure'); } }
          : { syncDirectory: async () => { throw new Error('injected sync failure'); } }),
      });

      await expect(store.load()).rejects.toMatchObject({
        code: 'PERSISTENCE_ERROR',
      });
      expect(await readFile(dataPath, 'utf8')).toBe(contents);
      await expect(store.updateSkill('skill', { favorite: true })).rejects.toMatchObject({
        code: 'NOT_LOADED',
      });
    },
  );

  it('rejects a migrated custom category occupying a built-in default ID', async () => {
    const dataPath = await temporaryStorePath();
    const contents = JSON.stringify({
      version: 1,
      categories: [
        {
          id: builtInTagId('writing'),
          name: 'Legacy custom',
          createdAt: OLD,
          updatedAt: OLD,
        },
      ],
      skills: {},
      updatedAt: OLD,
    });
    await writeFile(dataPath, contents);

    await expect(new UserStore(dataPath).load()).rejects.toMatchObject({
      code: 'INVALID_DATA',
    });
    expect(await readFile(dataPath, 'utf8')).toBe(contents);
  });

  it('preserves v1 core bytes when stale artifact cleanup fails', async () => {
    const dataPath = await temporaryStorePath();
    const contents = JSON.stringify({
      version: 1,
      categories: [],
      skills: {},
      updatedAt: OLD,
    });
    await writeFile(dataPath, contents);
    const staleDirectory = join(
      dataPath,
      '..',
      '.user-data.json.skill-manager-blocked.tmp',
    );
    await mkdir(staleDirectory);
    await writeFile(join(staleDirectory, 'non-empty'), 'blocked');
    const store = new UserStore(dataPath, { now: () => new Date(NOW) });

    await expect(store.load()).rejects.toMatchObject({
      code: 'PERSISTENCE_ERROR',
    });
    expect(await readFile(dataPath, 'utf8')).toBe(contents);
    await expect(
      store.updateSkill('skill', { favorite: true }),
    ).rejects.toMatchObject({ code: 'NOT_LOADED' });
  });
});

describe('UserStore v2 strict validation', () => {
  const customTag = {
    id: 'custom',
    name: 'Custom',
    ruleKey: null,
    createdAt: OLD,
    updatedAt: OLD,
  };
  const skill = {
    skillId: 'skill',
    favorite: false,
    tagIds: ['custom'],
    tagsInitialized: true,
    note: '',
    updatedAt: OLD,
    firstSeenAt: OLD,
    lastSeenAt: OLD,
    missingSince: null,
  };

  it.each([
    ['duplicate tag ID', makeV2({ tags: [customTag, { ...customTag, name: 'Other' }] })],
    ['Unicode-equivalent tag name', makeV2({ tags: [customTag, { ...customTag, id: 'other', name: 'Ｃｕｓｔｏｍ' }] })],
    ['duplicate ruleKey', makeV2({ tags: [
      { ...customTag, id: 'one', name: 'One', ruleKey: 'writing' },
      { ...customTag, id: 'two', name: 'Two', ruleKey: 'writing' },
    ] })],
    ['unknown tag ruleKey', makeV2({ tags: [{ ...customTag, ruleKey: 'unknown' }] })],
    ['duplicate disabled ruleKey', makeV2({ disabledRuleKeys: ['writing', 'writing'] })],
    ['unknown disabled ruleKey', makeV2({ disabledRuleKeys: ['unknown'] })],
    ['disabled rule still present', makeV2({
      tags: [{ ...customTag, ruleKey: 'writing' }],
      disabledRuleKeys: ['writing'],
    })],
    ['duplicate skill tagIds', makeV2({
      tags: [customTag],
      skills: { skill: { ...skill, tagIds: ['custom', 'custom'] } },
    })],
    ['unknown skill tagId', makeV2({
      tags: [customTag],
      skills: { skill: { ...skill, tagIds: ['missing'] } },
    })],
    ['tagsInitialized type', makeV2({
      tags: [customTag],
      skills: { skill: { ...skill, tagsInitialized: 'yes' as unknown as boolean } },
    })],
    ['tag time inversion', makeV2({
      tags: [{ ...customTag, createdAt: NOW, updatedAt: OLD }],
    })],
    ['skill time inversion', makeV2({
      tags: [customTag],
      skills: { skill: { ...skill, firstSeenAt: NOW, lastSeenAt: OLD } },
    })],
    ['tag updated after root', makeV2({
      tags: [{ ...customTag, updatedAt: '2026-08-08T00:00:00.000Z' }],
    })],
    ['skill updated after root', makeV2({
      tags: [customTag],
      skills: {
        skill: {
          ...skill,
          updatedAt: '2026-08-08T00:00:00.000Z',
        },
      },
    })],
    ['missing before last seen', makeV2({
      tags: [customTag],
      skills: {
        skill: {
          ...skill,
          lastSeenAt: '2026-08-02T00:00:00.000Z',
          updatedAt: '2026-08-03T00:00:00.000Z',
          missingSince: OLD,
        },
      },
    })],
    ['note too long', makeV2({
      tags: [customTag],
      skills: { skill: { ...skill, note: 'x'.repeat(10_001) } },
    })],
    ['untrimmed tag name', makeV2({
      tags: [{ ...customTag, name: ' Custom ' }],
    })],
  ])('rejects %s', async (_label, data) => {
    const dataPath = await temporaryStorePath();
    const contents = JSON.stringify(data);
    await writeFile(dataPath, contents);

    await expect(new UserStore(dataPath).load()).rejects.toMatchObject({
      code: 'INVALID_DATA',
    });
    expect(await readFile(dataPath, 'utf8')).toBe(contents);
  });

  it.each([
    ['root', { ...makeV2(), extra: true }],
    [
      'tag',
      makeV2({
        tags: [
          { ...customTag, extra: true } as unknown as UserData['tags'][number],
        ],
      }),
    ],
    [
      'skill',
      makeV2({
        tags: [customTag],
        skills: {
          skill: {
            ...skill,
            extra: true,
          } as unknown as UserData['skills'][string],
        },
      }),
    ],
  ])('rejects unknown %s keys', async (_label, data) => {
    const dataPath = await temporaryStorePath();
    await writeFile(dataPath, JSON.stringify(data));
    await expect(new UserStore(dataPath).load()).rejects.toMatchObject({
      code: 'INVALID_DATA',
    });
  });
});

describe('UserStore tag lifecycle', () => {
  it('creates and renames custom tags with normalized unique names and IDs', async () => {
    const dataPath = await temporaryStorePath();
    const ids = [
      'custom-one',
      'custom-two',
      'builtin:reserved',
      '   ',
      'custom-two',
    ];
    let now = new Date(OLD);
    const store = new UserStore(dataPath, {
      now: () => now,
      generateId: () => ids.shift() ?? 'unexpected',
    });
    await store.load();

    const first = await store.createTag(' Team ');
    expect(first).toEqual({
      id: 'custom-one',
      name: 'Team',
      ruleKey: null,
      createdAt: OLD,
      updatedAt: OLD,
    });
    await expect(store.createTag('Ｔｅａｍ')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    const second = await store.createTag('Other');
    now = new Date(NOW);
    const renamed = await store.renameTag(second.id, ' Renamed ');
    expect(renamed).toEqual({
      ...second,
      name: 'Renamed',
      updatedAt: NOW,
    });
    await expect(store.renameTag(second.id, 'team')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(store.renameTag('missing', 'Name')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(store.createTag('Reserved')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(store.createTag('Blank ID')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(store.createTag('Duplicate ID')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('requires a complete exact reorder and persists the requested order', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath, { generateId: () => 'custom' });
    const initial = await store.load();
    await store.createTag('Custom');
    const ids = [...initial.tags.map(({ id }) => id), 'custom'];

    for (const invalid of [
      ids.slice(1),
      [...ids.slice(0, -1), ids[0]!],
      [...ids.slice(0, -1), 'missing'],
      null as unknown as string[],
    ]) {
      await expect(store.reorderTags(invalid)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    }
    const reversed = [...ids].reverse();
    expect((await store.reorderTags(reversed)).map(({ id }) => id)).toEqual(reversed);
    expect((await new UserStore(dataPath).load()).tags.map(({ id }) => id)).toEqual(reversed);
  });

  it('deletes tags, cleans skill references, and disables deleted built-in rules', async () => {
    const dataPath = await temporaryStorePath();
    const ids = ['custom', 'replacement-writing'];
    let now = new Date(OLD);
    const store = new UserStore(dataPath, {
      now: () => now,
      generateId: () => ids.shift() ?? 'unexpected',
    });
    await store.load();
    const custom = await store.createTag('Custom');
    await store.updateSkill('skill', {
      favorite: true,
      tagIds: [builtInTagId('writing'), custom.id],
      note: 'keep me',
    });
    now = new Date(NOW);

    expect(await store.deleteTag(builtInTagId('writing'))).toEqual(['skill']);
    const afterDelete = await store.load();
    expect(afterDelete.disabledRuleKeys).toEqual(['writing']);
    expect(afterDelete.tags.some(({ ruleKey }) => ruleKey === 'writing')).toBe(false);
    expect(afterDelete.skills.skill).toMatchObject({
      favorite: true,
      tagIds: [custom.id],
      tagsInitialized: true,
      note: 'keep me',
      updatedAt: NOW,
    });

    const replacement = await store.createTag('写作');
    expect(replacement).toMatchObject({ id: 'replacement-writing', ruleKey: null });
    expect((await store.deleteTag(custom.id))).toEqual(['skill']);
    expect((await store.load()).disabledRuleKeys).toEqual(['writing']);
    await expect(store.deleteTag('missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('UserStore skill updates and one-time classification', () => {
  it('validates partial skill updates and sets initialization only for tagIds', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath, { now: () => new Date(NOW) });
    await store.load();

    const draft = await store.updateSkill('skill', {
      favorite: true,
      note: 'first\r\nsecond\r',
    });
    expect(draft).toMatchObject({
      favorite: true,
      tagIds: [],
      tagsInitialized: false,
      note: 'first\nsecond\n',
    });
    const selected = [builtInTagId('writing'), builtInTagId('document')];
    const updated = await store.updateSkill('skill', { tagIds: selected });
    selected.pop();
    expect(updated).toMatchObject({
      tagIds: [builtInTagId('writing'), builtInTagId('document')],
      tagsInitialized: true,
    });
    expect((await store.updateSkill('skill', { note: 'later' })).tagsInitialized).toBe(true);
  });

  it.each([
    ['empty skill ID', '  ', {}, 'VALIDATION_ERROR'],
    ['non-object patch', 'skill', null, 'VALIDATION_ERROR'],
    ['old categoryId', 'skill', { categoryId: null }, 'VALIDATION_ERROR'],
    ['bad favorite', 'skill', { favorite: 'yes' }, 'VALIDATION_ERROR'],
    ['bad tagIds type', 'skill', { tagIds: 'tag' }, 'VALIDATION_ERROR'],
    ['duplicate tagIds', 'skill', { tagIds: [builtInTagId('writing'), builtInTagId('writing')] }, 'VALIDATION_ERROR'],
    ['unknown tag', 'skill', { tagIds: ['missing'] }, 'NOT_FOUND'],
    ['long note', 'skill', { note: 'x'.repeat(10_001) }, 'VALIDATION_ERROR'],
  ])('rejects %s', async (_label, skillId, patch, code) => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath);
    await store.load();
    await expect(
      store.updateSkill(skillId, patch as UpdateSkillStateRequest),
    ).rejects.toMatchObject({ code });
  });

  it('classifies new known and unknown skills into canonical tags once', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath, { now: () => new Date(NOW) });
    await store.load();

    const first = await store.reconcileSeenSkills([
      makeSkill('make-prd'),
      makeSkill('unknown', { canonicalName: '', title: '' }),
    ]);
    expect(first.skills['make-prd']?.tagIds).toEqual([
      builtInTagId('product-design'),
      builtInTagId('writing'),
      builtInTagId('document'),
    ]);
    expect(first.skills.unknown?.tagIds).toEqual([
      builtInTagId('automation'),
      builtInTagId('project-collaboration'),
    ]);
    for (const state of Object.values(first.skills)) {
      expect(state.tagsInitialized).toBe(true);
      expect(state.tagIds.length).toBeGreaterThanOrEqual(2);
      expect(state.tagIds.length).toBeLessThanOrEqual(4);
      expect(state.tagIds.every((id) => first.tags.some((tag) => tag.id === id))).toBe(true);
    }
  });

  it('returns a null-prototype skill map after reconciliation', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath);
    await store.load();

    const data = await store.reconcileSeenSkills([makeSkill('skill')]);

    expect(Object.getPrototypeOf(data.skills)).toBeNull();
  });

  it('keeps a migrated category while filling and capping automatic tags', async () => {
    const dataPath = await temporaryStorePath();
    await writeFile(dataPath, JSON.stringify({
      version: 1,
      categories: [{ id: 'legacy', name: '旧分类', createdAt: OLD, updatedAt: OLD }],
      skills: {
        'make-prd': { ...legacySkill('legacy'), skillId: 'make-prd' },
      },
      updatedAt: OLD,
    }));
    const store = new UserStore(dataPath, { now: () => new Date(NOW) });
    await store.load();

    const data = await store.reconcileSeenSkills([makeSkill('make-prd')]);
    expect(data.skills['make-prd']?.tagIds).toEqual([
      'legacy',
      builtInTagId('product-design'),
      builtInTagId('writing'),
      builtInTagId('document'),
    ]);
    expect(data.skills['make-prd']?.tagsInitialized).toBe(true);
  });

  it('uses a migrated built-in category ID as the canonical classifier target', async () => {
    const dataPath = await temporaryStorePath();
    await writeFile(
      dataPath,
      JSON.stringify({
        version: 1,
        categories: [
          {
            id: 'legacy-product-design',
            name: '产品设计',
            createdAt: OLD,
            updatedAt: OLD,
          },
        ],
        skills: {
          'make-prd': {
            ...legacySkill('legacy-product-design'),
            skillId: 'make-prd',
          },
        },
        updatedAt: OLD,
      }),
    );
    const store = new UserStore(dataPath, { now: () => new Date(NOW) });
    await store.load();

    const data = await store.reconcileSeenSkills([makeSkill('make-prd')]);
    const tagIds = data.skills['make-prd']?.tagIds ?? [];
    expect(tagIds).toContain('legacy-product-design');
    expect(tagIds).not.toContain(builtInTagId('product-design'));
    expect(tagIds.length).toBeGreaterThanOrEqual(2);
    expect(tagIds.length).toBeLessThanOrEqual(4);
  });

  it('previews migrated legacy tags with the exact formal reconciliation result without publishing', async () => {
    const dataPath = await temporaryStorePath();
    await writeFile(
      dataPath,
      JSON.stringify({
        version: 1,
        categories: [
          {
            id: 'legacy-product-design',
            name: '产品设计',
            createdAt: OLD,
            updatedAt: OLD,
          },
        ],
        skills: {
          'make-prd': {
            ...legacySkill('legacy-product-design'),
            skillId: 'make-prd',
          },
        },
        updatedAt: OLD,
      }),
    );
    const store = new UserStore(dataPath, { now: () => new Date(NOW) });
    const loaded = await store.load();
    const before = await readFile(dataPath);

    const preview = await store.previewReconcileSeenSkills([
      makeSkill('make-prd'),
    ]);

    expect(preview.skills['make-prd']?.tagIds).toContain(
      'legacy-product-design',
    );
    expect(preview.skills['make-prd']?.tagIds).not.toContain(
      builtInTagId('product-design'),
    );
    expect(preview.skills['make-prd']?.tagIds.length).toBeGreaterThanOrEqual(2);
    expect(preview.skills['make-prd']?.tagIds.length).toBeLessThanOrEqual(4);
    expect(await readFile(dataPath)).toEqual(before);
    expect(await store.load()).toEqual(loaded);

    const persisted = await store.reconcileSeenSkills([makeSkill('make-prd')]);
    expect(persisted.skills['make-prd']?.tagIds).toEqual(
      preview.skills['make-prd']?.tagIds,
    );
  });

  it('previews disabled rules with the exact formal result without reviving deleted tags', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath, { now: () => new Date(NOW) });
    await store.load();
    await store.deleteTag(builtInTagId('writing'));
    const loaded = await store.load();
    const before = await readFile(dataPath);

    const preview = await store.previewReconcileSeenSkills([
      makeSkill('make-prd'),
    ]);

    expect(preview.disabledRuleKeys).toContain('writing');
    expect(preview.tags.some(({ ruleKey }) => ruleKey === 'writing')).toBe(false);
    expect(preview.skills['make-prd']?.tagIds).not.toContain(
      builtInTagId('writing'),
    );
    expect(await readFile(dataPath)).toEqual(before);
    expect(await store.load()).toEqual(loaded);

    const persisted = await store.reconcileSeenSkills([makeSkill('make-prd')]);
    expect(persisted.skills['make-prd']?.tagIds).toEqual(
      preview.skills['make-prd']?.tagIds,
    );
    expect(persisted.tags.some(({ ruleKey }) => ruleKey === 'writing')).toBe(
      false,
    );
  });

  it('does not recalculate initialized tags after manual changes or metadata updates', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath);
    await store.load();
    await store.reconcileSeenSkills([makeSkill('make-prd')]);
    await store.updateSkill('make-prd', { tagIds: [builtInTagId('chart')] });
    await store.updateSkill('make-prd', { favorite: true, note: 'manual' });

    const rescanned = await store.reconcileSeenSkills([makeSkill('make-prd')]);
    expect(rescanned.skills['make-prd']).toMatchObject({
      tagIds: [builtInTagId('chart')],
      tagsInitialized: true,
      favorite: true,
      note: 'manual',
    });
  });

  it('does not recreate a deleted built-in tag during later reconciliation', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath);
    await store.load();
    await store.deleteTag(builtInTagId('writing'));

    const data = await store.reconcileSeenSkills([makeSkill('make-prd')]);
    expect(data.tags.some(({ ruleKey }) => ruleKey === 'writing')).toBe(false);
    expect(data.disabledRuleKeys).toContain('writing');
    expect(data.skills['make-prd']?.tagIds).not.toContain(builtInTagId('writing'));
  });

  const validPluginSkill = makeSkill('plugin-skill', {
    sources: [
      {
        kind: 'plugin',
        root: '/plugins',
        path: '/plugins/valid/SKILL.md',
        healthy: true,
        warnings: ['source warning'],
        version: '1.2.3',
        modifiedAt: NOW,
        metadata: {
          label: 'valid',
          priority: 3,
          enabled: true,
          empty: null,
        },
        plugin: {
          name: 'valid-plugin',
          version: '2.0.0',
          marketplace: 'openai-api-curated',
        },
      },
    ],
    warnings: ['skill warning'],
  });

  it.each([
    ['non-array', null],
    ['duplicate IDs', [makeSkill('same'), makeSkill('same')]],
    ['empty ID', [makeSkill('  ')]],
    ['invalid metadata', [{ ...makeSkill('bad'), title: 42 }]],
    [
      'unknown source kind',
      [
        makeSkill('bad-kind', {
          sources: [
            {
              ...validPluginSkill.sources[0]!,
              kind: 'unknown' as SkillRecord['sources'][number]['kind'],
            },
          ],
        }),
      ],
    ],
    [
      'non-string skill warnings',
      [
        makeSkill('bad-skill-warnings', {
          warnings: [42 as unknown as string],
        }),
      ],
    ],
    [
      'non-string skill tagIds',
      [makeSkill('bad-tag-ids', { tagIds: [42 as unknown as string] })],
    ],
    [
      'non-string source warnings',
      [
        makeSkill('bad-source-warnings', {
          sources: [
            {
              ...validPluginSkill.sources[0]!,
              warnings: [42 as unknown as string],
            },
          ],
        }),
      ],
    ],
    [
      'numeric source version',
      [
        makeSkill('bad-version', {
          sources: [
            {
              ...validPluginSkill.sources[0]!,
              version: 42 as unknown as string,
            },
          ],
        }),
      ],
    ],
    [
      'numeric modifiedAt',
      [
        makeSkill('bad-modified-at', {
          sources: [
            {
              ...validPluginSkill.sources[0]!,
              modifiedAt: 42 as unknown as string,
            },
          ],
        }),
      ],
    ],
    [
      'invalid metadata value',
      [
        makeSkill('bad-metadata', {
          sources: [
            {
              ...validPluginSkill.sources[0]!,
              metadata: { invalid: Number.POSITIVE_INFINITY },
            },
          ],
        }),
      ],
    ],
    [
      'plugin missing version',
      [
        makeSkill('missing-plugin-version', {
          sources: [
            {
              ...validPluginSkill.sources[0]!,
              plugin: {
                name: 'plugin',
                marketplace: null,
              } as unknown as NonNullable<SkillSource['plugin']>,
            },
          ],
        }),
      ],
    ],
    [
      'plugin missing marketplace',
      [
        makeSkill('missing-plugin-marketplace', {
          sources: [
            {
              ...validPluginSkill.sources[0]!,
              plugin: {
                name: 'plugin',
                version: null,
              } as unknown as NonNullable<SkillSource['plugin']>,
            },
          ],
        }),
      ],
    ],
  ])('rejects invalid seen Skill metadata: %s', async (_label, seen) => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath);
    await store.load();
    const contents = await readFile(dataPath, 'utf8');
    await expect(
      store.reconcileSeenSkills(seen as readonly SkillRecord[]),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await readFile(dataPath, 'utf8')).toBe(contents);
  });

  it('accepts a complete valid plugin SkillRecord', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath);
    await store.load();

    const data = await store.reconcileSeenSkills([validPluginSkill]);

    expect(data.skills['plugin-skill']).toMatchObject({
      skillId: 'plugin-skill',
      tagsInitialized: true,
    });
  });

  it('accepts a SkillRecord from the workbuddy source', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath);
    await store.load();

    const data = await store.reconcileSeenSkills([
      makeSkill('workbuddy-skill', {
        sources: [
          {
            kind: 'workbuddy',
            root: '/home/.workbuddy/skills',
            path: '/home/.workbuddy/skills/workbuddy-skill/SKILL.md',
            healthy: true,
            warnings: [],
          },
        ],
      }),
    ]);

    expect(data.skills['workbuddy-skill']).toBeDefined();
  });

  it('accepts a SkillRecord from the claude source', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath);
    await store.load();

    const data = await store.reconcileSeenSkills([
      makeSkill('claude-skill', {
        sources: [
          {
            kind: 'claude',
            root: '/home/.claude/skills',
            path: '/home/.claude/skills/claude-skill/SKILL.md',
            healthy: true,
            warnings: [],
          },
        ],
      }),
    ]);

    expect(data.skills['claude-skill']).toBeDefined();
  });
});

describe('UserStore persistence and lifecycle regressions', () => {
  it('advances an old v2 root timestamp before ensuring missing built-in tags', async () => {
    const dataPath = await temporaryStorePath();
    const oldData = makeV2({ updatedAt: OLD });
    await writeFile(dataPath, JSON.stringify(oldData));
    const store = new UserStore(dataPath, { now: () => new Date(NOW) });
    await store.load();

    const reconciled = await store.reconcileSeenSkills([makeSkill('unknown')]);

    expect(reconciled.tags).toHaveLength(29);
    expect(reconciled.updatedAt).toBe(NOW);
    expect(
      reconciled.tags.every(
        ({ updatedAt }) => Date.parse(updatedAt) <= Date.parse(reconciled.updatedAt),
      ),
    ).toBe(true);
    const persisted = JSON.parse(await readFile(dataPath, 'utf8')) as UserData;
    expect(persisted.updatedAt).toBe(NOW);
    expect(
      persisted.tags.every(
        ({ updatedAt }) => Date.parse(updatedAt) <= Date.parse(persisted.updatedAt),
      ),
    ).toBe(true);
  });

  it('retains missing skills for 30 days, prunes after it, and restores state on reinstall', async () => {
    const dataPath = await temporaryStorePath();
    let now = new Date('2026-08-01T00:00:00.000Z');
    const store = new UserStore(dataPath, { now: () => now });
    await store.load();
    await store.reconcileSeenSkills([makeSkill('pm-make')]);
    await store.updateSkill('pm-make', { favorite: true, note: 'retain' });

    now = new Date('2026-08-02T00:00:00.000Z');
    const missing = await store.reconcileSeenSkills([]);
    expect(missing.skills['pm-make']).toMatchObject({
      favorite: true,
      missingSince: '2026-08-02T00:00:00.000Z',
    });
    now = new Date('2026-08-20T00:00:00.000Z');
    const restored = await store.reconcileSeenSkills([makeSkill('pm-make')]);
    expect(restored.skills['pm-make']).toMatchObject({
      favorite: true,
      note: 'retain',
      missingSince: null,
      firstSeenAt: '2026-08-01T00:00:00.000Z',
      lastSeenAt: '2026-08-20T00:00:00.000Z',
    });
    now = new Date('2026-08-21T00:00:00.000Z');
    await store.reconcileSeenSkills([]);
    now = new Date('2026-09-20T00:00:00.000Z');
    expect((await store.reconcileSeenSkills([])).skills['pm-make']).toBeDefined();
    now = new Date('2026-09-20T00:00:00.001Z');
    expect((await store.reconcileSeenSkills([])).skills['pm-make']).toBeUndefined();
  });

  it('keeps timestamps monotonic when the clock rolls backward', async () => {
    const dataPath = await temporaryStorePath();
    let now = new Date(NOW);
    const store = new UserStore(dataPath, {
      now: () => now,
      generateId: () => 'custom',
    });
    await store.load();
    now = new Date(OLD);

    const tag = await store.createTag('Custom');
    const data = await store.reconcileSeenSkills([makeSkill('skill')]);
    expect(tag.createdAt).toBe(NOW);
    expect(data.skills.skill).toMatchObject({
      firstSeenAt: NOW,
      lastSeenAt: NOW,
      updatedAt: NOW,
    });
    expect(data.updatedAt).toBe(NOW);
  });

  it.each(['beforeRename', 'syncDirectory'] as const)(
    'rolls back a failed %s mutation without publishing draft state',
    async (failurePoint) => {
      const dataPath = await temporaryStorePath();
      await new UserStore(dataPath).load();
      let fail = false;
      let syncCalls = 0;
      const store = new UserStore(dataPath, {
        beforeRename: () => {
          if (failurePoint === 'beforeRename' && fail) throw new Error('rename');
        },
        syncDirectory: async () => {
          syncCalls += 1;
          if (failurePoint === 'syncDirectory' && fail && syncCalls === 1) {
            throw new Error('sync');
          }
        },
      });
      await store.load();
      const priorContents = await readFile(dataPath, 'utf8');
      fail = true;

      await expect(store.updateSkill('skill', { favorite: true })).rejects.toMatchObject({
        code: 'PERSISTENCE_ERROR',
      });
      expect(await readFile(dataPath, 'utf8')).toBe(priorContents);
      expect(await readdir(join(dataPath, '..'))).toEqual(['user-data.json']);
      fail = false;
      await store.updateSkill('skill', { note: 'accepted' });
      expect((await store.load()).skills.skill).toMatchObject({
        favorite: false,
        note: 'accepted',
      });
    },
  );

  it('serializes concurrent same-path mutations without losing updates', async () => {
    const dataPath = await temporaryStorePath();
    const first = new UserStore(dataPath);
    const second = new UserStore(dataPath);
    await Promise.all([first.load(), second.load()]);

    await Promise.all([
      first.updateSkill('shared', { favorite: true }),
      second.updateSkill('shared', { note: 'both retained' }),
    ]);
    expect((await new UserStore(dataPath).load()).skills.shared).toMatchObject({
      favorite: true,
      note: 'both retained',
    });
  });

  it('rejects a built-in canonical ID conflict instead of writing unknown tag IDs', async () => {
    const dataPath = await temporaryStorePath();
    const data = makeV2({
      tags: [{
        id: builtInTagId('writing'),
        name: 'Reserved custom',
        ruleKey: null,
        createdAt: OLD,
        updatedAt: OLD,
      }],
    });
    await writeFile(dataPath, JSON.stringify(data));
    const store = new UserStore(dataPath);
    await store.load();

    await expect(store.reconcileSeenSkills([makeSkill('unknown')])).rejects.toMatchObject({
      code: 'INVALID_DATA',
    });
    expect(JSON.parse(await readFile(dataPath, 'utf8'))).toEqual(data);
  });

  it('rejects an enabled built-in name conflict before writing ensured tags', async () => {
    const dataPath = await temporaryStorePath();
    const data = makeV2({
      tags: [
        {
          id: 'custom-writing',
          name: '写作',
          ruleKey: null,
          createdAt: OLD,
          updatedAt: OLD,
        },
      ],
    });
    const contents = `${JSON.stringify(data, null, 2)}\n`;
    await writeFile(dataPath, contents);
    const store = new UserStore(dataPath);
    await store.load();

    await expect(
      store.reconcileSeenSkills([makeSkill('unknown')]),
    ).rejects.toMatchObject({ code: 'INVALID_DATA' });
    expect(await readFile(dataPath, 'utf8')).toBe(contents);
    expect((await store.load()).tags).toEqual(data.tags);
  });

  it('allows a custom built-in name when that rule is disabled', async () => {
    const dataPath = await temporaryStorePath();
    const data = makeV2({
      tags: [
        {
          id: 'custom-writing',
          name: '写作',
          ruleKey: null,
          createdAt: OLD,
          updatedAt: OLD,
        },
      ],
      disabledRuleKeys: ['writing'],
    });
    await writeFile(dataPath, JSON.stringify(data));
    const store = new UserStore(dataPath);
    await store.load();

    const reconciled = await store.reconcileSeenSkills([makeSkill('unknown')]);

    expect(reconciled.tags.filter(({ name }) => name === '写作')).toEqual(
      data.tags,
    );
    expect(reconciled.tags.some(({ ruleKey }) => ruleKey === 'writing')).toBe(
      false,
    );
  });

  it('uses null-prototype skill maps and owner-only file permissions', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath);
    const data = await store.load();
    expect(Object.getPrototypeOf(data.skills)).toBeNull();
    expect((await stat(dataPath)).mode & 0o777).toBe(0o600);
    expect('createCategory' in store).toBe(false);
    expect('renameCategory' in store).toBe(false);
    expect('reorderCategories' in store).toBe(false);
    expect('deleteCategory' in store).toBe(false);
  });

  it('removes a first-write target when its directory fsync fails', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath, {
      syncDirectory: async () => {
        throw new Error('injected directory fsync failure');
      },
    });

    await expect(store.load()).rejects.toMatchObject({
      code: 'PERSISTENCE_ERROR',
    });
    await expect(readFile(dataPath, 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await readdir(join(dataPath, '..'))).toEqual([]);
  });

  it('falls back to a copied backup when hard links are unavailable', async () => {
    const dataPath = await temporaryStorePath();
    await new UserStore(dataPath).load();
    let linkAttempts = 0;
    const store = new UserStore(dataPath, {
      linkFile: async () => {
        linkAttempts += 1;
        throw Object.assign(new Error('cross-device link'), { code: 'EXDEV' });
      },
    });
    await store.load();

    await store.updateSkill('skill', { favorite: true });

    expect(linkAttempts).toBe(1);
    expect(await readdir(join(dataPath, '..'))).toEqual(['user-data.json']);
    expect((await new UserStore(dataPath).load()).skills.skill?.favorite).toBe(true);
  });

  it('cleans only transaction artifacts owned by this data target', async () => {
    const dataPath = await temporaryStorePath();
    await new UserStore(dataPath).load();
    const directory = join(dataPath, '..');
    await writeFile(
      join(directory, '.user-data.json.skill-manager-stale.tmp'),
      'stale',
    );
    await writeFile(
      join(directory, '.user-data.json.skill-manager-stale.backup'),
      'stale',
    );
    await writeFile(
      join(directory, '.other.json.skill-manager-stale.tmp'),
      'unrelated',
    );
    await writeFile(join(directory, 'notes.tmp'), 'unrelated');

    await new UserStore(dataPath).load();

    expect((await readdir(directory)).sort()).toEqual([
      '.other.json.skill-manager-stale.tmp',
      'notes.tmp',
      'user-data.json',
    ]);
  });
});
