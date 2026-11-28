import {
  chmod,
  mkdir,
  readFile,
  readdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import type { Server } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import type { ManagerConfig } from '../../src/server/config.js';
import {
  createProductionDependencies,
  loadOrCreateToken,
  type ListenFunction,
  StartupError,
  startServer,
} from '../../src/server/index.js';
import { UserStore } from '../../src/server/store.js';
import { BUILTIN_TAGS } from '../../src/server/tagger.js';
import { makeSnapshot } from '../helpers/server-fakes.js';
import { makeSkill } from '../helpers/server-fakes.js';

const configFor = (directory: string): ManagerConfig => ({
  port: 43127,
  applicationSupportDirectory: directory,
  configPath: path.join(directory, 'config.json'),
  userDataPath: path.join(directory, 'user-data.json'),
  tokenPath: path.join(directory, 'auth-token'),
  roots: [{ kind: 'custom', path: path.join(directory, 'skills') }],
  warnings: [],
});

const repositoryRoot = process.cwd();

const errno = (code: string): NodeJS.ErrnoException =>
  Object.assign(new Error(code), { code });

describe('manager token file', () => {
  it('creates a stable random token with owner-only permissions', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-entry-'));
    const tokenPath = path.join(directory, 'auth-token');

    const created = await loadOrCreateToken(tokenPath);
    await chmod(tokenPath, 0o644);
    const loaded = await loadOrCreateToken(tokenPath);
    const mode = (await stat(tokenPath)).mode & 0o777;

    expect(created).toMatch(/^[0-9a-f]{64}$/);
    expect(loaded).toBe(created);
    expect(await readFile(tokenPath, 'utf8')).toBe(created);
    expect(mode).toBe(0o600);
  });

  it.each([
    ['empty', ''],
    ['one character', 'a'],
    ['uppercase', 'A'.repeat(64)],
    ['non-hex', 'g'.repeat(64)],
    ['wrong length', 'a'.repeat(63)],
    ['trailing newline', `${'a'.repeat(64)}\n`],
  ])('rejects an invalid existing token: %s', async (_label, contents) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-entry-'));
    const tokenPath = path.join(directory, 'auth-token');
    await writeFile(tokenPath, contents);

    await expect(loadOrCreateToken(tokenPath)).rejects.toMatchObject({
      name: 'StartupError',
      code: 'INVALID_TOKEN',
      message: '访问凭证文件格式无效。',
    } satisfies Partial<StartupError>);
    expect(await readFile(tokenPath, 'utf8')).toBe(contents);
  });

  it('cleans a partially written temporary token without exposing a final file', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-entry-'));
    const tokenPath = path.join(directory, 'auth-token');

    await expect(
      loadOrCreateToken(tokenPath, {
        writeToken: async (handle, contents) => {
          await handle.writeFile(contents.slice(0, 8), 'utf8');
          throw new Error('injected partial write failure');
        },
      }),
    ).rejects.toThrow('injected partial write failure');

    await expect(readFile(tokenPath, 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await readdir(directory)).toEqual([]);
  });

  it('returns one fully published token to concurrent creators', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-entry-'));
    const tokenPath = path.join(directory, 'auth-token');

    const [first, second] = await Promise.all([
      loadOrCreateToken(tokenPath),
      loadOrCreateToken(tokenPath),
    ]);

    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(await readFile(tokenPath, 'utf8')).toBe(first);
    expect((await stat(tokenPath)).mode & 0o777).toBe(0o600);
    expect(await readdir(directory)).toEqual(['auth-token']);
  });

  it('uses the atomic lock-and-rename fallback when hard links are unavailable', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-entry-'));
    const tokenPath = path.join(directory, 'auth-token');
    const linkFile = vi.fn(async () => Promise.reject(errno('ENOTSUP')));

    const [first, second] = await Promise.all([
      loadOrCreateToken(tokenPath, { linkFile }),
      loadOrCreateToken(tokenPath, { linkFile }),
    ]);

    expect(linkFile).toHaveBeenCalled();
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(await readFile(tokenPath, 'utf8')).toBe(first);
    expect((await stat(tokenPath)).mode & 0o777).toBe(0o600);
    expect(await readdir(directory)).toEqual(['auth-token']);
  });
});

