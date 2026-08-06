import { stat } from 'node:fs/promises';
import type { Server } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type { ManagerConfig } from '../../src/server/config.js';
import {
  loadOrCreateToken,
  StartupError,
  startServer,
} from '../../src/server/index.js';
import { UserStore } from '../../src/server/store.js';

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
});
