import { mkdtemp } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import type express from 'express';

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

export const rawGet = async (
  app: express.Express,
  requestPath: string,
): Promise<{
  status: number;
  type: string;
  headers: Record<string, string | string[] | undefined>;
  text: string;
  body: { error?: { code?: string; message?: string } };
}> => {
  const server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  try {
    const address = server.address() as AddressInfo;
    return await new Promise((resolve, reject) => {
      const outgoing = httpRequest(
        {
          host: '127.0.0.1',
          port: address.port,
          method: 'GET',
          path: requestPath,
          headers: { Host: 'localhost:43127' },
        },
        (incoming) => {
          const chunks: Buffer[] = [];
          incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
          incoming.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let body: { error?: { code?: string; message?: string } } = {};
            try {
              body = JSON.parse(text) as typeof body;
            } catch {
              // Raw probes use body only for JSON security responses.
            }
            resolve({
              status: incoming.statusCode ?? 0,
              type: String(incoming.headers['content-type'] ?? '').split(';')[0]!,
              headers: incoming.headers,
              text,
              body,
            });
          });
        },
      );
      outgoing.once('error', reject);
      outgoing.end();
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error === undefined ? resolve() : reject(error)));
    });
  }
};
