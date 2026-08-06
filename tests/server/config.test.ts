import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

interface PackageManifest {
  scripts: {
    start: string;
  };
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
