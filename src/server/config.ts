import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ScanRootDescriptor } from './scanner.js';

export const PRODUCTION_PORT = 43127;
export const CONFIG_VERSION = 1;

export type ConfigurationErrorCode =
  | 'invalid-json'
  | 'invalid-document'
  | 'unsupported-version'
  | 'invalid-startup-roots'
  | 'invalid-startup-data-dir'
  | 'invalid-startup-port';

export class ConfigurationError extends Error {
  readonly code: ConfigurationErrorCode;
  readonly configPath: string;

  constructor(
    code: ConfigurationErrorCode,
    message: string,
    configPath: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ConfigurationError';
    this.code = code;
    this.configPath = configPath;
  }
}

export type ConfigurationWarningCode =
  | 'invalid-default-roots'
  | 'invalid-default-root'
  | 'invalid-roots'
  | 'invalid-root-entry'
  | 'invalid-root-kind'
  | 'invalid-root-path'
  | 'relative-root'
  | 'duplicate-root';

export interface ConfigurationWarning {
  code: ConfigurationWarningCode;
  message: string;
  entry?: number;
}

export interface ManagerConfig {
  port: number;
  applicationSupportDirectory: string;
  configPath: string;
  userDataPath: string;
  tokenPath: string;
  roots: ScanRootDescriptor[];
  warnings: ConfigurationWarning[];
}

export interface LoadConfigOptions {
  homeDirectory?: string;
  applicationSupportDirectory?: string;
  environment?: Readonly<Record<string, string | undefined>>;
}

