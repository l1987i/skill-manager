import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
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
import { makeSnapshot } from '../helpers/server-fakes.js';

const configFor = (directory: string): ManagerConfig => ({
  port: 43127,
  applicationSupportDirectory: directory,
  configPath: path.join(directory, 'config.json'),
  userDataPath: path.join(directory, 'user-data.json'),
  tokenPath: path.join(directory, 'auth-token'),
  roots: [{ kind: 'custom', path: path.join(directory, 'skills') }],
  warnings: [],
});

const errno = (code: string): NodeJS.ErrnoException =>
  Object.assign(new Error(code), { code });

describe('manager token file', () => {
  it('creates a stable random token with owner-only permissions', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'skill-entry-'));
    const tokenPath = path.join(directory, 'auth-token');

    const created = await loadOrCreateToken(tokenPath);
    const loaded = await loadOrCreateToken(tokenPath);
    const mode = (await stat(tokenPath)).mode & 0o777;

    expect(created).toMatch(/^[0-9a-f]{64}$/);
    expect(loaded).toBe(created);
    expect(mode).toBe(0o600);
  });
});

describe('server startup', () => {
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
    ) as { version: number };

    expect(tokenMode).toBe(0o600);
    expect(await readFile(dependencies.config.tokenPath, 'utf8')).toBe(
      initialToken,
    );
    expect(userData.version).toBe(1);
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
});
