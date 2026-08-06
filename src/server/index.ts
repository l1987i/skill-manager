import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { chmod, mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type express from 'express';

import { createApp } from './app.js';
import {
  loadConfig,
  PRODUCTION_PORT,
  type ManagerConfig,
} from './config.js';
import { UserStore } from './store.js';

export type StartupErrorCode =
  | 'PORT_IN_USE'
  | 'BIND_DENIED'
  | 'INVALID_TOKEN';

export class StartupError extends Error {
  constructor(
    readonly code: StartupErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'StartupError';
  }
}

export interface StartupLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export type ListenFunction = (
  app: express.Express,
  port: number,
  host: string,
) => Promise<Server>;

export interface StartServerOptions {
  config?: ManagerConfig;
  token?: string;
  store?: UserStore;
  staticClientPath?: string;
  logger?: StartupLogger;
  listen?: ListenFunction;
}

const errorCode = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && 'code' in error
    ? error.code
    : undefined;

export const loadOrCreateToken = async (tokenPath: string): Promise<string> => {
  await mkdir(path.dirname(tokenPath), { recursive: true });
  const token = randomBytes(32).toString('hex');
  try {
    const handle = await open(tokenPath, 'wx', 0o600);
    try {
      await handle.writeFile(`${token}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    return token;
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error;
  }

  await chmod(tokenPath, 0o600);
  const existing = (await readFile(tokenPath, 'utf8')).trim();
  if (existing.length === 0) {
    throw new StartupError('INVALID_TOKEN', '访问凭证文件为空。');
  }
  return existing;
};

const listenOnLocalhost: ListenFunction = (app, port, host) =>
  new Promise<Server>((resolve, reject) => {
    const server = createServer(app);
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve(server);
    });
  });

const mapBindError = (error: unknown): never => {
  if (errorCode(error) === 'EADDRINUSE') {
    throw new StartupError(
      'PORT_IN_USE',
      `端口 ${PRODUCTION_PORT} 已被占用。`,
      { cause: error },
    );
  }
  if (errorCode(error) === 'EACCES' || errorCode(error) === 'EPERM') {
    throw new StartupError(
      'BIND_DENIED',
      `没有权限监听本机端口 ${PRODUCTION_PORT}。`,
      { cause: error },
    );
  }
  throw error;
};

export const startServer = async (
  options: StartServerOptions = {},
): Promise<Server> => {
  const logger = options.logger ?? console;
  const config = options.config ?? (await loadConfig());
  const token = options.token ?? (await loadOrCreateToken(config.tokenPath));
  const store = options.store ?? new UserStore(config.userDataPath);
  await store.load();
  const app = createApp({
    token,
    roots: config.roots,
    store,
    staticClientPath:
      options.staticClientPath ?? path.resolve('dist', 'client'),
    logger,
  });

  let server: Server;
  try {
    server = await (options.listen ?? listenOnLocalhost)(
      app,
      PRODUCTION_PORT,
      '127.0.0.1',
    );
  } catch (error) {
    return mapBindError(error);
  }
  const rootKinds = [...new Set(config.roots.map(({ kind }) => kind))].join(',');
  logger.info(
    `Skill Manager 已监听 127.0.0.1:${PRODUCTION_PORT}；根目录 ${config.roots.length} 个；类型 ${rootKinds || 'none'}。`,
  );
  return server;
};

const startedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (startedDirectly) {
  void startServer().catch((error: unknown) => {
    console.error(
      error instanceof StartupError ? error.message : 'Skill Manager 启动失败。',
    );
    process.exitCode = 1;
  });
}