interface RawConfig {
  version?: unknown;
  defaultRoots?: unknown;
  roots?: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const DEFAULT_ROOT_KINDS = new Set([
  'codex',
  'agents',
  'cc-switch',
  'plugin',
  'workbuddy',
  'claude',
]);
const STARTUP_ROOT_KINDS = new Set([...DEFAULT_ROOT_KINDS, 'custom']);

const errorCode = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && 'code' in error
    ? error.code
    : undefined;

export const defaultApplicationSupportDirectory = (
  homeDirectory = os.homedir(),
  platform: NodeJS.Platform = process.platform,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): string => {
  if (platform === 'win32') {
    const roaming =
      environment.APPDATA ?? path.join(homeDirectory, 'AppData', 'Roaming');
    return path.join(roaming, 'Codex Skill Manager');
  }
  return path.join(
    homeDirectory,
    'Library',
    'Application Support',
    'Codex Skill Manager',
  );
};

export const defaultRoots = (
  homeDirectory = os.homedir(),
): ScanRootDescriptor[] => [
  { kind: 'codex', path: path.join(homeDirectory, '.codex', 'skills') },
  { kind: 'agents', path: path.join(homeDirectory, '.agents', 'skills') },
  {
    kind: 'cc-switch',
    path: path.join(homeDirectory, '.cc-switch', 'skills'),
  },
  {
    kind: 'plugin',
    path: path.join(homeDirectory, '.codex', 'plugins', 'cache'),
  },
  {
    kind: 'workbuddy',
    path: path.join(homeDirectory, '.workbuddy', 'skills'),
  },
  { kind: 'claude', path: path.join(homeDirectory, '.claude', 'skills') },
];

export const loadConfig = async (
  options: LoadConfigOptions = {},
): Promise<ManagerConfig> => {
  const environment = options.environment ?? process.env;
  const homeDirectory = options.homeDirectory ?? os.homedir();
  const defaultDataDirectory =
    options.applicationSupportDirectory ??
    defaultApplicationSupportDirectory(homeDirectory);
  const dataDirectoryOverride = environment.SKILL_MANAGER_DATA_DIR;
  if (
    dataDirectoryOverride !== undefined &&
    (!path.isAbsolute(dataDirectoryOverride) ||
      dataDirectoryOverride.includes('\0'))
  ) {
    throw new ConfigurationError(
      'invalid-startup-data-dir',
      'SKILL_MANAGER_DATA_DIR must be an absolute path.',
      path.join(defaultDataDirectory, 'config.json'),
    );
  }
  const applicationSupportDirectory = path.normalize(
    dataDirectoryOverride ?? defaultDataDirectory,
  );
  const configPath = path.join(applicationSupportDirectory, 'config.json');
  let source: string | undefined;

  try {
    source = await readFile(configPath, 'utf8');
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
  }

  let roots = defaultRoots(homeDirectory);
  const warnings: ConfigurationWarning[] = [];
  if (source !== undefined) {
    let parsedValue: unknown;
    try {
      parsedValue = JSON.parse(source) as unknown;
    } catch (error) {
      throw new ConfigurationError(
        'invalid-json',
        `Invalid JSON in manager configuration ${configPath}.`,
        configPath,
        { cause: error },
      );
    }
    if (!isObject(parsedValue)) {
      throw new ConfigurationError(
        'invalid-document',
        `Manager configuration ${configPath} must be a JSON object.`,
        configPath,
      );
    }
    const parsed: RawConfig = parsedValue;
    if (parsed.version !== CONFIG_VERSION) {
      throw new ConfigurationError(
        'unsupported-version',
        `Manager configuration ${configPath} uses unsupported version ${String(parsed.version)}.`,
        configPath,
      );
    }
    if (parsed.defaultRoots !== undefined && !isObject(parsed.defaultRoots)) {
      warnings.push({
        code: 'invalid-default-roots',
        message:
          'Configuration defaultRoots must be an object; ignoring this field.',
      });
    }
    if (isObject(parsed.defaultRoots)) {
      const controls = parsed.defaultRoots;
      for (const [kind, enabled] of Object.entries(controls)) {
        if (!DEFAULT_ROOT_KINDS.has(kind) || typeof enabled !== 'boolean') {
          warnings.push({
            code: 'invalid-default-root',
            message: `Default root control ${kind} must name a known default and use a boolean value; ignoring it.`,
          });
        }
      }
      roots = roots.filter((root) => controls[root.kind] !== false);
    }
    if (parsed.roots !== undefined && !Array.isArray(parsed.roots)) {
      warnings.push({
        code: 'invalid-roots',
        message: 'Configuration roots must be an array; ignoring this field.',
      });
    }
    if (Array.isArray(parsed.roots)) {
      const knownPaths = new Set(roots.map((root) => path.normalize(root.path)));
      for (const [entryIndex, entry] of parsed.roots.entries()) {
        if (!isObject(entry)) {
          warnings.push({
            code: 'invalid-root-entry',
            message: `Custom root entry ${entryIndex} must be an object; skipping it.`,
            entry: entryIndex,
          });
          continue;
        }
        if (entry.kind !== 'custom') {
          warnings.push({
            code: 'invalid-root-kind',
            message: `Custom root entry ${entryIndex} has invalid kind ${String(entry.kind)}; only "custom" is supported.`,
            entry: entryIndex,
          });
          continue;
        }
        if (
          typeof entry.path !== 'string' ||
          entry.path.trim().length === 0 ||
          entry.path.includes('\0')
        ) {
          warnings.push({
            code: 'invalid-root-path',
            message: `Custom root entry ${entryIndex} must have a non-empty path string; skipping it.`,
            entry: entryIndex,
          });
          continue;
        }
        if (!path.isAbsolute(entry.path)) {
          warnings.push({
            code: 'relative-root',
            message: `Custom root entry ${entryIndex} must use an absolute path; skipping it.`,
            entry: entryIndex,
          });
          continue;
        }
        const normalizedPath = path.normalize(entry.path);
        if (knownPaths.has(normalizedPath)) {
          warnings.push({
            code: 'duplicate-root',
            message: `Custom root entry ${entryIndex} duplicates ${normalizedPath}; skipping it.`,
            entry: entryIndex,
          });
          continue;
        }
        knownPaths.add(normalizedPath);
        roots.push({ kind: 'custom', path: normalizedPath });
      }
    }
  }

  const startupRoots = environment.SKILL_MANAGER_ROOTS;
  if (startupRoots !== undefined) {
    let parsedRoots: unknown;
    try {
      parsedRoots = JSON.parse(startupRoots) as unknown;
    } catch (error) {
      throw new ConfigurationError(
        'invalid-startup-roots',
        'SKILL_MANAGER_ROOTS must contain a JSON array of absolute roots.',
        configPath,
        { cause: error },
      );
    }
    const knownPaths = new Set<string>();
    if (
      !Array.isArray(parsedRoots) ||
      !parsedRoots.every((entry) => {
        if (
          !isObject(entry) ||
          Object.keys(entry).some((key) => !['kind', 'path'].includes(key))
        ) {
          return false;
        }
        if (
          typeof entry.kind !== 'string' ||
          !STARTUP_ROOT_KINDS.has(entry.kind) ||
          typeof entry.path !== 'string' ||
          entry.path.length === 0 ||
          entry.path.includes('\0') ||
          !path.isAbsolute(entry.path)
        ) {
          return false;
        }
        const normalizedPath = path.normalize(entry.path);
        if (knownPaths.has(normalizedPath)) return false;
        knownPaths.add(normalizedPath);
        return true;
      })
    ) {
      throw new ConfigurationError(
        'invalid-startup-roots',
        'SKILL_MANAGER_ROOTS must contain unique absolute root descriptors.',
        configPath,
      );
    }
    roots = parsedRoots.map((entry) => ({
      kind: entry.kind,
      path: path.normalize(entry.path),
    })) as ScanRootDescriptor[];
  }

  const startupPort = environment.SKILL_MANAGER_PORT;
  let port = PRODUCTION_PORT;
  if (startupPort !== undefined) {
    if (!/^[1-9]\d{0,4}$/.test(startupPort)) {
      throw new ConfigurationError(
        'invalid-startup-port',
        'SKILL_MANAGER_PORT must be an integer from 1 to 65535.',
        configPath,
      );
    }
    port = Number(startupPort);
    if (port > 65_535) {
      throw new ConfigurationError(
        'invalid-startup-port',
        'SKILL_MANAGER_PORT must be an integer from 1 to 65535.',
        configPath,
      );
    }
  }

  return {
    port,
    applicationSupportDirectory,
    configPath,
    userDataPath: path.join(applicationSupportDirectory, 'user-data.json'),
    tokenPath: path.join(applicationSupportDirectory, 'auth-token'),
    roots,
    warnings,
  };
};
