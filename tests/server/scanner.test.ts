import { mkdtemp, mkdir, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { scanRoots } from '../../src/server/scanner.js';

const fixture = (name: string): string =>
  path.resolve('tests/fixtures/scan', name);

describe('scanRoots', () => {
  it('merges the same canonical name across codex and cc-switch roots', async () => {
    const snapshot = await scanRoots([
      { kind: 'codex', path: fixture('codex') },
      { kind: 'cc-switch', path: fixture('cc-switch') },
    ]);

    expect(snapshot.skills).toHaveLength(1);
    expect(snapshot.skills[0]).toMatchObject({
      id: 'shared-skill',
      canonicalName: 'Shared Skill',
      favorite: false,
      categoryId: null,
      note: '',
    });
    expect(snapshot.skills[0]?.sources.map((source) => source.kind)).toEqual([
      'cc-switch',
      'codex',
    ]);
  });

  it('keeps healthy siblings visible when one Skill is malformed', async () => {
    const snapshot = await scanRoots([
      { kind: 'codex', path: fixture('mixed') },
    ]);

    expect(snapshot.skills.map((skill) => skill.id)[0]).toBe('healthy-skill');
    expect(snapshot.skills.map((skill) => skill.id)[1]).toMatch(
      /^invalid:codex:malformed:[0-9a-f]{10}$/,
    );
    expect(snapshot.skills[0]?.sources[0]?.healthy).toBe(true);
    expect(snapshot.skills[1]).toMatchObject({
      canonicalName: 'malformed',
      sources: [{ kind: 'codex', healthy: false }],
    });
    expect(snapshot.skills[1]?.warnings.join(' ')).toMatch(
      /invalid.*frontmatter/i,
    );
    expect(snapshot.roots[0]).toMatchObject({ healthy: false });
    expect(snapshot.roots[0]?.warnings.join(' ')).toMatch(
      /malformed.*invalid.*frontmatter/i,
    );
  });

  it('reports a missing root without failing the full scan', async () => {
    const missing = fixture('does-not-exist');

    const snapshot = await scanRoots([{ kind: 'agents', path: missing }]);

    expect(snapshot.skills).toEqual([]);
    expect(snapshot.roots).toEqual([
      expect.objectContaining({
        kind: 'agents',
        root: missing,
        healthy: false,
        skillIds: [],
      }),
    ]);
    expect(snapshot.roots[0]?.warnings.join(' ')).toMatch(/unavailable/i);
  });

  it('discovers nested Skills without counting bundled Skill resources', async () => {
    const snapshot = await scanRoots([
      { kind: 'custom', path: fixture('nested') },
    ]);

    expect(snapshot.skills.map((skill) => skill.id)).toEqual(['top-level']);
    expect(snapshot.skills[0]?.sources[0]?.path).toBe(
      path.join(fixture('nested/group/top-level'), 'SKILL.md'),
    );
  });

  it('classifies plugin-cache sources with hierarchy metadata', async () => {
    const snapshot = await scanRoots([
      { kind: 'plugin', path: fixture('plugin-cache') },
    ]);

    expect(snapshot.skills).toHaveLength(1);
    expect(snapshot.skills[0]?.sources[0]).toMatchObject({
      kind: 'plugin',
      plugin: {
        marketplace: 'openai-api-curated',
        name: 'figma',
        version: '11c74d6b',
      },
    });
  });

  it('retains plugin provenance when plugin Skill metadata is malformed', async () => {
    const snapshot = await scanRoots([
      { kind: 'plugin', path: fixture('plugin-cache-malformed') },
    ]);

    expect(snapshot.skills).toHaveLength(1);
    expect(snapshot.skills[0]?.sources[0]).toMatchObject({
      kind: 'plugin',
      healthy: false,
      plugin: {
        marketplace: 'community',
        name: 'example-plugin',
        version: '2.4.0',
      },
    });
  });

  it.skipIf(process.platform === 'win32')(
    'skips symlinks that escape the configured root',
    async () => {
      const temporary = await mkdtemp(path.join(os.tmpdir(), 'scanner-link-'));
      const root = path.join(temporary, 'root');
      const outside = path.join(temporary, 'outside', 'external-skill');
      await mkdir(root, { recursive: true });
      await mkdir(outside, { recursive: true });
      await writeFile(
        path.join(outside, 'SKILL.md'),
        '---\nname: External Skill\ndescription: Must not be scanned.\n---\n',
      );
      await symlink(outside, path.join(root, 'escaped-link'));

      const snapshot = await scanRoots([{ kind: 'custom', path: root }]);

      expect(snapshot.skills).toEqual([]);
      expect(snapshot.roots[0]).toMatchObject({ healthy: false });
      expect(snapshot.roots[0]?.warnings.join(' ')).toMatch(
        /escaped-link.*outside|escaped-link.*escape/i,
      );
    },
  );

  it('keeps missing-name fallbacks separate across sources', async () => {
    const snapshot = await scanRoots([
      { kind: 'codex', path: fixture('missing-name-codex') },
      { kind: 'agents', path: fixture('missing-name-agents') },
    ]);

    expect(snapshot.skills.map((skill) => skill.id)[0]).toMatch(
      /^unnamed:agents:unnamed:[0-9a-f]{10}$/,
    );
    expect(snapshot.skills.map((skill) => skill.id)[1]).toMatch(
      /^unnamed:codex:unnamed:[0-9a-f]{10}$/,
    );
    expect(
      snapshot.skills.every(
        (skill) =>
          skill.sources.length === 1 &&
          skill.sources[0]?.healthy === false &&
          skill.warnings.some((warning) => /missing.*name/i.test(warning)),
      ),
    ).toBe(true);
  });

  it('selects the most complete duplicate metadata and preserves conflicts', async () => {
    const snapshot = await scanRoots([
      { kind: 'codex', path: fixture('quality-low') },
      { kind: 'agents', path: fixture('quality-high') },
    ]);

    expect(snapshot.skills).toHaveLength(1);
    expect(snapshot.skills[0]).toMatchObject({
      title: 'Quality UI',
      description: 'Authored high quality description.',
      prompt: {
        text: 'Use the authored quality prompt.',
        generated: false,
      },
    });
    const warnings = snapshot.skills[0]?.warnings.join(' ') ?? '';
    expect(warnings).toMatch(/title.*conflict/i);
    expect(warnings).toMatch(/description.*conflict/i);
    expect(warnings).toMatch(/prompt.*conflict/i);
  });

  it('selects duplicate display fields independently by provenance', async () => {
    const snapshot = await scanRoots([
      { kind: 'codex', path: fixture('field-ui') },
      { kind: 'agents', path: fixture('field-prompt') },
    ]);

    expect(snapshot.skills[0]).toMatchObject({
      title: 'Hybrid UI Title',
      description: 'Hybrid UI description.',
      prompt: {
        text: 'Keep this authored prompt.',
        generated: false,
      },
    });
    const warnings = snapshot.skills[0]?.warnings.join(' ') ?? '';
    expect(warnings).toMatch(/title.*conflict/i);
    expect(warnings).toMatch(/description.*conflict/i);
    expect(warnings).toMatch(/prompt.*conflict/i);
  });

  it('normalizes Unicode, whitespace, underscores, and repeated hyphens for identity', async () => {
    const snapshot = await scanRoots([
      { kind: 'codex', path: fixture('normalize-a') },
      { kind: 'agents', path: fixture('normalize-b') },
    ]);

    expect(snapshot.skills).toHaveLength(1);
    expect(snapshot.skills[0]?.id).toBe('foo-bar-skill');
    expect(snapshot.skills[0]?.sources).toHaveLength(2);
  });

  it('uses stable source and path tie-breakers independent of root order', async () => {
    const agents = { kind: 'agents', path: fixture('tie-agents') } as const;
    const codex = { kind: 'codex', path: fixture('tie-codex') } as const;

    const forward = await scanRoots([codex, agents]);
    const reverse = await scanRoots([agents, codex]);

    expect(forward.skills).toEqual(reverse.skills);
    expect(forward.skills[0]?.description).toBe(
      'Agents wins the deterministic tie.',
    );
    expect(forward.skills[0]?.sources.map((source) => source.kind)).toEqual([
      'agents',
      'codex',
    ]);
  });

  it('does not merge folder-name fallbacks from two roots of the same kind', async () => {
    const snapshot = await scanRoots([
      { kind: 'custom', path: fixture('missing-name-codex') },
      { kind: 'custom', path: fixture('missing-name-agents') },
    ]);

    expect(snapshot.skills).toHaveLength(2);
    expect(new Set(snapshot.skills.map((skill) => skill.id)).size).toBe(2);
    expect(snapshot.skills.every((skill) => skill.sources.length === 1)).toBe(
      true,
    );
  });

  it('fingerprints every explicit root for same-kind missing-name identities', async () => {
    const roots = [
      { kind: 'codex', path: fixture('missing-name-codex') },
      { kind: 'codex', path: fixture('missing-name-agents') },
    ] as const;

    const forward = await scanRoots([...roots]);
    const reverse = await scanRoots([...roots].reverse());

    expect(forward.skills).toHaveLength(2);
    expect(forward.skills.map((skill) => skill.id)).toEqual(
      reverse.skills.map((skill) => skill.id),
    );
    expect(
      forward.skills.every(
        (skill) =>
          skill.canonicalName === 'unnamed' &&
          skill.title === 'unnamed' &&
          skill.sources.length === 1 &&
          skill.sources[0]?.healthy === false,
      ),
    ).toBe(true);
  });

  it.skipIf(process.platform === 'win32')(
    'does not parse a SKILL.md symlink that escapes the configured root',
    async () => {
      const temporary = await mkdtemp(
        path.join(os.tmpdir(), 'scanner-file-link-'),
      );
      const root = path.join(temporary, 'root');
      const directory = path.join(root, 'linked-skill');
      const outsideFile = path.join(temporary, 'outside-SKILL.md');
      await mkdir(directory, { recursive: true });
      await writeFile(
        outsideFile,
        '---\nname: External File Skill\ndescription: Must not be parsed.\n---\n',
      );
      await symlink(outsideFile, path.join(directory, 'SKILL.md'));

      const snapshot = await scanRoots([{ kind: 'custom', path: root }]);

      expect(snapshot.skills).toEqual([]);
      expect(snapshot.roots[0]?.healthy).toBe(false);
      expect(snapshot.roots[0]?.warnings.join(' ')).toMatch(
        /SKILL\.md.*outside|SKILL\.md.*escape/i,
      );
    },
  );
});
