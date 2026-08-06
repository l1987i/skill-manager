import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertSourceSnapshotUnchanged,
  formatSmokeSummary,
  snapshotSkillSourceFiles,
} from '../../scripts/smoke-scan.js';
import { scanRoots, type ScanRootDescriptor } from '../../src/server/scanner.js';

describe('smoke scan source snapshots', () => {
  it('formats only permitted aggregate output without elapsed timing', () => {
    const lines = formatSmokeSummary(
      new Map([
        ['codex', { roots: 1, skills: 12, warnings: 3 }],
        ['agents', { roots: 1, skills: 2, warnings: 0 }],
      ]),
      4,
      9,
    );

    expect(lines).toEqual([
      'agents: roots=1 skills=2 warnings=0',
      'codex: roots=1 skills=12 warnings=3',
      'duplicates=4',
      'warnings=9',
      'Skill source files unchanged',
    ]);
    expect(lines.join('\n')).not.toMatch(/elapsed|path|note/i);
  });

  it('stays equal after a normal scan and detects a controlled source mutation', async () => {
    const temporary = await mkdtemp(path.join(os.tmpdir(), 'smoke-scan-'));
    const root = path.join(temporary, 'skills');
    const skillDirectory = path.join(root, 'example', 'agents');
    const skillPath = path.join(root, 'example', 'SKILL.md');
    await mkdir(skillDirectory, { recursive: true });
    await writeFile(
      skillPath,
      '---\nname: smoke-example\ndescription: Read-only fixture.\n---\n',
    );
    await writeFile(
      path.join(skillDirectory, 'openai.yaml'),
      'interface:\n  display_name: Smoke Example\n',
    );
    const roots: ScanRootDescriptor[] = [{ kind: 'custom', path: root }];

    const before = await snapshotSkillSourceFiles(roots);
    await scanRoots(roots);
    const unchanged = await snapshotSkillSourceFiles(roots);

    expect(() => assertSourceSnapshotUnchanged(before, unchanged)).not.toThrow();
    expect(unchanged.files.size).toBe(2);

    await writeFile(
      skillPath,
      '---\nname: smoke-example\ndescription: Controlled mutation.\n---\n',
    );
    const changed = await snapshotSkillSourceFiles(roots);

    expect(() => assertSourceSnapshotUnchanged(before, changed)).toThrow(
      /source files changed/i,
    );
  });
});
