import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ScanSnapshot, SkillRecord } from '../../src/shared/types.js';
import { UserStore } from '../../src/server/store.js';

export const TEST_TOKEN = 'test-token-1234567890';

export const makeSkill = (
  overrides: Partial<SkillRecord> = {},
): SkillRecord => ({
  id: 'skill-one',
  canonicalName: 'skill-one',
  title: 'Skill One',
  description: 'A test skill.',
  prompt: { text: 'Use Skill One.', generated: false },
  sources: [
    {
      kind: 'custom',
      root: '/safe/test-root',
      path: '/safe/test-root/skill-one/SKILL.md',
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

export const makeSnapshot = (
  overrides: Partial<ScanSnapshot> = {},
): ScanSnapshot => ({
  scannedAt: '2026-08-07T00:00:00.000Z',
  roots: [
    {
      kind: 'custom',
      root: '/safe/test-root',
      healthy: true,
      warnings: [],
      skillIds: ['skill-one'],
      scannedAt: '2026-08-07T00:00:00.000Z',
    },
  ],
  skills: [makeSkill()],
  warnings: [],
  ...overrides,
});

export const createTestStore = async (): Promise<UserStore> => {
  return (await createTestStoreHarness()).store;
};

export const createTestStoreHarness = async (): Promise<{
  store: UserStore;
  dataPath: string;
}> => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-api-test-'));
  const dataPath = path.join(directory, 'user-data.json');
  const store = new UserStore(dataPath, {
    now: () => new Date('2026-08-07T00:00:00.000Z'),
  });
  await store.load();
  return { store, dataPath };
};
