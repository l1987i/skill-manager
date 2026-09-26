import request from 'supertest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import {
  createApp,
  isLoopbackAddress,
} from '../../src/server/app.js';
import { SkillInstallError } from '../../src/server/installer.js';
import { scanRoots } from '../../src/server/scanner.js';
import { UserStore } from '../../src/server/store.js';
import { validateLiveInventory } from '../../scripts/verify-live-tags.js';
import {
  createTestStore,
  createTestStoreHarness,
  makeSkill,
  makeSnapshot,
  rawGet,
  TEST_TOKEN,
} from '../helpers/server-fakes.js';

describe('skill manager API authentication', () => {
  it('rejects a mutation without the manager token', async () => {
    const store = await createTestStore();
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store,
    });

    const response = await request(app)
      .patch('/api/skills/skill-one')
      .set('Host', '127.0.0.1:43127')
      .send({ favorite: true });

    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      error: { code: 'FORBIDDEN', message: '缺少或无效的访问凭证。' },
    });
  });

  it('updates a discovered skill with the exact manager token', async () => {
    const store = await createTestStore();
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store,
    });

    const response = await request(app)
      .patch('/api/skills/skill-one')
      .set('Host', '127.0.0.1:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ favorite: true });

    expect(response.status).toBe(200);
    expect(response.body.skill).toMatchObject({
      id: 'skill-one',
      favorite: true,
    });
    expect(response.body.userState).toMatchObject({
      skillId: 'skill-one',
      favorite: true,
    });
  });

  it.each([
    `__invalid__:codex:${'a'.repeat(64)}`,
    'pm/make',
  ])('updates and persists a discovered reserved ID: %s', async (skillId) => {
    const { store, dataPath } = await createTestStoreHarness();
    const skill = makeSnapshot().skills[0]!;
    const snapshot = makeSnapshot({
      skills: [
        {
          ...skill,
          id: skillId,
          canonicalName: skillId,
        },
      ],
    });
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => snapshot,
      store,
    });

    const response = await request(app)
      .patch(`/api/skills/${encodeURIComponent(skillId)}`)
      .set('Host', '127.0.0.1:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ favorite: true });
    const persisted = JSON.parse(await readFile(dataPath, 'utf8')) as {
      skills: Record<string, { skillId: string; favorite: boolean }>;
    };

    expect(response.status).toBe(200);
    expect(response.body.skill).toMatchObject({ id: skillId, favorite: true });
    expect(response.body.userState).toMatchObject({
      skillId,
      favorite: true,
    });
    expect(persisted.skills[skillId]).toMatchObject({
      skillId,
      favorite: true,
    });
  });

  it('mutates the exact source-qualified ID returned by the real scanner', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'skill-api-scan-'));
    try {
      const directory = path.join(root, 'same');
      await mkdir(directory, { recursive: true });
      await writeFile(
        path.join(directory, 'SKILL.md'),
        '---\ndescription: Missing authored name.\n---\n',
      );
      const roots = [{ kind: 'codex' as const, path: root }];
      const scanned = await scanRoots(roots);
      const skillId = scanned.skills[0]!.id;
      const store = await createTestStore();
      const app = createApp({ token: TEST_TOKEN, roots, store });

      const response = await request(app)
        .patch(`/api/skills/${encodeURIComponent(skillId)}`)
        .set('Host', '127.0.0.1:43127')
        .set('x-skill-manager-token', TEST_TOKEN)
        .send({ note: 'scanner identity survived' });
      const inventory = await request(app)
        .get('/api/inventory')
        .set('Host', '127.0.0.1:43127');

      expect(skillId).toMatch(/^__synthetic__:unnamed:codex:[0-9a-f]{64}$/);
      expect(response.status).toBe(200);
      expect(response.body.userState).toMatchObject({
        skillId,
        note: 'scanner identity survived',
      });
      expect(inventory.body.skills).toContainEqual(
        expect.objectContaining({
          id: skillId,
          note: 'scanner identity survived',
        }),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects an equal-length incorrect token and a token supplied only in the query', async () => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });
    const wrongToken = 'x'.repeat(TEST_TOKEN.length);

    const wrong = await request(app)
      .patch('/api/skills/skill-one')
      .set('Host', '127.0.0.1:43127')
      .set('x-skill-manager-token', wrongToken)
      .send({ favorite: true });
    const queryOnly = await request(app)
      .patch(
        `/api/skills/skill-one?x-skill-manager-token=${encodeURIComponent(TEST_TOKEN)}`,
      )
      .set('Host', '127.0.0.1:43127')
      .send({ favorite: true });

    expect(wrong.status).toBe(403);
    expect(queryOnly.status).toBe(403);
    expect(wrong.body.error.code).toBe('FORBIDDEN');
    expect(queryOnly.body.error.code).toBe('FORBIDDEN');
  });

  it('never writes token values to the provided logger', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
      logger,
    });

    await request(app)
      .patch('/api/skills/skill-one')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ favorite: true });
    await request(app)
      .patch('/api/skills/skill-one')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', 'x'.repeat(TEST_TOKEN.length))
      .send({ favorite: false });
    await request(app)
      .patch(
        `/api/skills/skill-one?x-skill-manager-token=${encodeURIComponent(TEST_TOKEN)}`,
      )
      .set('Host', 'localhost:43127')
      .send({ favorite: false });

    expect(JSON.stringify(logger)).not.toContain(TEST_TOKEN);
    expect(
      JSON.stringify([
        logger.info.mock.calls,
        logger.warn.mock.calls,
        logger.error.mock.calls,
      ]),
    ).not.toContain(TEST_TOKEN);
  });
});

