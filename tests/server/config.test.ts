import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

interface PackageManifest {
  devDependencies: Record<string, string>;
  engines: {
    node: string;
  };
  scripts: {
    check: string;
    start: string;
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