describe('server startup', () => {
  it('wires the GitHub installer into a production-started server', async () => {
    const homeDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-production-home-'),
    );
    const applicationSupportDirectory = path.join(homeDirectory, 'app-support');
    await mkdir(applicationSupportDirectory, { recursive: true });
    let capturedApp: Parameters<ListenFunction>[0] | undefined;

    await startServer({
      homeDirectory,
      applicationSupportDirectory,
      scan: async () => makeSnapshot(),
      listen: async (app) => {
        capturedApp = app;
        return { close: vi.fn() } as unknown as Server;
      },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    const token = await readFile(
      path.join(applicationSupportDirectory, 'auth-token'),
      'utf8',
    );
    const response = await request(capturedApp!)
      .post('/api/skills/install')
      .set('Host', 'localhost:43127')
      .set('x-skill-manager-token', token)
      .send({ url: 'https://example.com/not-a-skill' });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: {
        code: 'INVALID_GITHUB_URL',
        message: '请输入有效的 GitHub Skill 地址。',
      },
    });
  });

  it('uses the process session-directory override for production usage', async () => {
    const homeDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-production-home-'),
    );
    const applicationSupportDirectory = path.join(homeDirectory, 'app-support');
    const sessionsDirectory = path.join(homeDirectory, 'fixture-sessions');
    const sourcePath = path.join(homeDirectory, 'skills', 'sample', 'SKILL.md');
    await mkdir(applicationSupportDirectory, { recursive: true });
    await mkdir(sessionsDirectory, { recursive: true });
    await writeFile(
      path.join(sessionsDirectory, 'task.jsonl'),
      [
        JSON.stringify({
          type: 'session_meta',
          payload: { timestamp: '2026-08-12T00:00:00.000Z' },
        }),
        JSON.stringify({
          type: 'response_item',
          payload: {
            type: 'custom_tool_call',
            input: `sed -n '1,200p' ${sourcePath}`,
          },
        }),
      ].join('\n'),
    );

    vi.stubEnv('SKILL_MANAGER_SESSIONS_DIR', sessionsDirectory);
    try {
      const dependencies = await createProductionDependencies({
        homeDirectory,
        applicationSupportDirectory,
      });
      const usage = await dependencies.usage([
        makeSkill({
          sources: [
            {
              kind: 'custom',
              root: path.dirname(path.dirname(sourcePath)),
              path: sourcePath,
              healthy: true,
              warnings: [],
            },
          ],
        }),
      ]);

      expect(usage.status).toBe('ready');
      expect(usage.skills).toEqual([
        {
          skillId: 'skill-one',
          count: 1,
          lastUsedAt: '2026-08-12T00:00:00.000Z',
        },
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('uses the process WorkBuddy traces override for production usage', async () => {
    const homeDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-production-workbuddy-'),
    );
    const applicationSupportDirectory = path.join(homeDirectory, 'app-support');
    const tracesDirectory = path.join(homeDirectory, 'fixture-traces');
    const sourcePath = path.join(homeDirectory, 'skills', 'sample', 'SKILL.md');
    await mkdir(applicationSupportDirectory, { recursive: true });
    await mkdir(tracesDirectory, { recursive: true });
    await writeFile(
      path.join(tracesDirectory, 'trace_1.jsonl'),
      [
        JSON.stringify({
          type: 'trace_start',
          trace: { startedAt: '2026-08-12T00:00:00.000Z' },
        }),
        JSON.stringify({
          type: 'span_end',
          span: {
            toolName: 'Skill',
            toolInput: JSON.stringify({ skill: 'sample' }),
            toolOutput: JSON.stringify({
              content: `Base directory for this skill: ${path.dirname(sourcePath)}\n`,
            }),
          },
        }),
      ].join('\n'),
    );

    vi.stubEnv('SKILL_MANAGER_WORKBUDDY_TRACES_DIR', tracesDirectory);
    try {
      const dependencies = await createProductionDependencies({
        homeDirectory,
        applicationSupportDirectory,
      });
      const usage = await dependencies.usage([
        makeSkill({
          sources: [
            {
              kind: 'workbuddy',
              root: path.dirname(path.dirname(sourcePath)),
              path: sourcePath,
              healthy: true,
              warnings: [],
            },
          ],
        }),
      ]);

      expect(usage.status).toBe('ready');
      expect(usage.skills).toEqual([
        {
          skillId: 'skill-one',
          count: 1,
          lastUsedAt: '2026-08-12T00:00:00.000Z',
        },
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('binds only the fixed production host and port without logging secrets or paths', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-entry-'));
    const config = configFor(directory);
    const store = new UserStore(config.userDataPath);
    const listen = vi.fn(async () => ({ close: vi.fn() }) as unknown as Server);
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    await startServer({
      config,
      token: 'never-log-this-token',
      store,
      listen,
      logger,
    });

    expect(listen).toHaveBeenCalledWith(
      expect.any(Function),
      43127,
      '127.0.0.1',
    );
    const logs = JSON.stringify(logger.info.mock.calls);
    expect(logs).toContain('custom');
    expect(logs).not.toContain('never-log-this-token');
    expect(logs).not.toContain(directory);
  });

  it('binds startup to the validated configured port on loopback only', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-entry-'));
    const config = { ...configFor(directory), port: 43128 };
    const listen = vi.fn(async () => ({ close: vi.fn() }) as unknown as Server);

    await startServer({
      config,
      token: 'test-token',
      store: new UserStore(config.userDataPath),
      listen,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    expect(listen).toHaveBeenCalledWith(
      expect.any(Function),
      43128,
      '127.0.0.1',
    );
  });

  it.each([
    ['EADDRINUSE', 'PORT_IN_USE' as const, '端口 43127 已被占用。'],
    ['EACCES', 'BIND_DENIED' as const, '没有权限监听本机端口 43127。'],
  ])('maps %s to an actionable startup error', async (code, expectedCode, message) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-entry-'));
    const config = configFor(directory);

    await expect(
      startServer({
        config,
        token: 'test-token',
        store: new UserStore(config.userDataPath),
        listen: async () => Promise.reject(errno(code)),
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      }),
    ).rejects.toMatchObject({
      name: 'StartupError',
      code: expectedCode,
      message,
    } satisfies Partial<StartupError>);
  });

  it('builds and starts production dependencies from isolated HOME and application-support defaults', async () => {
    const homeDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-production-home-'),
    );
    const applicationSupportDirectory = path.join(homeDirectory, 'app-support');
    const customRoot = path.join(homeDirectory, 'custom-skills');
    await mkdir(applicationSupportDirectory, { recursive: true });
    await writeFile(
      path.join(applicationSupportDirectory, 'config.json'),
      JSON.stringify({
        version: 1,
        defaultRoots: { agents: false },
        roots: [{ kind: 'custom', path: customRoot }],
      }),
    );

    const dependencies = await createProductionDependencies({
      homeDirectory,
      applicationSupportDirectory,
    });
    const initialToken = await readFile(dependencies.config.tokenPath, 'utf8');
    const tokenMode = (await stat(dependencies.config.tokenPath)).mode & 0o777;
    const scan = vi.fn(async () => makeSnapshot());
    let capturedApp: Parameters<ListenFunction>[0] | undefined;
    const listen = vi.fn(async (app: Parameters<ListenFunction>[0]) => {
      capturedApp = app;
      return { close: vi.fn() } as unknown as Server;
    });

    await startServer({
      homeDirectory,
      applicationSupportDirectory,
      scan,
      listen,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    expect(capturedApp).toBeDefined();
    const inventory = await request(capturedApp!)
      .get('/api/inventory')
      .set('Host', 'localhost:43127');
    const userData = JSON.parse(
      await readFile(dependencies.config.userDataPath, 'utf8'),
    ) as {
      version: number;
      tags: Array<{ id: string }>;
      disabledRuleKeys: string[];
      skills: Record<string, unknown>;
    };

    expect(tokenMode).toBe(0o600);
    expect(await readFile(dependencies.config.tokenPath, 'utf8')).toBe(
      initialToken,
    );
    expect(userData).toMatchObject({
      version: 2,
      disabledRuleKeys: [],
      skills: {},
    });
    expect(userData.tags.map(({ id }) => id)).toEqual(
      BUILTIN_TAGS.map(({ id }) => id),
    );
    expect(listen).toHaveBeenCalledWith(
      expect.any(Function),
      43127,
      '127.0.0.1',
    );
    expect(inventory.status).toBe(200);
    expect(scan).toHaveBeenCalledWith([
      { kind: 'codex', path: path.join(homeDirectory, '.codex/skills') },
      {
        kind: 'cc-switch',
        path: path.join(homeDirectory, '.cc-switch/skills'),
      },
      {
        kind: 'plugin',
        path: path.join(homeDirectory, '.codex/plugins/cache'),
      },
      { kind: 'custom', path: customRoot },
    ]);
  });

  it('resolves production client assets independently from the working directory', async () => {
    const homeDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-production-home-'),
    );
    const applicationSupportDirectory = path.join(homeDirectory, 'app-support');
    const unrelatedWorkingDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-production-cwd-'),
    );
    await mkdir(applicationSupportDirectory, { recursive: true });

    process.chdir(unrelatedWorkingDirectory);
    try {
      const dependencies = await createProductionDependencies({
        homeDirectory,
        applicationSupportDirectory,
      });

      expect(dependencies.staticClientPath).toBe(
        path.join(repositoryRoot, 'dist/client'),
      );
    } finally {
      process.chdir(repositoryRoot);
    }
  });
});