describe('skill installation API', () => {
  it('installs one Skill and returns the freshly rescanned inventory', async () => {
    const installed = makeSkill({
      id: 'visual-memory-translator',
      canonicalName: 'visual-memory-translator',
      title: '视觉记忆转译',
    });
    const before = makeSnapshot();
    const after = makeSnapshot({
      skills: [...before.skills, installed],
      roots: before.roots.map((root) => ({
        ...root,
        skillIds: [...root.skillIds, installed.id],
      })),
    });
    const scan = vi
      .fn()
      .mockResolvedValueOnce(before)
      .mockResolvedValueOnce(after);
    const installSkill = vi.fn(async () => ({
      canonicalName: installed.canonicalName,
    }));
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan,
      store: await createTestStore(),
      installSkill,
    });

    const response = await request(app)
      .post('/api/skills/install')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({
        url: 'https://github.com/TanShilongMario/visual-memory-translator-SKILL',
      });

    expect(response.status).toBe(201);
    expect(response.body.skill).toMatchObject({
      id: installed.id,
      title: '视觉记忆转译',
    });
    expect(response.body.inventory.skills).toHaveLength(2);
    expect(scan).toHaveBeenCalledTimes(2);
    expect(installSkill).toHaveBeenCalledWith({
      url: 'https://github.com/TanShilongMario/visual-memory-translator-SKILL',
      installedCanonicalNames: ['skill-one'],
    });
  });

  it.each([
    [
      'SKILL_ALREADY_INSTALLED' as const,
      409,
      'Skill “sample-skill” 已安装，无需重复安装。',
    ],
    [
      'INVALID_GITHUB_URL' as const,
      400,
      '请输入有效的 GitHub Skill 地址。',
    ],
    [
      'MULTIPLE_SKILLS_FOUND' as const,
      422,
      '仓库中包含多个 Skill，请输入具体 Skill 目录的 GitHub 地址。',
    ],
  ])('maps %s to a client-visible installation error', async (code, status, message) => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
      installSkill: async () => {
        throw new SkillInstallError(code, message);
      },
    });

    const response = await request(app)
      .post('/api/skills/install')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ url: 'github.com/owner/repository' });

    expect(response.status).toBe(status);
    expect(response.body).toEqual({ error: { code, message } });
  });
});

describe('skill manager API request perimeter', () => {
  it('serves aggregate usage through a read-only endpoint', async () => {
    const usage = vi.fn(async () => ({
      status: 'ready' as const,
      windowStartedAt: '2026-05-15T00:00:00.000Z',
      windowEndedAt: '2026-08-13T00:00:00.000Z',
      skills: [{ skillId: 'skill-one', count: 3, lastUsedAt: '2026-08-12T00:00:00.000Z' }],
      warnings: [],
    }));
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
      usage,
    });

    const response = await request(app)
      .get('/api/usage')
      .set('Host', 'localhost:43127');

    expect(response.status).toBe(200);
    expect(response.body.skills).toEqual([
      { skillId: 'skill-one', count: 3, lastUsedAt: '2026-08-12T00:00:00.000Z' },
    ]);
    expect(JSON.stringify(response.body)).not.toContain('/sessions/');
    expect(usage).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'skill-one' }),
    ]);
  });

  it('reports health without requiring a mutation token', async () => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });

    const response = await request(app)
      .get('/api/health')
      .set('Host', 'localhost:43127');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      service: 'codex-skill-manager',
      status: 'ok',
    });
  });

  it('recognizes only loopback remote addresses', () => {
    expect(isLoopbackAddress('127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('::1')).toBe(true);
    expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('192.168.1.20')).toBe(false);
    expect(isLoopbackAddress(undefined)).toBe(false);
  });

  it('rejects an injected non-loopback request before the route handler', async () => {
    const scan = vi.fn(async () => makeSnapshot());
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan,
      store: await createTestStore(),
      remoteAddress: () => '192.168.1.20',
    });

    const response = await request(app)
      .get('/api/inventory')
      .set('Host', 'localhost:43127');

    expect(response.status).toBe(403);
    expect(response.body.error).toEqual({
      code: 'LOCAL_ONLY',
      message: '仅允许本机访问。',
    });
    expect(scan).not.toHaveBeenCalled();
  });

  it('rejects a non-local Host header before API handling', async () => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });

    const response = await request(app)
      .get('/api/health')
      .set('Host', 'evil.example');

    expect(response.status).toBe(403);
    expect(response.body.error).toEqual({
      code: 'INVALID_HOST',
      message: '仅允许通过本机地址访问。',
    });
  });

  it('allows a missing Origin but rejects a non-local Origin', async () => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });

    const missing = await request(app)
      .get('/api/health')
      .set('Host', '127.0.0.1:43127');
    const foreign = await request(app)
      .get('/api/health')
      .set('Host', '127.0.0.1:43127')
      .set('Origin', 'https://evil.example');

    expect(missing.status).toBe(200);
    expect(foreign.status).toBe(403);
    expect(foreign.body.error.code).toBe('INVALID_ORIGIN');
  });

  it('allows only the fixed manager port for a local browser Origin', async () => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });

    const manager = await request(app)
      .get('/api/health')
      .set('Host', 'localhost:43127')
      .set('Origin', 'http://localhost:43127');
    const otherLocalApp = await request(app)
      .get('/api/health')
      .set('Host', 'localhost:43127')
      .set('Origin', 'http://localhost:9999');

    expect(manager.status).toBe(200);
    expect(otherLocalApp.status).toBe(403);
    expect(otherLocalApp.body.error.code).toBe('INVALID_ORIGIN');
  });

  it('applies no-store and browser security headers to API success and errors', async () => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });

    const success = await request(app)
      .get('/api/health')
      .set('Host', 'localhost:43127');
    const failure = await request(app)
      .post('/api/scan')
      .set('Host', 'localhost:43127')
      .send({});
    const conditional = await request(app)
      .get('/api/health')
      .set('Host', 'localhost:43127')
      .set('If-None-Match', '*');

    for (const response of [success, failure, conditional]) {
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['x-powered-by']).toBeUndefined();
      expect(response.headers['referrer-policy']).toBe('no-referrer');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['content-security-policy']).toContain(
        "script-src 'self'",
      );
      expect(response.headers['content-security-policy']).toContain(
        "connect-src 'self'",
      );
      expect(response.headers['content-security-policy']).not.toContain(
        "'unsafe-inline'",
      );
    }
    expect(success.status).toBe(200);
    expect(failure.status).toBe(403);
    expect(conditional.status).toBe(304);
  });
});

