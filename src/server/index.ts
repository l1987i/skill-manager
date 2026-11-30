import { randomBytes, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { createServer, type Server } from 'node:http';
import {
  link,
  mkdir,
  open,
  rename,
  rm,
  type FileHandle,
} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type express from 'express';

import { createApp, type AppDependencies } from './app.js';
import {
  loadConfig,
  PRODUCTION_PORT,
  type LoadConfigOptions,
  type ManagerConfig,
} from './config.js';
import { UserStore } from './store.js';
import { analyzeSkillUsage } from './usage.js';
import { installSkillFromGitHub } from './installer.js';

export type StartupErrorCode =
  | 'PORT_IN_USE'
  | 'BIND_DENIED'
  | 'INVALID_TOKEN'
  | 'TOKEN_PUBLISH_FAILED';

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
  homeDirectory?: string;
  applicationSupportDirectory?: string;
  environment?: Readonly<Record<string, string | undefined>>;
  workbuddyTracesDirectory?: string;
  claudeProjectsDirectory?: string;
  staticClientPath?: string;
  logger?: StartupLogger;
  listen?: ListenFunction;
  scan?: AppDependencies['scan'];
  installSkill?: AppDependencies['installSkill'];
}

export interface ProductionDependencyOptions {
  homeDirectory?: string;
  applicationSupportDirectory?: string;
  environment?: Readonly<Record<string, string | undefined>>;
  workbuddyTracesDirectory?: string;
  claudeProjectsDirectory?: string;
  staticClientPath?: string;
  logger?: StartupLogger;
  scan?: AppDependencies['scan'];
}

export interface ProductionDependencies {
  config: ManagerConfig;
  token: string;
  store: UserStore;
  staticClientPath: string;
  logger: StartupLogger;
  scan: AppDependencies['scan'] | undefined;
  usage: NonNullable<AppDependencies['usage']>;
  installSkill: NonNullable<AppDependencies['installSkill']>;
}

const sessionsDirectoryFor = (
  homeDirectory: string | undefined,
  environment: Readonly<Record<string, string | undefined>> | undefined,
): string =>
  (environment ?? process.env).SKILL_MANAGER_SESSIONS_DIR ??
  path.join(homeDirectory ?? os.homedir(), '.codex', 'sessions');

const workbuddyTracesDirectoryFor = (
  homeDirectory: string | undefined,
  environment: Readonly<Record<string, string | undefined>> | undefined,
): string =>
  (environment ?? process.env).SKILL_MANAGER_WORKBUDDY_TRACES_DIR ??
  path.join(homeDirectory ?? os.homedir(), '.workbuddy', 'traces');

const claudeProjectsDirectoryFor = (
  homeDirectory: string | undefined,
  environment: Readonly<Record<string, string | undefined>> | undefined,
): string =>
  (environment ?? process.env).SKILL_MANAGER_CLAUDE_PROJECTS_DIR ??
  path.join(homeDirectory ?? os.homedir(), '.claude', 'projects');

export interface TokenFileOptions {
  writeToken?: (handle: FileHandle, contents: string) => Promise<void>;
  linkFile?: (temporaryPath: string, tokenPath: string) => Promise<void>;
}

const errorCode = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && 'code' in error
    ? error.code
    : undefined;

const configOptionsFor = (
  options: Pick<
    ProductionDependencyOptions,
    'homeDirectory' | 'applicationSupportDirectory' | 'environment'
  >,
): LoadConfigOptions => {
  const configOptions: LoadConfigOptions = {};
  if (options.homeDirectory !== undefined) {
    configOptions.homeDirectory = options.homeDirectory;
  }
  if (options.applicationSupportDirectory !== undefined) {
    configOptions.applicationSupportDirectory =
      options.applicationSupportDirectory;
  }
  if (options.environment !== undefined) {
    configOptions.environment = options.environment;
  }
  return configOptions;
};

const productionOptionsFor = (
  options: StartServerOptions,
): ProductionDependencyOptions => {
  const productionOptions: ProductionDependencyOptions = {
    ...configOptionsFor(options),
  };
  if (options.staticClientPath !== undefined) {
    productionOptions.staticClientPath = options.staticClientPath;
  }
  if (options.logger !== undefined) productionOptions.logger = options.logger;
  if (options.scan !== undefined) productionOptions.scan = options.scan;
  if (options.workbuddyTracesDirectory !== undefined) {
    productionOptions.workbuddyTracesDirectory = options.workbuddyTracesDirectory;
  }
  if (options.claudeProjectsDirectory !== undefined) {
    productionOptions.claudeProjectsDirectory = options.claudeProjectsDirectory;
  }
  return productionOptions;
};

