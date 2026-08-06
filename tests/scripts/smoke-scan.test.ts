import {
  chmod,
  mkdir,
  mkdtemp,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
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
    expect(unchanged.coverageComplete).toBe(true);
    expect(unchanged.errors).toEqual([]);

    expect(() =>
      assertSourceSnapshotUnchanged(before, {
        ...unchanged,
        warningCount: unchanged.warningCount + 1,
      }),
    ).toThrow(/snapshot state changed/i);

    await writeFile(
      skillPath,
      '---\nname: smoke-example\ndescription: Controlled mutation.\n---\n',
    );
    const changed = await snapshotSkillSourceFiles(roots);

    expect(() => assertSourceSnapshotUnchanged(before, changed)).toThrow(
      /source files changed/i,
    );
  });

  it.skipIf(process.platform === 'win32')(
    'records exact broken symlink identity and fails closed for unreadable candidate metadata',
    async () => {
      const temporary = await mkdtemp(path.join(os.tmpdir(), 'smoke-link-'));
      const root = path.join(temporary, 'skills');
      const candidate = path.join(root, 'candidate');
      const skillPath = path.join(candidate, 'SKILL.md');
      await mkdir(candidate, { recursive: true });
      await symlink('missing-one.md', skillPath);

      const first = await snapshotSkillSourceFiles([
        { kind: 'custom', path: root },
      ]);

      expect(first.coverageComplete).toBe(false);
      expect(first.errors.length).toBeGreaterThan(0);
      expect(first.symlinks.get(skillPath)).toBe('missing-one.md');
      expect(() => assertSourceSnapshotUnchanged(first, first)).toThrow(
        /coverage incomplete/i,
      );

      await unlink(skillPath);
      await symlink('missing-two.md', skillPath);
      const second = await snapshotSkillSourceFiles([
        { kind: 'custom', path: root },
      ]);
      expect(second.symlinks.get(skillPath)).toBe('missing-two.md');
    },
  );

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'fails closed when a discovered subtree cannot be read',
    async () => {
      const temporary = await mkdtemp(path.join(os.tmpdir(), 'smoke-tree-'));
      const root = path.join(temporary, 'skills');
      const unreadable = path.join(root, 'unreadable');
      await mkdir(unreadable, { recursive: true });
      await writeFile(
        path.join(unreadable, 'SKILL.md'),
        '---\nname: hidden\ndescription: Must not be omitted.\n---\n',
      );
      await chmod(unreadable, 0o000);

      try {
        const snapshot = await snapshotSkillSourceFiles([
          { kind: 'custom', path: root },
        ]);
        expect(snapshot.coverageComplete).toBe(false);
        expect(snapshot.errors.length).toBeGreaterThan(0);
        expect(() => assertSourceSnapshotUnchanged(snapshot, snapshot)).toThrow(
          /coverage incomplete/i,
        );
      } finally {
        await chmod(unreadable, 0o700);
      }
    },
  );
});
