import { readFileSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ConfigurationError,
  loadConfig,
  PRODUCTION_PORT,
} from '../../src/server/config.js';

interface PackageManifest {
  devDependencies: Record<string, string>;
  engines: {
    node: string;
  };
  scripts: {
    build: string;
    check: string;
    start: string;
    'test:e2e': string;
    typecheck?: string;
  };
}

interface PackageLock {
  packages: Record<
    string,
    {
      devDependencies?: Record<string, string>;
      optional?: boolean;
      optionalDependencies?: Record<string, string>;
    }
  >;
}

interface ServerTypeScriptConfig {
  compilerOptions: {
    outDir: string;
    rootDir: string;
  };
}

const readJson = <T>(filePath: string): T =>
  JSON.parse(readFileSync(filePath, 'utf8')) as T;

describe('server build configuration', () => {
  it('emits the server entry at the path used by the start script', () => {
    const packageManifest = readJson<PackageManifest>('package.json');
    const serverConfig = readJson<ServerTypeScriptConfig>('tsconfig.server.json');
    const sourceEntry = 'src/server/index.ts';
    const relativeEntry = path.posix.relative(
      serverConfig.compilerOptions.rootDir,
      sourceEntry,
    );
    const emittedEntry = path.posix
      .join(serverConfig.compilerOptions.outDir, relativeEntry)
      .replace(/\.ts$/, '.js');
    const startEntry = packageManifest.scripts.start.replace(/^node\s+/, '');

    expect(emittedEntry).toBe(startEntry);
  });
});

describe('client build configuration', () => {
  it('loads the future React entry through a Vite module script', () => {
    const indexHtml = readFileSync('index.html', 'utf8');

    expect(indexHtml).toContain(
      '<script type="module" src="/src/client/main.tsx"></script>',
    );
  });
});

describe('project toolchain configuration', () => {
  it('makes standalone E2E self-building and reproducible with Playwright Chromium', () => {
    const packageManifest = readJson<PackageManifest>('package.json');
    const playwrightConfig = readFileSync('playwright.config.ts', 'utf8');

    expect(packageManifest.scripts['test:e2e']).toBe(
      'playwright install chromium && npm run build && playwright test',
    );
    expect(packageManifest.scripts.check).toBe(
      'npm run test && npm run typecheck && npm run test:e2e',
    );
    expect(playwrightConfig).toContain("name: 'chromium'");
    expect(playwrightConfig).not.toMatch(/channel\s*:/);
  });

  it('runs strict root typechecking from the aggregate check', () => {
    const packageManifest = readJson<PackageManifest>('package.json');

    expect(packageManifest.scripts.typecheck).toBe('tsc -p tsconfig.json');
    expect(packageManifest.scripts.check).toContain('npm run typecheck');
  });

  it('targets the supported Node 22 toolchain and Supertest types', () => {
    const packageManifest = readJson<PackageManifest>('package.json');

    expect(packageManifest.engines.node).toBe('>=22.12.0');
    expect(packageManifest.devDependencies['@types/node']).toMatch(/^\^22\./);
    expect(packageManifest.devDependencies).toHaveProperty('@types/supertest');
  });

  it('keeps Rollup native binaries optional and platform-portable', () => {
    const packageManifest = readJson<PackageManifest>('package.json');
    const packageLock = readJson<PackageLock>('package-lock.json');
    const nativePackage = '@rollup/rollup-darwin-arm64';

    expect(packageManifest.devDependencies).not.toHaveProperty(nativePackage);
    expect(packageLock.packages['']?.devDependencies).not.toHaveProperty(
      nativePackage,
    );
    expect(
      packageLock.packages['node_modules/rollup']?.optionalDependencies,
    ).toHaveProperty(nativePackage);
    expect(
      packageLock.packages[`node_modules/${nativePackage}`]?.optional,
    ).toBe(true);
  });
});