describe('skill manager scan composition', () => {
  it('serves a read-only cold inventory without changing user data or publishing the normal snapshot', async () => {
    const { store, dataPath } = await createTestStoreHarness();
    const before = await readFile(dataPath);
    const reconcile = vi.spyOn(store, 'reconcileSeenSkills');
    const scan = vi.fn(async () => makeSnapshot());
    const app = createApp({ token: TEST_TOKEN, roots: [], scan, store });

    const readOnly = await request(app)
      .get('/api/inventory/read-only')
      .set('Host', '127.0.0.1:43127');

    expect(readOnly.status).toBe(200);
    expect(readOnly.body.skills[0].id).toBe('skill-one');
    expect(readOnly.body.skills[0].tagIds.length).toBeGreaterThanOrEqual(2);
    expect(readOnly.body.skills[0].tagIds.length).toBeLessThanOrEqual(4);
    expect(() => validateLiveInventory(readOnly.body)).not.toThrow();
    expect(await readFile(dataPath)).toEqual(before);
    expect(reconcile).not.toHaveBeenCalled();

    const normal = await request(app)
      .get('/api/inventory')
      .set('Host', '127.0.0.1:43127');

    expect(normal.status).toBe(200);
    expect(normal.body.skills[0].tagIds.length).toBeGreaterThanOrEqual(2);
    expect(scan).toHaveBeenCalledTimes(2);
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(await readFile(dataPath)).not.toEqual(before);
  });

  it('previews migrated zero and one-tag Skills without changing bytes before normal reconciliation', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-api-v1-'));
    const dataPath = path.join(directory, 'user-data.json');
    const old = '2026-08-01T00:00:00.000Z';
    const legacyState = (skillId: string, categoryId: string | null) => ({
      skillId,
      favorite: false,
      categoryId,
      note: '',
      updatedAt: old,
      firstSeenAt: old,
      lastSeenAt: old,
      missingSince: null,
    });
    await writeFile(
      dataPath,
      JSON.stringify({
        version: 1,
        categories: [
          {
            id: 'legacy-product',
            name: '产品设计',
            createdAt: old,
            updatedAt: old,
          },
        ],
        skills: {
          'make-prd': legacyState('make-prd', 'legacy-product'),
          'pm-make': legacyState('pm-make', null),
        },
        updatedAt: old,
      }),
    );
    const store = new UserStore(dataPath, {
      now: () => new Date('2026-08-07T00:00:00.000Z'),
    });
    await store.load();
    const before = await readFile(dataPath);
    const skills = [
      makeSkill({ id: 'make-prd', canonicalName: 'make-prd' }),
      makeSkill({ id: 'pm-make', canonicalName: 'pm-make' }),
    ];
    const snapshot = makeSnapshot({
      skills,
      roots: [
        {
          ...makeSnapshot().roots[0]!,
          skillIds: skills.map(({ id }) => id),
        },
      ],
    });
    const scan = vi.fn(async () => snapshot);
    const reconcile = vi.spyOn(store, 'reconcileSeenSkills');
    const app = createApp({ token: TEST_TOKEN, roots: [], scan, store });

    const readOnly = await request(app)
      .get('/api/inventory/read-only')
      .set('Host', '127.0.0.1:43127');

    expect(readOnly.status).toBe(200);
    expect(() => validateLiveInventory(readOnly.body)).not.toThrow();
    expect(readOnly.body.skills).toHaveLength(2);
    expect(
      readOnly.body.skills.every(
        ({ tagIds }: { tagIds: string[] }) =>
          tagIds.length >= 2 && tagIds.length <= 4,
      ),
    ).toBe(true);
    expect(readOnly.body.skills[0].tagIds).toContain('legacy-product');
    expect(await readFile(dataPath)).toEqual(before);
    expect(reconcile).not.toHaveBeenCalled();

    const normal = await request(app)
      .get('/api/inventory')
      .set('Host', '127.0.0.1:43127');

    expect(normal.status).toBe(200);
    expect(scan).toHaveBeenCalledTimes(2);
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(normal.body.skills.map(({ tagIds }: { tagIds: string[] }) => tagIds))
      .toEqual(
        readOnly.body.skills.map(
          ({ tagIds }: { tagIds: string[] }) => tagIds,
        ),
      );
    expect(await readFile(dataPath)).not.toEqual(before);
  });

  it.each([
    [
      'scanner exception',
      async () => Promise.reject(new Error('/private/root unavailable')),
    ],
    [
      'all roots unhealthy',
      async () =>
        makeSnapshot({
          skills: [],
          roots: [
            {
              kind: 'custom',
              root: '/safe/unavailable',
              healthy: false,
              warnings: ['Root unavailable.'],
              skillIds: [],
              scannedAt: '2026-08-07T00:00:00.000Z',
            },
          ],
        }),
    ],
  ])(
    'maps read-only %s to a scan failure without changing user data',
    async (_label, scan) => {
      const { store, dataPath } = await createTestStoreHarness();
      const before = await readFile(dataPath);
      const app = createApp({ token: TEST_TOKEN, roots: [], scan, store });

      const response = await request(app)
        .get('/api/inventory/read-only')
        .set('Host', 'localhost:43127');

      expect(response.status).toBe(503);
      expect(response.body.error).toEqual({
        code: 'SCAN_FAILED',
        message: '扫描失败，请检查技能目录配置。',
      });
      expect(await readFile(dataPath)).toEqual(before);
    },
  );

  it('maps an initial scanner exception to an actionable scan failure', async () => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => Promise.reject(new Error('/private/root unavailable')),
      store: await createTestStore(),
    });

    const response = await request(app)
      .get('/api/inventory')
      .set('Host', 'localhost:43127');

    expect(response.status).toBe(503);
    expect(response.body.error).toEqual({
      code: 'SCAN_FAILED',
      message: '扫描失败，请检查技能目录配置。',
    });
    expect(JSON.stringify(response.body)).not.toContain('/private/root');
  });

  it('scans once for initial inventory and merges saved user state', async () => {
    const store = await createTestStore();
    await store.reconcileSeenSkills(makeSnapshot().skills);
    await store.updateSkill('skill-one', {
      favorite: true,
      note: 'saved note',
    });
    const scan = vi.fn(async () => makeSnapshot());
    const app = createApp({ token: TEST_TOKEN, roots: [], scan, store });

    const first = await request(app)
      .get('/api/inventory')
      .set('Host', '127.0.0.1:43127');
    const second = await request(app)
      .get('/api/inventory')
      .set('Host', '127.0.0.1:43127');

    expect(first.status).toBe(200);
    expect(first.body.skills[0]).toMatchObject({
      id: 'skill-one',
      favorite: true,
      note: 'saved note',
    });
    expect(first.body.skills[0].tagIds).toHaveLength(2);
    expect(first.body.skills[0].tagIds.length).toBeLessThanOrEqual(4);
    expect(first.body.scan.skills[0].tagIds).toEqual(
      first.body.skills[0].tagIds,
    );
    expect(first.body.tags.length).toBeGreaterThan(0);
    expect(first.body).not.toHaveProperty('categories');
    expect(first.body.skills[0]).not.toHaveProperty('categoryId');
    expect(second.status).toBe(200);
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('passes complete scanned skills to reconciliation and reloads saved tags from the cached inventory', async () => {
    const store = await createTestStore();
    const reconcile = vi.spyOn(store, 'reconcileSeenSkills');
    const snapshot = makeSnapshot();
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => snapshot,
      store,
    });

    const first = await request(app)
      .get('/api/inventory')
      .set('Host', 'localhost:43127');
    const custom = await store.createTag('Manual');
    await store.updateSkill('skill-one', { tagIds: [custom.id] });
    const cached = await request(app)
      .get('/api/inventory')
      .set('Host', 'localhost:43127');

    expect(first.status).toBe(200);
    expect(reconcile).toHaveBeenCalledWith(snapshot.skills);
    expect(first.body.skills[0].tagIds.length).toBeGreaterThanOrEqual(2);
    expect(first.body.skills[0].tagIds.length).toBeLessThanOrEqual(4);
    expect(cached.body.skills[0].tagIds).toEqual([custom.id]);
    expect(cached.body.scan.skills[0].tagIds).toEqual([custom.id]);
    expect(cached.body.tags).toContainEqual(
      expect.objectContaining({ id: custom.id }),
    );
  });

  it('deduplicates simultaneous initial scans', async () => {
    const store = await createTestStore();
    let release: ((snapshot: ReturnType<typeof makeSnapshot>) => void) | undefined;
    const scan = vi.fn(
      () =>
        new Promise<ReturnType<typeof makeSnapshot>>((resolve) => {
          release = resolve;
        }),
    );
    const app = createApp({ token: TEST_TOKEN, roots: [], scan, store });

    const first = request(app)
      .get('/api/inventory')
      .set('Host', '127.0.0.1:43127')
      .then((response) => response);
    const second = request(app)
      .get('/api/inventory')
      .set('Host', '127.0.0.1:43127')
      .then((response) => response);
    await vi.waitFor(() => expect(scan).toHaveBeenCalledTimes(1));
    release?.(makeSnapshot());

    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('deduplicates simultaneous explicit rescans', async () => {
    let release: ((snapshot: ReturnType<typeof makeSnapshot>) => void) | undefined;
    const scan = vi.fn(
      () =>
        new Promise<ReturnType<typeof makeSnapshot>>((resolve) => {
          release = resolve;
        }),
    );
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan,
      store: await createTestStore(),
    });

    const first = request(app)
      .post('/api/scan')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({})
      .then((response) => response);
    const second = request(app)
      .post('/api/scan')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({})
      .then((response) => response);
    await vi.waitFor(() => expect(scan).toHaveBeenCalledTimes(1));
    release?.(makeSnapshot());

    const [firstResponse, secondResponse] = await Promise.all([first, second]);
    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(200);
    expect(firstResponse.body.inventory).toEqual(secondResponse.body.inventory);
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('rescans on demand and returns the refreshed inventory', async () => {
    const snapshots = [
      makeSnapshot(),
      makeSnapshot({ skills: [makeSnapshot().skills[0]!, makeSnapshot().skills[0]!] }),
    ];
    snapshots[1]!.skills[1] = {
      ...snapshots[1]!.skills[1]!,
      id: 'skill-two',
      canonicalName: 'skill-two',
      title: 'Skill Two',
    };
    const scan = vi.fn(async () => snapshots.shift()!);
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan,
      store: await createTestStore(),
    });
    await request(app)
      .get('/api/inventory')
      .set('Host', '127.0.0.1:43127');

    const response = await request(app)
      .post('/api/scan')
      .set('Host', '127.0.0.1:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({});

    expect(response.status).toBe(200);
    expect(response.body.inventory.skills.map(({ id }: { id: string }) => id)).toEqual([
      'skill-one',
      'skill-two',
    ]);
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it('does not overwrite manually saved tags during a rescan', async () => {
    const store = await createTestStore();
    const scan = vi.fn(async () => makeSnapshot());
    const app = createApp({ token: TEST_TOKEN, roots: [], scan, store });
    await request(app)
      .get('/api/inventory')
      .set('Host', 'localhost:43127');
    const manual = await store.createTag('Manual');
    await store.updateSkill('skill-one', { tagIds: [manual.id] });

    const response = await request(app)
      .post('/api/scan')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({});

    expect(response.status).toBe(200);
    expect(response.body.inventory.skills[0].tagIds).toEqual([manual.id]);
    expect(response.body.inventory.scan.skills[0].tagIds).toEqual([manual.id]);
  });

  it('retains the last successful inventory when a rescan fails completely', async () => {
    const scan = vi
      .fn()
      .mockResolvedValueOnce(makeSnapshot())
      .mockRejectedValueOnce(new Error('/private/path must stay secret'));
    const store = await createTestStore();
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan,
      store,
    });
    await request(app)
      .get('/api/inventory')
      .set('Host', '127.0.0.1:43127');
    const manual = await store.createTag('Manual');
    await store.updateSkill('skill-one', { tagIds: [manual.id] });

    const failed = await request(app)
      .post('/api/scan')
      .set('Host', '127.0.0.1:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({});
    const retained = await request(app)
      .get('/api/inventory')
      .set('Host', '127.0.0.1:43127');

    expect(failed.status).toBe(503);
    expect(failed.body.error).toEqual({
      code: 'SCAN_FAILED',
      message: '扫描失败，已保留上一次成功结果。',
    });
    expect(JSON.stringify(failed.body)).not.toContain('/private/path');
    expect(failed.body.inventory.skills[0].id).toBe('skill-one');
    expect(failed.body.inventory.skills[0].tagIds).toEqual([manual.id]);
    expect(retained.status).toBe(200);
    expect(retained.body.skills[0].id).toBe('skill-one');
    expect(retained.body.skills[0].tagIds).toEqual([manual.id]);
  });

  it('accepts a partial-root warning as a successful snapshot', async () => {
    const snapshot = makeSnapshot({
      roots: [
        makeSnapshot().roots[0]!,
        {
          kind: 'agents',
          root: '/safe/missing-root',
          healthy: false,
          warnings: ['Root is unavailable.'],
          skillIds: [],
          scannedAt: '2026-08-07T00:00:00.000Z',
        },
      ],
      warnings: ['agents root unavailable'],
    });
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => snapshot,
      store: await createTestStore(),
    });

    const response = await request(app)
      .get('/api/inventory')
      .set('Host', 'localhost:43127');

    expect(response.status).toBe(200);
    expect(response.body.scan.warnings).toEqual(['agents root unavailable']);
  });
});

