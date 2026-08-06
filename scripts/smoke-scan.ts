import { createHash } from 'node:crypto';
import {
  lstat,
  readFile,
  readdir,
  readlink,
  realpath,
  stat,
} from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { loadConfig } from '../src/server/config.js';
import {
  scanRoots,
  type ScanRootDescriptor,
} from '../src/server/scanner.js';

export interface SourceFileSnapshot {
  files: Map<string, string>;
  symlinks: Map<string, string>;
  warningCount: number;
  coverageComplete: boolean;
  errors: string[];
}

const withinRoot = (candidate: string, root: string): boolean =>
  candidate === root || candidate.startsWith(`${root}${path.sep}`);

const sourceMetadataFile = (filePath: string): boolean =>
  path.basename(filePath) === 'SKILL.md' ||
  (path.basename(filePath) === 'openai.yaml' &&
    path.basename(path.dirname(filePath)) === 'agents');

const hashFile = async (filePath: string): Promise<string> =>
  createHash('sha256').update(await readFile(filePath)).digest('hex');

const errorCode = (error: unknown): string =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  typeof error.code === 'string'
    ? error.code
    : 'UNKNOWN';

export const snapshotSkillSourceFiles = async (
  roots: readonly ScanRootDescriptor[],
): Promise<SourceFileSnapshot> => {
  const files = new Map<string, string>();
  const symlinks = new Map<string, string>();
  const visitedDirectories = new Set<string>();
  const errors: string[] = [];
  let warningCount = 0;

  const warn = (): void => {
    warningCount += 1;
  };
  const coverageError = (scope: string, error: unknown): void => {
    warningCount += 1;
    errors.push(`${scope} (${errorCode(error)})`);
  };

  const walk = async (
    directory: string,
    resolvedRoot: string,
  ): Promise<void> => {
    let resolvedDirectory: string;
    try {
      resolvedDirectory = await realpath(directory);
      if (!withinRoot(resolvedDirectory, resolvedRoot)) {
        warningCount += 1;
        return;
      }
    } catch (error) {
      coverageError(`Unable to resolve discovered subtree ${directory}`, error);
      return;
    }
    if (visitedDirectories.has(resolvedDirectory)) return;
    visitedDirectories.add(resolvedDirectory);

    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      coverageError(`Unable to read discovered subtree ${directory}`, error);
      return;
    }
    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(entryPath, resolvedRoot);
        continue;
      }
      if (entry.isSymbolicLink()) {
        try {
          symlinks.set(entryPath, await readlink(entryPath));
        } catch (error) {
          coverageError(`Unable to read symlink ${entryPath}`, error);
          continue;
        }
        let target: string;
        try {
          target = await realpath(entryPath);
        } catch (error) {
          coverageError(`Unable to resolve symlink ${entryPath}`, error);
          continue;
        }
        if (!withinRoot(target, resolvedRoot)) {
          warn();
          continue;
        }
        try {
          const targetStat = await stat(target);
          if (targetStat.isDirectory()) {
            await walk(entryPath, resolvedRoot);
          } else if (targetStat.isFile() && sourceMetadataFile(entryPath)) {
            files.set(entryPath, await hashFile(entryPath));
          }
        } catch (error) {
          coverageError(`Unable to inspect symlink target ${entryPath}`, error);
        }
        continue;
      }
      if (!entry.isFile() || !sourceMetadataFile(entryPath)) continue;
      try {
        files.set(entryPath, await hashFile(entryPath));
      } catch (error) {
        coverageError(`Unable to hash source metadata ${entryPath}`, error);
      }
    }
  };

  for (const root of roots) {
    const configuredRoot = path.resolve(root.path);
    let resolvedRoot: string;
    let rootStat;
    try {
      rootStat = await lstat(configuredRoot);
    } catch (error) {
      if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') {
        warn();
      } else {
        coverageError(
          `Unable to inspect configured root ${configuredRoot}`,
          error,
        );
      }
      continue;
    }
    if (rootStat.isSymbolicLink()) {
      try {
        symlinks.set(configuredRoot, await readlink(configuredRoot));
      } catch (error) {
        coverageError(`Unable to read root symlink ${configuredRoot}`, error);
        continue;
      }
    }
    try {
      resolvedRoot = await realpath(configuredRoot);
      if (!(await stat(resolvedRoot)).isDirectory()) {
        warn();
        continue;
      }
    } catch (error) {
      coverageError(
        `Unable to resolve configured root ${configuredRoot}`,
        error,
      );
      continue;
    }
    await walk(configuredRoot, resolvedRoot);
  }

  return {
    files,
    symlinks,
    warningCount,
    coverageComplete: errors.length === 0,
    errors,
  };
};

const mapsEqual = (
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): boolean =>
  before.size === after.size &&
  [...before].every(([key, value]) => after.get(key) === value);

export const assertSourceSnapshotUnchanged = (
  before: SourceFileSnapshot,
  after: SourceFileSnapshot,
): void => {
  if (!before.coverageComplete || !after.coverageComplete) {
    throw new Error(
      `Skill source coverage incomplete (before=${before.errors.length}, after=${after.errors.length}).`,
    );
  }
  if (
    before.warningCount !== after.warningCount ||
    before.coverageComplete !== after.coverageComplete ||
    before.errors.length !== after.errors.length ||
    before.errors.some((error, index) => after.errors[index] !== error)
  ) {
    throw new Error('Skill source snapshot state changed during smoke scan.');
  }
  if (
    !mapsEqual(before.files, after.files) ||
    !mapsEqual(before.symlinks, after.symlinks)
  ) {
    throw new Error('Skill source files changed during smoke scan.');
  }
};

interface SourceAggregate {
  roots: number;
  skills: number;
  warnings: number;
}

export const formatSmokeSummary = (
  sourceCounts: ReadonlyMap<string, SourceAggregate>,
  duplicateCount: number,
  warningCount: number,
): string[] => [
  ...[...sourceCounts]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(
      ([kind, count]) =>
        `${kind}: roots=${count.roots} skills=${count.skills} warnings=${count.warnings}`,
    ),
  `duplicates=${duplicateCount}`,
  `warnings=${warningCount}`,
  'Skill source files unchanged',
];

export const runSmokeScan = async (): Promise<void> => {
  const config = await loadConfig();
  const before = await snapshotSkillSourceFiles(config.roots);
  const scan = await scanRoots(config.roots);
  const after = await snapshotSkillSourceFiles(config.roots);
  assertSourceSnapshotUnchanged(before, after);

  const sourceCounts = new Map<string, SourceAggregate>();
  for (const root of scan.roots) {
    const count = sourceCounts.get(root.kind) ?? {
      roots: 0,
      skills: 0,
      warnings: 0,
    };
    count.roots += 1;
    count.skills += root.skillIds.length;
    count.warnings += root.warnings.length;
    sourceCounts.set(root.kind, count);
  }
  const lines = formatSmokeSummary(
    sourceCounts,
    scan.skills.filter((skill) => skill.sources.length > 1).length,
    config.warnings.length +
      scan.warnings.length +
      before.warningCount +
      after.warningCount,
  );
  for (const line of lines) {
    console.log(line);
  }
};

const startedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (startedDirectly) {
  void runSmokeScan().catch(() => {
    console.error('Smoke scan failed.');
    process.exitCode = 1;
  });
}