describe('loadConfig', () => {
  it('applies explicit startup environment overrides without changing defaults', async () => {
    const applicationSupportDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-manager-config-default-'),
    );
    const dataDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-manager-config-data-'),
    );
    const firstRoot = path.join(applicationSupportDirectory, 'codex-skills');
    const secondRoot = path.join(applicationSupportDirectory, 'agent-skills');

    const config = await loadConfig({
      applicationSupportDirectory,
      environment: {
        SKILL_MANAGER_ROOTS: JSON.stringify([
          { kind: 'codex', path: firstRoot },
          { kind: 'agents', path: secondRoot },
        ]),
        SKILL_MANAGER_DATA_DIR: dataDirectory,
        SKILL_MANAGER_PORT: '43128',
      },
    });

    expect(config).toMatchObject({
      port: 43128,
      applicationSupportDirectory: dataDirectory,
      configPath: path.join(dataDirectory, 'config.json'),
      userDataPath: path.join(dataDirectory, 'user-data.json'),
      tokenPath: path.join(dataDirectory, 'auth-token'),
      roots: [
        { kind: 'codex', path: firstRoot },
        { kind: 'agents', path: secondRoot },
      ],
    });
  });

  it.each([
    ['roots JSON', { SKILL_MANAGER_ROOTS: '{' }, 'invalid-startup-roots'],
    ['roots array', { SKILL_MANAGER_ROOTS: '{}' }, 'invalid-startup-roots'],
    [
      'root path',
      { SKILL_MANAGER_ROOTS: '[{"kind":"custom","path":"relative"}]' },
      'invalid-startup-roots',
    ],
    [
      'root kind',
      { SKILL_MANAGER_ROOTS: '[{"kind":"unknown","path":"/tmp"}]' },
      'invalid-startup-roots',
    ],
    ['data path', { SKILL_MANAGER_DATA_DIR: 'relative' }, 'invalid-startup-data-dir'],
    ['port text', { SKILL_MANAGER_PORT: '43128.5' }, 'invalid-startup-port'],
    ['port range', { SKILL_MANAGER_PORT: '70000' }, 'invalid-startup-port'],
  ])('rejects an invalid startup %s override', async (_label, environment, code) => {
    await expect(loadConfig({ environment })).rejects.toMatchObject({
      name: 'ConfigurationError',
      code,
    });
  });

  it('uses home-relative default roots when config.json is missing', async () => {
    const applicationSupportDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-manager-config-'),
    );
    const homeDirectory = path.join(
      path.parse(applicationSupportDirectory).root,
      'Users',
      'example',
    );

    const config = await loadConfig({
      homeDirectory,
      applicationSupportDirectory,
    });

    expect(PRODUCTION_PORT).toBe(43127);
    expect(config.port).toBe(43127);
    expect(config.configPath).toBe(
      path.join(applicationSupportDirectory, 'config.json'),
    );
    expect(config.roots).toEqual([
      { kind: 'codex', path: path.join(homeDirectory, '.codex/skills') },
      { kind: 'agents', path: path.join(homeDirectory, '.agents/skills') },
      {
        kind: 'cc-switch',
        path: path.join(homeDirectory, '.cc-switch/skills'),
      },
      {
        kind: 'plugin',
        path: path.join(homeDirectory, '.codex/plugins/cache'),
      },
      {
        kind: 'workbuddy',
        path: path.join(homeDirectory, '.workbuddy/skills'),
      },
      { kind: 'claude', path: path.join(homeDirectory, '.claude/skills') },
    ]);
    expect(config.warnings).toEqual([]);
  });

  it('disables default roots and appends absolute custom roots', async () => {
    const applicationSupportDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-manager-config-'),
    );
    const customRoot = path.join(applicationSupportDirectory, 'custom-skills');
    await writeFile(
      path.join(applicationSupportDirectory, 'config.json'),
      JSON.stringify({
        version: 1,
        defaultRoots: { agents: false },
        roots: [{ kind: 'custom', path: customRoot }],
      }),
    );

    const config = await loadConfig({ applicationSupportDirectory });

    expect(config.roots.map((root) => root.kind)).toEqual([
      'codex',
      'cc-switch',
      'plugin',
      'workbuddy',
      'claude',
      'custom',
    ]);
    expect(config.roots.at(-1)).toEqual({
      kind: 'custom',
      path: customRoot,
    });
    expect(config.warnings).toEqual([]);
  });

  it('rejects invalid JSON with a typed configuration error', async () => {
    const applicationSupportDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-manager-config-'),
    );
    const configPath = path.join(applicationSupportDirectory, 'config.json');
    await writeFile(configPath, '{not json');

    await expect(
      loadConfig({ applicationSupportDirectory }),
    ).rejects.toMatchObject({
      name: 'ConfigurationError',
      code: 'invalid-json',
      configPath,
    } satisfies Partial<ConfigurationError>);
  });

  it('rejects unsupported configuration versions', async () => {
    const applicationSupportDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-manager-config-'),
    );
    const configPath = path.join(applicationSupportDirectory, 'config.json');
    await writeFile(configPath, JSON.stringify({ version: 2 }));

    await expect(
      loadConfig({ applicationSupportDirectory }),
    ).rejects.toMatchObject({
      name: 'ConfigurationError',
      code: 'unsupported-version',
      configPath,
    } satisfies Partial<ConfigurationError>);
  });

  it('skips malformed, relative, invalid-kind, and duplicate custom roots with warnings', async () => {
    const applicationSupportDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-manager-config-'),
    );
    const homeDirectory = path.join(applicationSupportDirectory, 'home');
    const customRoot = path.join(applicationSupportDirectory, 'custom');
    await writeFile(
      path.join(applicationSupportDirectory, 'config.json'),
      JSON.stringify({
        version: 1,
        roots: [
          null,
          { kind: 'codex', path: path.join(applicationSupportDirectory, 'x') },
          { kind: 'custom', path: 'relative/skills' },
          { kind: 'custom', path: 42 },
          { kind: 'custom', path: customRoot },
          { kind: 'custom', path: path.join(customRoot, '..', 'custom') },
          { kind: 'custom', path: path.join(homeDirectory, '.codex/skills') },
        ],
      }),
    );

    const config = await loadConfig({
      homeDirectory,
      applicationSupportDirectory,
    });

    expect(config.roots.filter((root) => root.kind === 'custom')).toEqual([
      { kind: 'custom', path: customRoot },
    ]);
    expect(config.warnings.map((warning) => warning.code)).toEqual([
      'invalid-root-entry',
      'invalid-root-kind',
      'relative-root',
      'invalid-root-path',
      'duplicate-root',
      'duplicate-root',
    ]);
  });

  it('warns for unknown or non-boolean default root controls', async () => {
    const applicationSupportDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'skill-manager-config-'),
    );
    await writeFile(
      path.join(applicationSupportDirectory, 'config.json'),
      JSON.stringify({
        version: 1,
        defaultRoots: {
          agents: false,
          plugin: 'off',
          custom: false,
        },
      }),
    );

    const config = await loadConfig({ applicationSupportDirectory });

    expect(config.roots.map((root) => root.kind)).toEqual([
      'codex',
      'cc-switch',
      'plugin',
      'workbuddy',
      'claude',
    ]);
    expect(config.warnings.map((warning) => warning.code)).toEqual([
      'invalid-default-root',
      'invalid-default-root',
    ]);
  });
});