describe('skill and tag mutations', () => {
  it.each([
    ['POST', '/api/scan', {}],
    ['PATCH', '/api/skills/skill-one', { favorite: true }],
    ['POST', '/api/tags', { name: 'Product' }],
    ['PATCH', '/api/tags/custom%3Atag-one', { name: 'Renamed' }],
    ['PUT', '/api/tags/order', { orderedTagIds: [] }],
    ['DELETE', '/api/tags/custom%3Atag-one', { confirm: true }],
  ])('requires the manager token for %s %s', async (method, route, body) => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });

    const response = await request(app)
      [method.toLowerCase() as 'post'](route)
      .set('Host', '127.0.0.1:43127')
      .send(body);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('creates and renames a tag', async () => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });

    const created = await request(app)
      .post('/api/tags')
      .set('Host', '127.0.0.1:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ name: ' Product ' });
    const renamed = await request(app)
      .patch(`/api/tags/${encodeURIComponent(String(created.body.tag?.id))}`)
      .set('Host', '127.0.0.1:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ name: 'Design' });

    expect(created.status).toBe(201);
    expect(created.body.tag.name).toBe('Product');
    expect(renamed.status).toBe(200);
    expect(renamed.body.tag).toMatchObject({
      id: created.body.tag.id,
      name: 'Design',
    });
  });

  it('routes an encoded tag ID to the exact tag', async () => {
    const store = await createTestStore();
    const tagId = 'builtin:product-design';
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store,
    });

    const response = await request(app)
      .patch(`/api/tags/${encodeURIComponent(tagId)}`)
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ name: '产品工作' });

    expect(response.status).toBe(200);
    expect(response.body.tag).toMatchObject({ id: tagId, name: '产品工作' });
  });

  it('reorders every existing tag exactly once', async () => {
    const store = await createTestStore();
    const first = await store.createTag('First');
    const second = await store.createTag('Second');
    const original = await store.load();
    const orderedTagIds = [
      second.id,
      first.id,
      ...original.tags
        .filter(({ id }) => id !== first.id && id !== second.id)
        .map(({ id }) => id),
    ];
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store,
    });

    const valid = await request(app)
      .put('/api/tags/order')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ orderedTagIds });
    const invalid = await request(app)
      .put('/api/tags/order')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ orderedTagIds: [first.id] });

    expect(valid.status).toBe(200);
    expect(valid.body.tags.map(({ id }: { id: string }) => id)).toEqual(
      orderedTagIds,
    );
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('INVALID_INPUT');
  });

  it('deletes only the selected tag while preserving other skill state', async () => {
    const store = await createTestStore();
    await store.reconcileSeenSkills(makeSnapshot().skills);
    const tag = await store.createTag('Product');
    const otherTagId = (await store.load()).skills['skill-one']!.tagIds[0]!;
    await store.updateSkill('skill-one', {
      favorite: true,
      tagIds: [tag.id, otherTagId],
      note: 'keep me',
    });
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store,
    });

    const deleted = await request(app)
      .delete(`/api/tags/${encodeURIComponent(tag.id)}`)
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ confirm: true });
    const inventory = await request(app)
      .get('/api/inventory')
      .set('Host', 'localhost:43127');

    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({
      deletedTagId: tag.id,
      updatedSkillIds: ['skill-one'],
    });
    expect(inventory.body.skills[0]).toMatchObject({
      favorite: true,
      tagIds: [otherTagId],
      note: 'keep me',
    });
    const persisted = await store.load();
    expect(persisted.skills['skill-one']).toMatchObject({
      favorite: true,
      tagIds: [otherTagId],
      tagsInitialized: true,
      note: 'keep me',
    });
  });

  it.each([
    [{ confirm: false }],
    [{}],
    [{ confirm: true, extra: true }],
  ])('requires exact deletion confirmation for tags', async (body) => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });

    const response = await request(app)
      .delete('/api/tags/builtin%3Aproduct-design')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send(body);

    expect(response.status).toBe(400);
    expect(response.body.error).toEqual({
      code: 'CONFIRMATION_REQUIRED',
      message: '删除标签前需要明确确认。',
    });
  });

  it('saves multiple tags and returns the complete user state', async () => {
    const store = await createTestStore();
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store,
    });
    const inventory = await request(app)
      .get('/api/inventory')
      .set('Host', 'localhost:43127');
    const tagIds = inventory.body.tags
      .slice(0, 3)
      .map(({ id }: { id: string }) => id);

    const response = await request(app)
      .patch('/api/skills/skill-one')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ favorite: true, tagIds, note: 'multi-tag' });

    expect(response.status).toBe(200);
    expect(response.body.skill).toMatchObject({
      id: 'skill-one',
      favorite: true,
      tagIds,
      note: 'multi-tag',
    });
    expect(response.body.userState).toMatchObject({
      skillId: 'skill-one',
      favorite: true,
      tagIds,
      tagsInitialized: true,
      note: 'multi-tag',
    });
  });

  it.each([
    ['PATCH', '/api/skills/skill-one', {}],
    ['PATCH', '/api/skills/skill-one', { favorite: 'yes' }],
    ['PATCH', '/api/skills/skill-one', { tagIds: 'all' }],
    ['PATCH', '/api/skills/skill-one', { tagIds: ['builtin:codex', 42] }],
    [
      'PATCH',
      '/api/skills/skill-one',
      { tagIds: ['builtin:codex', 'builtin:codex'] },
    ],
    ['PATCH', '/api/skills/skill-one', { categoryId: null }],
    ['PATCH', '/api/skills/skill-one', { unexpected: true }],
    ['POST', '/api/tags', { name: 42 }],
    ['PATCH', '/api/tags/custom%3Atag-one', { name: '' }],
    ['PUT', '/api/tags/order', { orderedTagIds: 'all' }],
  ])('rejects an invalid body for %s %s', async (method, route, body) => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });

    const response = await request(app)
      [method.toLowerCase() as 'post'](route)
      .set('Host', '127.0.0.1:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send(body);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_INPUT');
  });

  it('returns stable not-found errors for unknown skills and tags', async () => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });

    const skill = await request(app)
      .patch('/api/skills/unknown')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ tagIds: ['unknown'] });
    const tag = await request(app)
      .patch('/api/tags/unknown')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ name: 'Other' });
    const skillTag = await request(app)
      .patch('/api/skills/skill-one')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ tagIds: ['unknown'] });

    expect(skill.status).toBe(404);
    expect(skill.body.error.code).toBe('SKILL_NOT_FOUND');
    expect(tag.status).toBe(404);
    expect(tag.body.error.code).toBe('TAG_NOT_FOUND');
    expect(skillTag.status).toBe(404);
    expect(skillTag.body.error.code).toBe('TAG_NOT_FOUND');
  });

  it.each([
    ['POST', '/api/categories', { name: 'Old' }],
    ['PATCH', '/api/categories/old', { name: 'Old' }],
    ['PUT', '/api/categories/order', { orderedCategoryIds: [] }],
    ['DELETE', '/api/categories/old', { confirm: true }],
  ])(
    'returns API_NOT_FOUND for the retired category API %s %s',
    async (method, route, body) => {
      const app = createApp({
        token: TEST_TOKEN,
        roots: [],
        scan: async () => makeSnapshot(),
        store: await createTestStore(),
      });

      const response = await request(app)
        [method.toLowerCase() as 'post'](route)
        .set('Host', 'localhost:43127')
        .set('x-skill-manager-token', TEST_TOKEN)
        .send(body);

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('API_NOT_FOUND');
    },
  );
});

