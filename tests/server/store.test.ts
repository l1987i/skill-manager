import {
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

import { StoreError, UserStore } from '../../src/server/store.js';
import type { UpdateSkillStateRequest } from '../../src/shared/types.js';

const temporaryDirectories: string[] = [];

async function temporaryStorePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'skill-manager-store-'));
  temporaryDirectories.push(directory);
  return join(directory, 'user-data.json');
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe('UserStore', () => {
  it('preserves skill organization when its category is deleted and data is reloaded', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath, {
      now: () => new Date('2026-08-07T10:00:00.000Z'),
      generateId: () => 'category-opaque-id',
    });
    await store.load();

    const category = await store.createCategory(' Product ');
    await store.updateSkill('pm-make', {
      favorite: true,
      categoryId: category.id,
      note: 'Keep this note.',
    });
    await store.deleteCategory(category.id);

    const reloaded = new UserStore(dataPath);
    const data = await reloaded.load();

    expect(data.categories).toEqual([]);
    expect(data.skills['pm-make']).toMatchObject({
      favorite: true,
      categoryId: null,
      note: 'Keep this note.',
    });
  });

  it('rejects empty and Unicode-equivalent category names case-insensitively', async () => {
    const dataPath = await temporaryStorePath();
    const ids = ['one', 'two'];
    const store = new UserStore(dataPath, {
      generateId: () => ids.shift() ?? 'unexpected',
    });
    await store.load();

    await expect(store.createCategory('   ')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(store.createCategory('Ｄｅｓｉｇｎ')).resolves.toMatchObject({
      id: 'one',
      name: 'Ｄｅｓｉｇｎ',
    });
    await expect(store.createCategory('design')).rejects.toBeInstanceOf(
      StoreError,
    );
  });

  it('rejects empty and duplicate generated category IDs', async () => {
    const dataPath = await temporaryStorePath();
    const ids = ['opaque', 'opaque', '   '];
    const store = new UserStore(dataPath, {
      generateId: () => ids.shift() ?? 'unexpected',
    });
    await store.load();
    await store.createCategory('One');

    await expect(store.createCategory('Two')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(store.createCategory('Three')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect((await new UserStore(dataPath).load()).categories).toHaveLength(1);
  });

  it('renames without changing identity and persists explicit category order', async () => {
    const dataPath = await temporaryStorePath();
    const ids = ['one', 'two'];
    let now = new Date('2026-08-07T10:00:00.000Z');
    const store = new UserStore(dataPath, {
      now: () => now,
      generateId: () => ids.shift() ?? 'unexpected',
    });
    await store.load();
    const first = await store.createCategory('One');
    const second = await store.createCategory('Two');

    now = new Date('2026-08-08T10:00:00.000Z');
    const renamed = await store.renameCategory(first.id, ' First ');
    const reordered = await store.reorderCategories([second.id, first.id]);

    expect(renamed).toEqual({
      ...first,
      name: 'First',
      updatedAt: '2026-08-08T10:00:00.000Z',
    });
    expect(reordered.map(({ id }) => id)).toEqual([second.id, first.id]);
    const reloaded = await new UserStore(dataPath).load();
    expect(reloaded.categories.map(({ id }) => id)).toEqual([
      second.id,
      first.id,
    ]);
  });

  it('requires reorder IDs to contain every existing category exactly once', async () => {
    const dataPath = await temporaryStorePath();
    const ids = ['one', 'two'];
    const store = new UserStore(dataPath, {
      generateId: () => ids.shift() ?? 'unexpected',
    });
    await store.load();
    await store.createCategory('One');
    await store.createCategory('Two');

    for (const orderedIds of [
      ['one'],
      ['one', 'one'],
      ['one', 'unknown'],
    ]) {
      await expect(store.reorderCategories(orderedIds)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    }
    await expect(store.renameCategory('unknown', 'Other')).rejects.toMatchObject(
      { code: 'NOT_FOUND' },
    );
    await expect(store.deleteCategory('unknown')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('applies partial skill updates and normalizes only note line endings', async () => {
    const dataPath = await temporaryStorePath();
    let now = new Date('2026-08-07T10:00:00.000Z');
    const store = new UserStore(dataPath, { now: () => now });
    await store.load();

    const initial = await store.updateSkill('pm-make', {
      favorite: true,
      note: '  first\r\nsecond\r  ',
    });
    now = new Date('2026-08-08T10:00:00.000Z');
    const updated = await store.updateSkill('pm-make', { categoryId: null });

    expect(initial).toMatchObject({
      favorite: true,
      categoryId: null,
      note: '  first\nsecond\n  ',
      firstSeenAt: '2026-08-07T10:00:00.000Z',
      lastSeenAt: '2026-08-07T10:00:00.000Z',
    });
    expect(updated).toMatchObject({
      favorite: true,
      categoryId: null,
      note: '  first\nsecond\n  ',
      updatedAt: '2026-08-08T10:00:00.000Z',
    });
  });

  it('persists prototype-named skill and category IDs as own keys', async () => {
    const dataPath = await temporaryStorePath();
    const now = new Date('2026-08-07T10:00:00.000Z');
    const store = new UserStore(dataPath, {
      now: () => now,
      generateId: () => '__proto__',
    });
    await store.load();
    const category = await store.createCategory('Prototype-safe');

    for (const skillId of ['__proto__', 'constructor', 'toString']) {
      const state = await store.updateSkill(skillId, {
        favorite: true,
        categoryId: category.id,
        note: `note:${skillId}`,
      });
      expect(state).toEqual({
        skillId,
        favorite: true,
        categoryId: '__proto__',
        note: `note:${skillId}`,
        updatedAt: '2026-08-07T10:00:00.000Z',
        firstSeenAt: '2026-08-07T10:00:00.000Z',
        lastSeenAt: '2026-08-07T10:00:00.000Z',
        missingSince: null,
      });
    }

    const persisted = JSON.parse(await readFile(dataPath, 'utf8')) as {
      skills: Record<string, unknown>;
    };
    for (const skillId of ['__proto__', 'constructor', 'toString']) {
      expect(Object.hasOwn(persisted.skills, skillId)).toBe(true);
    }

    const reloaded = await new UserStore(dataPath).load();
    for (const skillId of ['__proto__', 'constructor', 'toString']) {
      expect(Object.hasOwn(reloaded.skills, skillId)).toBe(true);
      expect(reloaded.skills[skillId]).toMatchObject({
        skillId,
        favorite: true,
        categoryId: '__proto__',
        note: `note:${skillId}`,
      });
    }
  });

  it('validates skill IDs, patch values, note length, and category references', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath);
    await store.load();

    await expect(store.updateSkill('  ', {})).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(
      store.updateSkill(
        'pm-make',
        null as unknown as UpdateSkillStateRequest,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      store.updateSkill('pm-make', {
        favorite: 'yes',
      } as unknown as UpdateSkillStateRequest),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      store.updateSkill('pm-make', { note: 'x'.repeat(10_001) }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      store.updateSkill('pm-make', { categoryId: 'unknown' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      store.updateSkill('pm-make', { note: 'x'.repeat(10_000) }),
    ).resolves.toMatchObject({ note: 'x'.repeat(10_000) });
  });

  it('initializes and persists versioned empty data when the file is missing', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath, {
      now: () => new Date('2026-08-07T10:00:00.000Z'),
    });

    await expect(store.load()).resolves.toEqual({
      version: 1,
      categories: [],
      skills: {},
      updatedAt: '2026-08-07T10:00:00.000Z',
    });
    expect(JSON.parse(await readFile(dataPath, 'utf8'))).toEqual({
      version: 1,
      categories: [],
      skills: {},
      updatedAt: '2026-08-07T10:00:00.000Z',
    });
  });

  it('wraps non-missing load and mutation I/O failures as StoreError', async () => {
    const dataPath = await temporaryStorePath();
    const directoryPath = join(dataPath, '..');
    await expect(new UserStore(directoryPath).load()).rejects.toMatchObject({
      code: 'PERSISTENCE_ERROR',
    });

    const store = new UserStore(dataPath);
    await store.load();
    await rm(dataPath);
    await expect(
      store.updateSkill('skill', { favorite: true }),
    ).rejects.toMatchObject({ code: 'PERSISTENCE_ERROR' });
  });

  it('rejects a non-array category order with a typed validation error', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath);
    await store.load();

    await expect(
      store.reorderCategories(null as unknown as string[]),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it.each([
    ['corrupt JSON', '{bad json', 'INVALID_DATA'],
    [
      'unsupported version',
      JSON.stringify({ version: 2, categories: [], skills: {}, updatedAt: 'x' }),
      'UNSUPPORTED_VERSION',
    ],
    [
      'invalid persisted shape',
      JSON.stringify({
        version: 1,
        categories: 'not-an-array',
        skills: {},
        updatedAt: '2026-08-07T10:00:00.000Z',
      }),
      'INVALID_DATA',
    ],
  ])('rejects %s without overwriting it', async (_label, contents, code) => {
    const dataPath = await temporaryStorePath();
    await writeFile(dataPath, contents);

    await expect(new UserStore(dataPath).load()).rejects.toMatchObject({ code });
    expect(await readFile(dataPath, 'utf8')).toBe(contents);
  });

  it.each([
    [
      'leading or trailing whitespace',
      [
        {
          id: 'spaced',
          name: ' Product ',
          createdAt: '2026-08-07T10:00:00.000Z',
          updatedAt: '2026-08-07T10:00:00.000Z',
        },
      ],
    ],
    [
      'Unicode case-fold duplicates',
      [
        {
          id: 'one',
          name: 'Straße',
          createdAt: '2026-08-07T10:00:00.000Z',
          updatedAt: '2026-08-07T10:00:00.000Z',
        },
        {
          id: 'two',
          name: 'STRASSE',
          createdAt: '2026-08-07T10:00:00.000Z',
          updatedAt: '2026-08-07T10:00:00.000Z',
        },
      ],
    ],
  ])('rejects persisted category names with %s', async (_label, categories) => {
    const dataPath = await temporaryStorePath();
    const contents = JSON.stringify({
      version: 1,
      categories,
      skills: {},
      updatedAt: '2026-08-07T10:00:00.000Z',
    });
    await writeFile(dataPath, contents);

    await expect(new UserStore(dataPath).load()).rejects.toMatchObject({
      code: 'INVALID_DATA',
    });
    expect(await readFile(dataPath, 'utf8')).toBe(contents);
  });

  it.each([
    [
      'category createdAt after updatedAt',
      {
        version: 1,
        categories: [
          {
            id: 'product',
            name: 'Product',
            createdAt: '2026-08-08T10:00:00.000Z',
            updatedAt: '2026-08-07T10:00:00.000Z',
          },
        ],
        skills: {},
        updatedAt: '2026-08-09T10:00:00.000Z',
      },
    ],
    [
      'skill firstSeenAt after lastSeenAt',
      {
        version: 1,
        categories: [],
        skills: {
          skill: {
            skillId: 'skill',
            favorite: false,
            categoryId: null,
            note: '',
            updatedAt: '2026-08-09T10:00:00.000Z',
            firstSeenAt: '2026-08-08T10:00:00.000Z',
            lastSeenAt: '2026-08-07T10:00:00.000Z',
            missingSince: null,
          },
        },
        updatedAt: '2026-08-09T10:00:00.000Z',
      },
    ],
    [
      'skill lastSeenAt after missingSince',
      {
        version: 1,
        categories: [],
        skills: {
          skill: {
            skillId: 'skill',
            favorite: false,
            categoryId: null,
            note: '',
            updatedAt: '2026-08-09T10:00:00.000Z',
            firstSeenAt: '2026-08-06T10:00:00.000Z',
            lastSeenAt: '2026-08-08T10:00:00.000Z',
            missingSince: '2026-08-07T10:00:00.000Z',
          },
        },
        updatedAt: '2026-08-09T10:00:00.000Z',
      },
    ],
    [
      'nested updatedAt after root updatedAt',
      {
        version: 1,
        categories: [],
        skills: {
          skill: {
            skillId: 'skill',
            favorite: false,
            categoryId: null,
            note: '',
            updatedAt: '2026-08-10T10:00:00.000Z',
            firstSeenAt: '2026-08-06T10:00:00.000Z',
            lastSeenAt: '2026-08-07T10:00:00.000Z',
            missingSince: null,
          },
        },
        updatedAt: '2026-08-09T10:00:00.000Z',
      },
    ],
    [
      'skill lastSeenAt after root updatedAt',
      {
        version: 1,
        categories: [],
        skills: {
          skill: {
            skillId: 'skill',
            favorite: false,
            categoryId: null,
            note: '',
            updatedAt: '2026-08-09T10:00:00.000Z',
            firstSeenAt: '2026-08-07T10:00:00.000Z',
            lastSeenAt: '2026-08-10T10:00:00.000Z',
            missingSince: null,
          },
        },
        updatedAt: '2026-08-09T10:00:00.000Z',
      },
    ],
    [
      'skill missingSince after root updatedAt',
      {
        version: 1,
        categories: [],
        skills: {
          skill: {
            skillId: 'skill',
            favorite: false,
            categoryId: null,
            note: '',
            updatedAt: '2026-08-09T10:00:00.000Z',
            firstSeenAt: '2026-08-07T10:00:00.000Z',
            lastSeenAt: '2026-08-08T10:00:00.000Z',
            missingSince: '2026-08-10T10:00:00.000Z',
          },
        },
        updatedAt: '2026-08-09T10:00:00.000Z',
      },
    ],
    [
      'skill updatedAt before firstSeenAt and lastSeenAt',
      {
        version: 1,
        categories: [],
        skills: {
          skill: {
            skillId: 'skill',
            favorite: false,
            categoryId: null,
            note: '',
            updatedAt: '2026-08-07T10:00:00.000Z',
            firstSeenAt: '2026-08-08T10:00:00.000Z',
            lastSeenAt: '2026-08-08T10:00:00.000Z',
            missingSince: null,
          },
        },
        updatedAt: '2026-08-09T10:00:00.000Z',
      },
    ],
    [
      'reviewer probe with updatedAt before missingSince',
      {
        version: 1,
        categories: [],
        skills: {
          skill: {
            skillId: 'skill',
            favorite: true,
            categoryId: null,
            note: 'must not be reconciled into an unloadable file',
            updatedAt: '2026-08-08T10:00:00.000Z',
            firstSeenAt: '2026-08-07T10:00:00.000Z',
            lastSeenAt: '2026-08-08T10:00:00.000Z',
            missingSince: '2026-08-09T10:00:00.000Z',
          },
        },
        updatedAt: '2026-08-10T10:00:00.000Z',
      },
    ],
  ])('rejects persisted timestamp inversion: %s', async (_label, data) => {
    const dataPath = await temporaryStorePath();
    const contents = JSON.stringify(data);
    await writeFile(dataPath, contents);

    await expect(new UserStore(dataPath).load()).rejects.toMatchObject({
      code: 'INVALID_DATA',
    });
    expect(await readFile(dataPath, 'utf8')).toBe(contents);
  });

  it('keeps mutation and lifecycle timestamps monotonic when the clock rolls back', async () => {
    const dataPath = await temporaryStorePath();
    let now = new Date('2026-08-10T10:00:00.000Z');
    const store = new UserStore(dataPath, {
      now: () => now,
      generateId: () => 'product',
    });
    await store.load();

    now = new Date('2026-08-01T10:00:00.000Z');
    const category = await store.createCategory('Product');
    await store.reconcileSeenSkills(['skill']);
    now = new Date('2026-08-02T10:00:00.000Z');
    const updated = await store.updateSkill('skill', { note: 'monotonic' });
    now = new Date('2026-08-03T10:00:00.000Z');
    const missing = await store.reconcileSeenSkills([]);

    expect(category.createdAt).toBe('2026-08-10T10:00:00.000Z');
    expect(category.updatedAt).toBe(category.createdAt);
    expect(updated).toMatchObject({
      firstSeenAt: '2026-08-10T10:00:00.000Z',
      lastSeenAt: '2026-08-10T10:00:00.000Z',
      updatedAt: '2026-08-10T10:00:00.000Z',
    });
    expect(missing.skills.skill).toMatchObject({
      lastSeenAt: '2026-08-10T10:00:00.000Z',
      missingSince: '2026-08-10T10:00:00.000Z',
      updatedAt: '2026-08-10T10:00:00.000Z',
    });
    expect(missing.updatedAt).toBe('2026-08-10T10:00:00.000Z');
    const reloaded = await new UserStore(dataPath, { now: () => now }).load();
    expect(reloaded.skills.skill).toEqual(missing.skills.skill);
  });

  it.each([
    [
      'root.extra',
      {
        version: 1,
        categories: [],
        skills: {},
        updatedAt: '2026-08-07T10:00:00.000Z',
        extra: true,
      },
    ],
    [
      'categories[0].extra',
      {
        version: 1,
        categories: [
          {
            id: 'product',
            name: 'Product',
            createdAt: '2026-08-07T10:00:00.000Z',
            updatedAt: '2026-08-07T10:00:00.000Z',
            extra: true,
          },
        ],
        skills: {},
        updatedAt: '2026-08-07T10:00:00.000Z',
      },
    ],
    [
      'skills.skill.extra',
      {
        version: 1,
        categories: [],
        skills: {
          skill: {
            skillId: 'skill',
            favorite: false,
            categoryId: null,
            note: '',
            updatedAt: '2026-08-07T10:00:00.000Z',
            firstSeenAt: '2026-08-07T10:00:00.000Z',
            lastSeenAt: '2026-08-07T10:00:00.000Z',
            missingSince: null,
            extra: true,
          },
        },
        updatedAt: '2026-08-07T10:00:00.000Z',
      },
    ],
  ])('rejects unknown version-1 field %s', async (fieldPath, data) => {
    const dataPath = await temporaryStorePath();
    const contents = JSON.stringify(data);
    await writeFile(dataPath, contents);

    await expect(new UserStore(dataPath).load()).rejects.toMatchObject({
      code: 'INVALID_DATA',
      message: expect.stringContaining(fieldPath),
    });
    expect(await readFile(dataPath, 'utf8')).toBe(contents);
  });

  it('tracks successful scans and restores organized state on reinstall', async () => {
    const dataPath = await temporaryStorePath();
    let now = new Date('2026-08-01T00:00:00.000Z');
    const store = new UserStore(dataPath, {
      now: () => now,
      generateId: () => 'product',
    });
    await store.load();
    const category = await store.createCategory('Product');
    await store.reconcileSeenSkills(['pm-make']);
    await store.updateSkill('pm-make', {
      favorite: true,
      categoryId: category.id,
      note: 'important',
    });

    now = new Date('2026-08-02T00:00:00.000Z');
    const missing = await store.reconcileSeenSkills([]);
    now = new Date('2026-08-10T00:00:00.000Z');
    const stillMissing = await store.reconcileSeenSkills([]);
    now = new Date('2026-08-20T00:00:00.000Z');
    const restored = await store.reconcileSeenSkills(['pm-make']);

    expect(missing.skills['pm-make']).toMatchObject({
      firstSeenAt: '2026-08-01T00:00:00.000Z',
      lastSeenAt: '2026-08-01T00:00:00.000Z',
      missingSince: '2026-08-02T00:00:00.000Z',
    });
    expect(stillMissing.skills['pm-make']?.missingSince).toBe(
      '2026-08-02T00:00:00.000Z',
    );
    expect(restored.skills['pm-make']).toMatchObject({
      favorite: true,
      categoryId: 'product',
      note: 'important',
      firstSeenAt: '2026-08-01T00:00:00.000Z',
      lastSeenAt: '2026-08-20T00:00:00.000Z',
      missingSince: null,
    });
  });

  it('retains missing records at 30 days, prunes after it, and never prunes on load', async () => {
    const dataPath = await temporaryStorePath();
    let now = new Date('2026-08-01T00:00:00.000Z');
    const store = new UserStore(dataPath, { now: () => now });
    await store.load();
    await store.reconcileSeenSkills(['pm-make']);
    await store.updateSkill('pm-make', { favorite: true, note: 'retain me' });
    now = new Date('2026-08-02T00:00:00.000Z');
    await store.reconcileSeenSkills([]);

    now = new Date('2026-09-01T00:00:00.000Z');
    const loadedAtBoundary = await new UserStore(dataPath, { now: () => now }).load();
    expect(loadedAtBoundary.skills['pm-make']).toBeDefined();
    const atBoundary = await store.reconcileSeenSkills([]);
    expect(atBoundary.skills['pm-make']).toBeDefined();

    now = new Date('2026-09-01T00:00:00.001Z');
    const expired = await store.reconcileSeenSkills([]);
    expect(expired.skills['pm-make']).toBeUndefined();
  });

  it('keeps the prior file intact and removes its temp file when rename fails', async () => {
    const dataPath = await temporaryStorePath();
    const ids = ['existing', 'rejected', 'accepted'];
    let failRename = false;
    const store = new UserStore(dataPath, {
      generateId: () => ids.shift() ?? 'unexpected',
      beforeRename: () => {
        if (failRename) throw new Error('injected rename failure');
      },
    });
    await store.load();
    await store.createCategory('Existing');
    const priorContents = await readFile(dataPath, 'utf8');

    failRename = true;
    await expect(store.createCategory('Rejected')).rejects.toMatchObject({
      code: 'PERSISTENCE_ERROR',
    });
    expect(await readFile(dataPath, 'utf8')).toBe(priorContents);
    expect(await readdir(join(dataPath, '..'))).toEqual(['user-data.json']);

    failRename = false;
    await store.createCategory('Accepted');
    const reloaded = await new UserStore(dataPath).load();
    expect(reloaded.categories.map(({ name }) => name)).toEqual([
      'Existing',
      'Accepted',
    ]);
  });

  it('rolls back the prior file when directory fsync fails after rename', async () => {
    const dataPath = await temporaryStorePath();
    const initial = new UserStore(dataPath, { generateId: () => 'existing' });
    await initial.load();
    await initial.createCategory('Existing');
    const priorContents = await readFile(dataPath, 'utf8');

    let syncCalls = 0;
    const ids = ['rejected', 'accepted'];
    const store = new UserStore(dataPath, {
      generateId: () => ids.shift() ?? 'unexpected',
      syncDirectory: async () => {
        syncCalls += 1;
        if (syncCalls === 1) throw new Error('injected directory fsync failure');
      },
    });
    await store.load();

    await expect(store.createCategory('Rejected')).rejects.toMatchObject({
      code: 'PERSISTENCE_ERROR',
    });
    expect(await readFile(dataPath, 'utf8')).toBe(priorContents);
    expect(await readdir(join(dataPath, '..'))).toEqual(['user-data.json']);

    await store.createCategory('Accepted');
    const reloaded = await new UserStore(dataPath).load();
    expect(reloaded.categories.map(({ name }) => name)).toEqual([
      'Existing',
      'Accepted',
    ]);
  });

  it('removes a first-write target when its directory fsync fails', async () => {
    const dataPath = await temporaryStorePath();
    let syncCalls = 0;
    const store = new UserStore(dataPath, {
      syncDirectory: async () => {
        syncCalls += 1;
        if (syncCalls === 1) throw new Error('injected directory fsync failure');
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
    const initial = new UserStore(dataPath);
    await initial.load();
    await initial.updateSkill('skill', { favorite: true });

    let linkAttempts = 0;
    const store = new UserStore(dataPath, {
      linkFile: async () => {
        linkAttempts += 1;
        throw Object.assign(new Error('cross-device link'), { code: 'EXDEV' });
      },
    });
    await store.load();
    await store.updateSkill('skill', { note: 'portable backup' });

    expect(linkAttempts).toBe(1);
    expect((await readdir(join(dataPath, '..'))).sort()).toEqual([
      'user-data.json',
    ]);
    await expect(new UserStore(dataPath).load()).resolves.toMatchObject({
      skills: {
        skill: {
          favorite: true,
          note: 'portable backup',
        },
      },
    });
  });

  it('cleans only this target manager stale artifacts after a valid load', async () => {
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

  it('serializes concurrent mutations so persistence cannot lose an update', async () => {
    const dataPath = await temporaryStorePath();
    let persistenceEntries = 0;
    let releaseFirst: (() => void) | undefined;
    let signalFirstEntry: (() => void) | undefined;
    const firstCanRename = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const firstEnteredPersistence = new Promise<void>((resolve) => {
      signalFirstEntry = resolve;
    });
    const store = new UserStore(dataPath, {
      beforeRename: async () => {
        persistenceEntries += 1;
        if (persistenceEntries === 2) {
          signalFirstEntry?.();
          await firstCanRename;
        }
      },
    });
    await store.load();

    const favoriteUpdate = store.updateSkill('pm-make', { favorite: true });
    await firstEnteredPersistence;
    expect(persistenceEntries).toBe(2);
    const noteUpdate = store.updateSkill('pm-make', { note: 'serialized' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(persistenceEntries).toBe(2);

    releaseFirst?.();
    await Promise.all([favoriteUpdate, noteUpdate]);
    const reloaded = await new UserStore(dataPath).load();
    expect(reloaded.skills['pm-make']).toMatchObject({
      favorite: true,
      note: 'serialized',
    });
  });

  it('coordinates same-path store instances without losing non-conflicting updates', async () => {
    const dataPath = await temporaryStorePath();
    const first = new UserStore(dataPath);
    const second = new UserStore(dataPath);
    await Promise.all([first.load(), second.load()]);

    await first.updateSkill('skill-one', { favorite: true });
    await second.updateSkill('skill-two', { note: 'second instance' });
    await Promise.all([
      first.updateSkill('shared', { favorite: true }),
      second.updateSkill('shared', { note: 'both retained' }),
    ]);

    const reloaded = await new UserStore(dataPath).load();
    expect(reloaded.skills['skill-one']).toMatchObject({ favorite: true });
    expect(reloaded.skills['skill-two']).toMatchObject({
      note: 'second instance',
    });
    expect(reloaded.skills.shared).toMatchObject({
      favorite: true,
      note: 'both retained',
    });
  });

  it('persists the manager-owned data file with owner-only permissions', async () => {
    const dataPath = await temporaryStorePath();
    const store = new UserStore(dataPath);
    await store.load();
    await store.updateSkill('pm-make', { favorite: true });

    expect((await stat(dataPath)).mode & 0o777).toBe(0o600);
  });
});
