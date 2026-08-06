import {
  chmod,
  mkdtemp,
  mkdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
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

    const healthy = snapshot.skills.find(
      (skill) => skill.id === 'healthy-skill',
    );
    const malformed = snapshot.skills.find((skill) =>
      skill.id.startsWith('__synthetic__:invalid:codex:'),
    );
    expect(malformed?.id).toMatch(
      /^__synthetic__:invalid:codex:[0-9a-f]{64}$/,
    );
    expect(healthy?.sources[0]?.healthy).toBe(true);
    expect(malformed).toMatchObject({
      canonicalName: 'malformed',
      sources: [{ kind: 'codex', healthy: false }],
    });
    expect(malformed?.warnings.join(' ')).toMatch(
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
      /^__synthetic__:unnamed:agents:[0-9a-f]{64}$/,
    );
    expect(snapshot.skills.map((skill) => skill.id)[1]).toMatch(
      /^__synthetic__:unnamed:codex:[0-9a-f]{64}$/,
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

  it('never derives authored identity from openai display names', async () => {
    const temporary = await mkdtemp(
      path.join(os.tmpdir(), 'scanner-display-identity-'),
    );
    try {
      const codexRoot = path.join(temporary, 'codex');
      const agentsRoot = path.join(temporary, 'agents');
      for (const [root, displayName] of [
        [codexRoot, 'Codex Display'],
        [agentsRoot, 'Agents Display'],
      ] as const) {
        const directory = path.join(root, 'same');
        await mkdir(path.join(directory, 'agents'), { recursive: true });
        await writeFile(
          path.join(directory, 'SKILL.md'),
          '---\ndescription: Missing canonical name.\n---\n',
        );
        await writeFile(
          path.join(directory, 'agents', 'openai.yaml'),
          `interface:\n  display_name: ${displayName}\n  default_prompt: Use ${displayName}.\n`,
        );
      }

      const snapshot = await scanRoots([
        { kind: 'codex', path: codexRoot },
        { kind: 'agents', path: agentsRoot },
      ]);

      expect(snapshot.skills).toHaveLength(2);
      expect(snapshot.skills.map((skill) => skill.id)).toEqual([
        expect.stringMatching(/^__synthetic__:unnamed:agents:[0-9a-f]{64}$/),
        expect.stringMatching(/^__synthetic__:unnamed:codex:[0-9a-f]{64}$/),
      ]);
      expect(snapshot.skills.map((skill) => skill.title).sort()).toEqual([
        'Agents Display',
        'Codex Display',
      ]);
      expect(
        snapshot.skills.every(
          (skill) =>
            skill.sources.length === 1 &&
            skill.sources[0]?.healthy === false &&
            skill.warnings.some((warning) => /missing.*name/i.test(warning)),
        ),
      ).toBe(true);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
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

  it('generates complete conflict warnings independently of root order', async () => {
    const a = { kind: 'codex', path: fixture('conflict-a') } as const;
    const b = { kind: 'agents', path: fixture('conflict-b') } as const;
    const c = { kind: 'cc-switch', path: fixture('conflict-c') } as const;
    const permutations = [
      [a, b, c],
      [a, c, b],
      [b, a, c],
      [b, c, a],
      [c, a, b],
      [c, b, a],
    ];

    const records = await Promise.all(
      permutations.map(async (roots) => (await scanRoots(roots)).skills[0]),
    );

    for (const record of records.slice(1)) {
      expect(record).toEqual(records[0]);
    }
    const conflictWarnings =
      records[0]?.warnings.filter((warning) =>
        /conflict across sources/i.test(warning),
      ) ?? [];
    expect(conflictWarnings).toHaveLength(4);
    expect(conflictWarnings.join(' ')).toMatch(/canonical name conflict/i);
    expect(conflictWarnings.join(' ')).toContain('Conflict Title A');
    expect(conflictWarnings.join(' ')).toContain('Conflict Title B');
    expect(conflictWarnings.join(' ')).toContain('Conflict Title C');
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

  it('keeps normalized relative-path collisions in a disjoint synthetic namespace', async () => {
    const snapshot = await scanRoots([
      { kind: 'custom', path: fixture('synthetic-collision') },
    ]);

    expect(snapshot.skills).toHaveLength(2);
    expect(snapshot.skills.map((skill) => skill.id)).toEqual([
      expect.stringMatching(/^__synthetic__:unnamed:custom:[0-9a-f]{64}$/),
      expect.stringMatching(/^__synthetic__:unnamed:custom:[0-9a-f]{64}$/),
    ]);
    expect(new Set(snapshot.skills.map((skill) => skill.id)).size).toBe(2);
    expect(snapshot.skills.map((skill) => skill.title).sort()).toEqual([
      'foo-bar',
      'foo_bar',
    ]);
    expect(
      snapshot.skills.every(
        (skill) => !skill.id.includes(fixture('synthetic-collision')),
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

  it.skipIf(process.platform === 'win32')(
    'ignores optional metadata symlinked outside the configured root',
    async () => {
      const temporary = await mkdtemp(
        path.join(os.tmpdir(), 'scanner-metadata-link-'),
      );
      try {
        const root = path.join(temporary, 'root');
        const directory = path.join(root, 'safe-skill');
        const agentsDirectory = path.join(directory, 'agents');
        const outsideMetadata = path.join(temporary, 'outside-openai.yaml');
        await mkdir(agentsDirectory, { recursive: true });
        await writeFile(
          path.join(directory, 'SKILL.md'),
          '---\nname: Safe Skill\ndescription: Safe in-root description.\n---\n',
        );
        await writeFile(
          outsideMetadata,
          'interface:\n  display_name: Escaped Title\n  default_prompt: Escaped prompt.\n',
        );
        await symlink(
          outsideMetadata,
          path.join(agentsDirectory, 'openai.yaml'),
        );

        const snapshot = await scanRoots([{ kind: 'custom', path: root }]);

        expect(snapshot.skills[0]).toMatchObject({
          title: 'Safe Skill',
          description: 'Safe in-root description.',
          prompt: { generated: true },
        });
        expect(snapshot.skills[0]?.sources[0]?.warnings.join(' ')).toMatch(
          /openai\.yaml.*outside|openai\.yaml.*escape/i,
        );
      } finally {
        await rm(temporary, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(process.platform === 'win32')(
    'isolates unreadable subtrees and continues healthy siblings',
    async () => {
      const temporary = await mkdtemp(
        path.join(os.tmpdir(), 'scanner-subtree-'),
      );
      const root = path.join(temporary, 'root');
      const problem = path.join(root, 'a-problem');
      try {
        const healthy = path.join(root, 'z-healthy');
        await mkdir(problem, { recursive: true });
        await mkdir(healthy, { recursive: true });
        await writeFile(
          path.join(healthy, 'SKILL.md'),
          '---\nname: Surviving Skill\ndescription: Healthy sibling.\n---\n',
        );
        await chmod(problem, 0o000);

        const snapshot = await scanRoots([{ kind: 'custom', path: root }]);

        expect(snapshot.skills.map((skill) => skill.id)).toEqual([
          'surviving-skill',
        ]);
        expect(snapshot.roots[0]?.healthy).toBe(false);
        expect(snapshot.roots[0]?.warnings).toContain(
          'a-problem: subtree is unavailable (EACCES).',
        );
        expect(snapshot.roots[0]?.warnings.join(' ')).not.toContain(root);
      } finally {
        await chmod(problem, 0o700).catch(() => undefined);
        await rm(temporary, { recursive: true, force: true });
      }
    },
  );
});