describe('API input and failure mapping', () => {
  it('rejects request-supplied scan roots', async () => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });

    const response = await request(app)
      .post('/api/scan')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ roots: ['/private'] });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_INPUT');
  });

  it('maps malformed and oversized JSON without exposing parser details', async () => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });

    const malformed = await request(app)
      .post('/api/tags')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .set('Content-Type', 'application/json')
      .send('{"name":');
    const oversized = await request(app)
      .patch('/api/skills/skill-one')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ note: 'x'.repeat(70_000) });

    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_JSON');
    expect(oversized.status).toBe(413);
    expect(oversized.body.error.code).toBe('BODY_TOO_LARGE');
  });

  it('maps store failures without leaking stored data or stack details', async () => {
    const { store, dataPath } = await createTestStoreHarness();
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store,
    });
    await request(app)
      .get('/api/inventory')
      .set('Host', 'localhost:43127');
    await writeFile(dataPath, '{ private note /Users/example }');

    const response = await request(app)
      .patch('/api/skills/skill-one')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({ favorite: true });

    expect(response.status).toBe(500);
    expect(response.body.error).toEqual({
      code: 'STORE_ERROR',
      message: '用户数据暂时无法读取或保存。',
    });
    expect(JSON.stringify(response.body)).not.toContain('/Users/example');
  });

  it('does not mislabel a reconciliation store failure as a scan failure', async () => {
    const { store, dataPath } = await createTestStoreHarness();
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store,
    });
    await request(app)
      .get('/api/inventory')
      .set('Host', 'localhost:43127');
    await writeFile(dataPath, '{ broken user data }');

    const response = await request(app)
      .post('/api/scan')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', TEST_TOKEN)
      .send({});

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('STORE_ERROR');
  });
});