const TOKEN_FILE_PATTERN = /^[0-9a-f]{64}$/;
const DEFAULT_STATIC_CLIENT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'dist',
  'client',
);

const invalidToken = (): StartupError =>
  new StartupError('INVALID_TOKEN', '访问凭证文件格式无效。');

const readPersistedToken = async (
  tokenPath: string,
): Promise<string | undefined> => {
  let handle: FileHandle;
  try {
    handle = await open(
      tokenPath,
      process.platform === 'win32'
        ? fsConstants.O_RDONLY
        : fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW,
    );
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    if (errorCode(error) === 'ELOOP') throw invalidToken();
    throw error;
  }
  try {
    if (!(await handle.stat()).isFile()) throw invalidToken();
    const contents = await handle.readFile('utf8');
    if (!TOKEN_FILE_PATTERN.test(contents)) throw invalidToken();
    await handle.chmod(0o600);
    await handle.sync();
    return contents;
  } finally {
    await handle.close();
  }
};

const unsupportedDirectorySync = (error: unknown): boolean =>
  ['EINVAL', 'ENOTSUP', 'EPERM', 'EISDIR'].includes(String(errorCode(error)));

const syncDirectory = async (directory: string): Promise<void> => {
  let handle: FileHandle | undefined;
  try {
    handle = await open(directory, 'r');
    await handle.sync();
  } catch (error) {
    // Windows cannot fsync a directory handle; durability is best-effort there.
    if (!unsupportedDirectorySync(error)) throw error;
  } finally {
    if (handle !== undefined) await handle.close().catch(() => undefined);
  }
};

const unsupportedLink = (error: unknown): boolean =>
  ['EXDEV', 'EPERM', 'EOPNOTSUPP', 'ENOTSUP'].includes(String(errorCode(error)));

const waitForPublisher = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 5));

const publishWithLock = async (
  temporaryPath: string,
  tokenPath: string,
  token: string,
): Promise<string> => {
  const directory = path.dirname(tokenPath);
  const lockPath = `${tokenPath}.publish-lock`;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      await mkdir(lockPath, { mode: 0o700 });
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error;
      const winner = await readPersistedToken(tokenPath);
      if (winner !== undefined) return winner;
      await waitForPublisher();
      continue;
    }

    try {
      const winner = await readPersistedToken(tokenPath);
      if (winner !== undefined) return winner;
      await rename(temporaryPath, tokenPath);
      await syncDirectory(directory);
      return token;
    } finally {
      await rm(lockPath, { force: true, recursive: true });
      await syncDirectory(directory);
    }
  }
  throw new StartupError(
    'TOKEN_PUBLISH_FAILED',
    '访问凭证文件发布超时。',
  );
};

export const loadOrCreateToken = async (
  tokenPath: string,
  options: TokenFileOptions = {},
): Promise<string> => {
  const directory = path.dirname(tokenPath);
  await mkdir(directory, { recursive: true });
  const existing = await readPersistedToken(tokenPath);
  if (existing !== undefined) return existing;

  const token = randomBytes(32).toString('hex');
  const temporaryPath = path.join(
    directory,
    `.${path.basename(tokenPath)}.${process.pid}.${randomUUID()}.tmp`,
  );
  let handle: FileHandle | undefined;
  try {
    handle = await open(temporaryPath, 'wx', 0o600);
    await (options.writeToken ??
      ((target, contents) => target.writeFile(contents, 'utf8')))(
      handle,
      token,
    );
    await handle.sync();
    await handle.close();
    handle = undefined;

    try {
      await (options.linkFile ?? link)(temporaryPath, tokenPath);
      await syncDirectory(directory);
      return token;
    } catch (error) {
      if (errorCode(error) === 'EEXIST') {
        const winner = await readPersistedToken(tokenPath);
        if (winner !== undefined) {
          await syncDirectory(directory);
          return winner;
        }
        throw new StartupError(
          'TOKEN_PUBLISH_FAILED',
          '访问凭证文件发布失败。',
        );
      }
      if (!unsupportedLink(error)) throw error;
      return await publishWithLock(temporaryPath, tokenPath, token);
    }
  } finally {
    if (handle !== undefined) await handle.close().catch(() => undefined);
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    await syncDirectory(directory).catch(() => undefined);
  }
};

