import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, realpath, stat } from 'node:fs/promises';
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
}

const withinRoot = (candidate: string, root: string): boolean =>
  candidate === root || candidate.startsWith(`${root}${path.sep}`);

const sourceMetadataFile = (filePath: string): boolean =>
  path.basename(filePath) === 'SKILL.md' ||
  (path.basename(filePath) === 'openai.yaml' &&
    path.basename(path.dirname(filePath)) === 'agents');

const hashFile = async (filePath: string): Promise<string> =>
  createHash('sha256').update(await readFile(filePath)).digest('hex');

export const snapshotSkillSourceFiles = async (
  roots: readonly ScanRootDescriptor[],
): Promise<SourceFileSnapshot> => {
  const files = new Map<string, string>();
  const symlinks = new Map<string, string>();
  const visitedDirectories = new Set<string>();
  let warningCount = 0;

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
    } catch {
      warningCount += 1;
      return;
    }
    if (visitedDirectories.has(resolvedDirectory)) return;
    visitedDirectories.add(resolvedDirectory);

    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      warningCount += 1;
      return;
    }
    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(entryPath, resolvedRoot);
        continue;
      }
      if (entry.isSymbolicLink()) {
        let target: string;
        try {
          target = await realpath(entryPath);
          symlinks.set(entryPath, target);
        } catch {
          symlinks.set(entryPath, '<unavailable>');
          warningCount += 1;
          continue;
        }
        if (!withinRoot(target, resolvedRoot)) {
          warningCount += 1;
          continue;
        }
        try {
          const targetStat = await stat(target);
          if (targetStat.isDirectory()) {
            await walk(entryPath, resolvedRoot);
          } else if (targetStat.isFile() && sourceMetadataFile(entryPath)) {
            files.set(entryPath, await hashFile(entryPath));
          }
        } catch {
          warningCount += 1;
        }
        continue;
      }
      if (!entry.isFile() || !sourceMetadataFile(entryPath)) continue;
      try {
        files.set(entryPath, await hashFile(entryPath));
      } catch {
        warningCount += 1;
      }
    }
  };

  for (const root of roots) {
    const configuredRoot = path.resolve(root.path);
    let resolvedRoot: string;
    try {
      const rootStat = await lstat(configuredRoot);
      resolvedRoot = await realpath(configuredRoot);
      if (rootStat.isSymbolicLink()) {
        symlinks.set(configuredRoot, resolvedRoot);
      }
      if (!(await stat(resolvedRoot)).isDirectory()) {
        warningCount += 1;
        continue;
      }
    } catch {
      warningCount += 1;
      continue;
    }
    await walk(configuredRoot, resolvedRoot);
  }

  return { files, symlinks, warningCount };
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