describe('static client delivery', () => {
  it.each([
    ['without a static path', undefined],
    [
      'with a missing static path',
      path.join(os.tmpdir(), 'missing-skill-client'),
    ],
  ])(
    'keeps APIs available and reports the client unavailable %s',
    async (_label, staticClientPath) => {
      const dependencies = {
        token: TEST_TOKEN,
        roots: [],
        scan: async () => makeSnapshot(),
        store: await createTestStore(),
      };
      const app = createApp(
        staticClientPath === undefined
          ? dependencies
          : { ...dependencies, staticClientPath },
      );

      const health = await request(app)
        .get('/api/health')
        .set('Host', 'localhost:43127');
      const inventory = await request(app)
        .get('/api/inventory')
        .set('Host', 'localhost:43127');
      const root = await request(app)
        .get('/')
        .set('Host', 'localhost:43127');

      expect(health.status).toBe(200);
      expect(inventory.status).toBe(200);
      expect(root.status).toBe(404);
      expect(root.body.error).toEqual({
        code: 'CLIENT_UNAVAILABLE',
        message: '客户端资源尚未构建。',
      });
    },
  );

  it('serves assets and injects a safely escaped bootstrap token into index HTML', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-client-'));
    const token = 'token</script>\u2028\u2029';
    await writeFile(
      path.join(directory, 'index.html'),
      '<!doctype html><html><head></head><body>Client</body></html>',
    );
    await writeFile(path.join(directory, 'asset.js'), 'globalThis.loaded = true;');
    const app = createApp({
      token,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
      staticClientPath: directory,
    });

    const index = await request(app)
      .get('/')
      .set('Host', 'localhost:43127');
    const asset = await request(app)
      .get('/asset.js')
      .set('Host', 'localhost:43127');

    expect(index.status).toBe(200);
    expect(index.text).toContain('type="application/json"');
    expect(index.text).toContain('token\\u003c/script>\\u2028\\u2029');
    expect(index.text).not.toContain(token);
    expect(asset.status).toBe(200);
    expect(asset.text).toContain('globalThis.loaded = true');
  });

  it('serves token-bearing index HTML with no-store security policy and no validators', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-client-'));
    await writeFile(
      path.join(directory, 'index.html'),
      '<!doctype html><html><head></head><body>Client</body></html>',
    );
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
      staticClientPath: directory,
    });

    const index = await request(app)
      .get('/')
      .set('Host', 'localhost:43127');
    const conditional = await request(app)
      .get('/')
      .set('Host', 'localhost:43127')
      .set('If-None-Match', '*');

    expect(index.status).toBe(200);
    expect(conditional.status).toBe(304);
    for (const response of [index, conditional]) {
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers.etag).toBeUndefined();
      expect(response.headers['x-powered-by']).toBeUndefined();
      expect(response.headers['referrer-policy']).toBe('no-referrer');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['content-security-policy']).toContain(
        "default-src 'self'",
      );
      expect(response.headers['content-security-policy']).not.toContain(
        "'unsafe-inline'",
      );
    }
  });

  it('returns a stable JSON 404 for an unknown API route', async () => {
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
    });

    const response = await request(app)
      .get('/api/missing')
      .set('Host', 'localhost:43127');

    expect(response.status).toBe(404);
    expect(response.type).toBe('application/json');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.error).toEqual({
      code: 'API_NOT_FOUND',
      message: '未找到请求的 API。',
    });
  });

  it('never serves a matching static file through the API namespace', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-client-'));
    await mkdir(path.join(directory, 'api'));
    await writeFile(path.join(directory, 'index.html'), '<html>Client</html>');
    await writeFile(
      path.join(directory, 'api', 'leak'),
      '<html>static secret</html>',
    );
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
      staticClientPath: directory,
    });

    const response = await request(app)
      .get('/api/leak')
      .set('Host', 'localhost:43127');

    expect(response.status).toBe(404);
    expect(response.type).toBe('application/json');
    expect(response.body.error.code).toBe('API_NOT_FOUND');
    expect(response.text).not.toContain('static secret');
  });

  it.each([
    '/%61pi/leak',
    '/a%70i/leak',
    '/api%2fleak',
    '/api%2Fleak',
    '/%61pi%2Fleak',
  ])('rejects an encoded API namespace bypass: %s', async (encodedPath) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-client-'));
    await mkdir(path.join(directory, 'api'));
    await writeFile(path.join(directory, 'index.html'), '<html>Client</html>');
    await writeFile(
      path.join(directory, 'api', 'leak'),
      '<html>static secret</html>',
    );
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
      staticClientPath: directory,
    });

    const response = await request(app)
      .get(encodedPath)
      .set('Host', 'localhost:43127');

    expect(response.status).toBe(404);
    expect(response.type).toBe('application/json');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.error).toEqual({
      code: 'API_NOT_FOUND',
      message: '未找到请求的 API。',
    });
    expect(response.text).not.toContain('static secret');
  });

  it.each([
    '/api%2',
    '/%ZZapi/leak',
    '/asset%',
    '/api%5cleak',
    '/api%00/leak',
    '/api%01/leak',
    '/api%1f/leak',
    '/api%7f/leak',
  ])(
    'rejects invalid or malformed path encoding with stable JSON: %s',
    async (invalidPath) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-client-'));
      await writeFile(path.join(directory, 'index.html'), '<html>Client</html>');
      const app = createApp({
        token: TEST_TOKEN,
        roots: [],
        scan: async () => makeSnapshot(),
        store: await createTestStore(),
        staticClientPath: directory,
      });

      const response = await request(app)
        .get(invalidPath)
        .set('Host', 'localhost:43127');

      expect(response.status).toBe(400);
      expect(response.type).toBe('application/json');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body.error).toEqual({
        code: 'INVALID_PATH',
        message: '请求路径格式无效。',
      });
    },
  );

  it.each(['//api/leak', '///api/leak', '////api/leak'])(
    'rejects multiple leading separators before static routing: %s',
    async (aliasedPath) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-client-'));
      await mkdir(path.join(directory, 'api'));
      await writeFile(path.join(directory, 'index.html'), '<html>Client</html>');
      await writeFile(
        path.join(directory, 'api', 'leak'),
        '<html>static secret</html>',
      );
      const app = createApp({
        token: TEST_TOKEN,
        roots: [],
        scan: async () => makeSnapshot(),
        store: await createTestStore(),
        staticClientPath: directory,
      });

      const response = await request(app)
        .get(aliasedPath)
        .set('Host', 'localhost:43127');

      expect(response.status).toBe(400);
      expect(response.type).toBe('application/json');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body.error).toEqual({
        code: 'INVALID_PATH',
        message: '请求路径格式无效。',
      });
      expect(response.text).not.toContain('static secret');
    },
  );

  it.each([
    '/api//skills/skill-one',
    '/api/skills//skill-one',
    '/api/skills/%2e',
    '/api/skills/%2e%2e',
    '/api/skills/skill%5Cone',
    '/api/skills/skill%00one',
  ])(
    'rejects unsafe encoding or repeated separators after the API prefix: %s',
    async (invalidPath) => {
      const app = createApp({
        token: TEST_TOKEN,
        roots: [],
        scan: async () => makeSnapshot(),
        store: await createTestStore(),
      });

      const response = await rawGet(app, invalidPath);

      expect(response.status).toBe(400);
      expect(response.type).toBe('application/json');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body.error?.code).toBe('INVALID_PATH');
    },
  );

  it.each([
    '/API/inventory',
    '/Api/inventory',
    '/aPi/leak',
    '/API/leak',
  ])('reserves API casing aliases without routing or static fallback: %s', async (aliasedPath) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-client-'));
    await mkdir(path.join(directory, 'API'));
    await writeFile(path.join(directory, 'index.html'), '<html>Client</html>');
    await writeFile(
      path.join(directory, 'API', 'leak'),
      '<html>case alias secret</html>',
    );
    const scan = vi.fn(async () => makeSnapshot());
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan,
      store: await createTestStore(),
      staticClientPath: directory,
    });

    const response = await request(app)
      .get(aliasedPath)
      .set('Host', 'localhost:43127');

    expect(response.status).toBe(404);
    expect(response.type).toBe('application/json');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.error).toEqual({
      code: 'API_NOT_FOUND',
      message: '未找到请求的 API。',
    });
    expect(response.text).not.toContain('case alias secret');
    expect(scan).not.toHaveBeenCalled();
  });

  it('keeps the canonical lowercase single-slash API functional', async () => {
    const scan = vi.fn(async () => makeSnapshot());
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan,
      store: await createTestStore(),
    });

    const health = await request(app)
      .get('/api/health')
      .set('Host', 'localhost:43127');
    const inventory = await request(app)
      .get('/api/inventory?view=all')
      .set('Host', 'localhost:43127');

    expect(health.status).toBe(200);
    expect(inventory.status).toBe(200);
    expect(inventory.body.skills[0].id).toBe('skill-one');
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it.each([
    '/foo/..%2fapi/leak',
    '/foo/%2e%2e%2fapi/leak',
    '/foo/../api/leak',
    '/foo/./api/leak',
    '/foo/%2e/api/leak',
    '/foo/%2E%2E/api/leak',
    '/foo/.%2e/api/leak',
    '/foo/%2e./api/leak',
    '/api/../leak',
    '/foo/..%2Fapi/leak?next=%2Fsafe',
  ])('rejects decoded traversal segments before routing or static: %s', async (traversalPath) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-client-'));
    await mkdir(path.join(directory, 'api'));
    await writeFile(path.join(directory, 'index.html'), '<html>Client</html>');
    await writeFile(
      path.join(directory, 'api', 'leak'),
      '<html>static secret</html>',
    );
    const scan = vi.fn(async () => makeSnapshot());
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan,
      store: await createTestStore(),
      staticClientPath: directory,
    });

    const response = await rawGet(app, traversalPath);

    expect(response.status).toBe(400);
    expect(response.type).toBe('application/json');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.error).toEqual({
      code: 'INVALID_PATH',
      message: '请求路径格式无效。',
    });
    expect(response.text).not.toContain('static secret');
    expect(scan).not.toHaveBeenCalled();
  });

  it('serves dotted filenames that are not traversal segments', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-client-'));
    await writeFile(path.join(directory, 'index.html'), '<html>Client</html>');
    await writeFile(path.join(directory, 'app.min.js'), 'minified asset');
    await writeFile(path.join(directory, 'name..part'), 'double-dot name');
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
      staticClientPath: directory,
    });

    const minified = await request(app)
      .get('/app.min.js')
      .set('Host', 'localhost:43127');
    const doubleDot = await request(app)
      .get('/name..part')
      .set('Host', 'localhost:43127');

    expect(minified.status).toBe(200);
    expect(minified.text).toBe('minified asset');
    expect(doubleDot.status).toBe(200);
    expect(Buffer.from(doubleDot.body).toString('utf8')).toBe('double-dot name');
  });

  it.each([
    ['/.env', 'root environment secret'],
    ['/%2eenv', 'root environment secret'],
    ['/.hidden', 'root hidden secret'],
    ['/nested/.secret', 'nested hidden secret'],
    ['/nested/%2esecret', 'nested hidden secret'],
    ['/..name', 'leading double-dot secret'],
  ])('never serves a static dotfile: %s', async (dotfilePath, secret) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-client-'));
    await mkdir(path.join(directory, 'nested'));
    await writeFile(path.join(directory, 'index.html'), '<html>Client</html>');
    await writeFile(path.join(directory, '.env'), 'root environment secret');
    await writeFile(path.join(directory, '.hidden'), 'root hidden secret');
    await writeFile(path.join(directory, '..name'), 'leading double-dot secret');
    await writeFile(
      path.join(directory, 'nested', '.secret'),
      'nested hidden secret',
    );
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
      staticClientPath: directory,
    });

    const response = await rawGet(app, dotfilePath);

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.text).not.toContain(secret);
  });

  it('keeps ordinary static query strings and Unicode filenames available', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-client-'));
    await writeFile(path.join(directory, 'index.html'), '<html>Client</html>');
    await writeFile(path.join(directory, 'asset.js'), 'normal asset');
    await writeFile(path.join(directory, '你好.txt'), 'unicode asset');
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
      staticClientPath: directory,
    });

    const asset = await request(app)
      .get('/asset.js?next=%2Fapi%2Fleak')
      .set('Host', 'localhost:43127');
    const unicode = await request(app)
      .get('/%E4%BD%A0%E5%A5%BD.txt')
      .set('Host', 'localhost:43127');

    expect(asset.status).toBe(200);
    expect(asset.text).toBe('normal asset');
    expect(unicode.status).toBe(200);
    expect(unicode.text).toBe('unicode asset');
  });

  it('does not serve files outside the configured static directory', async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'skill-client-'));
    const directory = path.join(parent, 'dist');
    await mkdir(directory);
    await writeFile(path.join(directory, 'index.html'), '<html>Client</html>');
    await writeFile(path.join(parent, 'secret.txt'), 'must remain private');
    const app = createApp({
      token: TEST_TOKEN,
      roots: [],
      scan: async () => makeSnapshot(),
      store: await createTestStore(),
      staticClientPath: directory,
    });

    const response = await rawGet(app, '/%2e%2e/secret.txt');

    expect(response.status).toBe(400);
    expect(response.type).toBe('application/json');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.error?.code).toBe('INVALID_PATH');
    expect(response.text).not.toContain('must remain private');
  });
});