export const createProductionDependencies = async (
  options: ProductionDependencyOptions = {},
): Promise<ProductionDependencies> => {
  const config = await loadConfig(configOptionsFor(options));
  const token = await loadOrCreateToken(config.tokenPath);
  const store = new UserStore(config.userDataPath);
  await store.load();
  return {
    config,
    token,
    store,
    staticClientPath:
      options.staticClientPath ?? DEFAULT_STATIC_CLIENT_PATH,
    logger: options.logger ?? console,
    scan: options.scan,
    usage: (skills) => analyzeSkillUsage({
      sessionsDirectory: sessionsDirectoryFor(options.homeDirectory, options.environment),
      workbuddyTracesDirectory: workbuddyTracesDirectoryFor(
        options.homeDirectory,
        options.environment,
      ),
      claudeProjectsDirectory: claudeProjectsDirectoryFor(
        options.homeDirectory,
        options.environment,
      ),
      cachePath: path.join(config.applicationSupportDirectory, 'usage-cache.json'),
      skills,
    }),
    installSkill: (request) =>
      installSkillFromGitHub(request, {
        ...(options.homeDirectory === undefined
          ? {}
          : { homeDirectory: options.homeDirectory }),
      }),
  };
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

const mapBindError = (error: unknown, port: number): never => {
  if (errorCode(error) === 'EADDRINUSE') {
    throw new StartupError(
      'PORT_IN_USE',
      `端口 ${port} 已被占用。`,
      { cause: error },
    );
  }
  if (errorCode(error) === 'EACCES' || errorCode(error) === 'EPERM') {
    throw new StartupError(
      'BIND_DENIED',
      `没有权限监听本机端口 ${port}。`,
      { cause: error },
    );
  }
  throw error;
};

export const startServer = async (
  options: StartServerOptions = {},
): Promise<Server> => {
  const usesDirectDependencyOverrides =
    options.config !== undefined ||
    options.token !== undefined ||
    options.store !== undefined;
  const production = usesDirectDependencyOverrides
    ? undefined
    : await createProductionDependencies(productionOptionsFor(options));
  const logger = production?.logger ?? options.logger ?? console;
  const config =
    production?.config ??
    options.config ??
    (await loadConfig(configOptionsFor(options)));
  const token =
    production?.token ??
    options.token ??
    (await loadOrCreateToken(config.tokenPath));
  const store =
    production?.store ?? options.store ?? new UserStore(config.userDataPath);
  if (production === undefined) await store.load();
  const appDependencies: AppDependencies = {
    token,
    port: config.port,
    roots: config.roots,
    store,
    staticClientPath:
      production?.staticClientPath ??
      options.staticClientPath ??
      DEFAULT_STATIC_CLIENT_PATH,
    logger,
    usage: production?.usage ?? ((skills) => analyzeSkillUsage({
      sessionsDirectory: sessionsDirectoryFor(options.homeDirectory, options.environment),
      workbuddyTracesDirectory: options.workbuddyTracesDirectory ?? workbuddyTracesDirectoryFor(
        options.homeDirectory,
        options.environment,
      ),
      claudeProjectsDirectory: options.claudeProjectsDirectory ?? claudeProjectsDirectoryFor(
        options.homeDirectory,
        options.environment,
      ),
      cachePath: path.join(config.applicationSupportDirectory, 'usage-cache.json'),
      skills,
    })),
    installSkill:
      production?.installSkill ??
      options.installSkill ??
      ((request) =>
        installSkillFromGitHub(request, {
          ...(options.homeDirectory === undefined
            ? {}
            : { homeDirectory: options.homeDirectory }),
        })),
  };
  const scan = production?.scan ?? options.scan;
  if (scan !== undefined) appDependencies.scan = scan;
  const app = createApp(appDependencies);

  let server: Server;
  try {
    server = await (options.listen ?? listenOnLocalhost)(
      app,
      config.port,
      '127.0.0.1',
    );
  } catch (error) {
    return mapBindError(error, config.port);
  }
  const rootKinds = [...new Set(config.roots.map(({ kind }) => kind))].join(',');
  logger.info(
    `Skill Manager 已监听 127.0.0.1:${config.port}；根目录 ${config.roots.length} 个；类型 ${rootKinds || 'none'}。`,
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
