import {
  chmod,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { parse } from 'yaml';
import { afterEach, describe, expect, it } from 'vitest';

import {
  installSkillFromGitHub,
  generateChineseMetadata,
  parseGitHubSkillUrl,
  SkillInstallError,
  type GitHubSkillLocation,
} from '../../src/server/installer.js';

const temporaryDirectories: string[] = [];

const temporaryDirectory = async (prefix: string): Promise<string> => {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
};

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

interface SkillFixtureOptions {
  description?: string;
  metadata?: string;
  name?: string;
}

const writeSkill = async (
  repository: string,
  relativeDirectory: string,
  options: SkillFixtureOptions = {},
): Promise<string> => {
  const directory = path.join(repository, relativeDirectory);
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, 'SKILL.md'),
    [
      '---',
      `name: ${options.name ?? 'sample-skill'}`,
      `description: ${options.description ?? 'Helps with sample work.'}`,
      '---',
      '',
      '# Sample Skill',
      '',
    ].join('\n'),
  );
  if (options.metadata !== undefined) {
    await mkdir(path.join(directory, 'agents'), { recursive: true });
    await writeFile(
      path.join(directory, 'agents', 'openai.yaml'),
      options.metadata,
    );
  }
  return directory;
};

const cloneFrom = (repository: string) =>
  async (_location: GitHubSkillLocation, destination: string): Promise<void> => {
    await cp(repository, destination, { recursive: true });
  };

const chineseMetadata = async () => ({
  displayName: '示例技能',
  shortDescription: '帮助你快速完成示例任务，并保留原有技能的行为和配置。',
});

describe('parseGitHubSkillUrl', () => {
  it.each([
    'github.com/owner/repository',
    'https://github.com/owner/repository',
    'https://github.com/owner/repository.git/',
  ])('accepts a GitHub repository address: %s', (url) => {
    expect(parseGitHubSkillUrl(url)).toEqual({
      owner: 'owner',
      repository: 'repository',
      cloneUrl: 'https://github.com/owner/repository.git',
    });
  });

  it('parses a tree URL as a ref plus a specific Skill directory', () => {
    expect(
      parseGitHubSkillUrl(
        'https://github.com/owner/repository/tree/main/skills/example-skill',
      ),
    ).toEqual({
      owner: 'owner',
      repository: 'repository',
      cloneUrl: 'https://github.com/owner/repository.git',
      ref: 'main',
      skillPath: 'skills/example-skill',
    });
  });

  it.each([
    'https://gitlab.com/owner/repository',
    'https://github.com/owner',
    'https://user@github.com/owner/repository',
    'https://github.com/owner/repository/tree/main/../secret',
  ])('rejects an unsupported or unsafe address: %s', (url) => {
    expect(() => parseGitHubSkillUrl(url)).toThrowError(
      expect.objectContaining({ code: 'INVALID_GITHUB_URL' }),
    );
  });
});

describe('installSkillFromGitHub', () => {
  it('installs a root Skill into cc-switch and links Codex to it', async () => {
    const home = await temporaryDirectory('skill-installer-home-');
    const repository = await temporaryDirectory('skill-installer-repo-');
    await writeSkill(repository, '.', {
      name: 'root-skill',
      metadata: [
        'interface:',
        '  display_name: Root Skill',
        '  short_description: Helps with root tasks.',
        '  default_prompt: Use $root-skill for this task.',
        'policy:',
        '  allow_implicit_invocation: false',
        'dependencies:',
        '  tools:',
        '    - type: network',
        '',
      ].join('\n'),
    });

    const installed = await installSkillFromGitHub(
      {
        url: 'github.com/owner/repository',
        installedCanonicalNames: [],
      },
      {
        homeDirectory: home,
        cloneRepository: cloneFrom(repository),
        localizeMetadata: chineseMetadata,
      },
    );

    const target = path.join(home, '.cc-switch', 'skills', 'root-skill');
    const codexLink = path.join(home, '.codex', 'skills', 'root-skill');
    const metadata = parse(
      await readFile(path.join(target, 'agents', 'openai.yaml'), 'utf8'),
    ) as Record<string, unknown>;
    expect(installed).toEqual({ canonicalName: 'root-skill' });
    expect(await readlink(codexLink)).toBe(target);
    expect((await lstat(codexLink)).isSymbolicLink()).toBe(true);
    expect(metadata).toMatchObject({
      interface: {
        display_name: '示例技能',
        short_description:
          '帮助你快速完成示例任务，并保留原有技能的行为和配置。',
        default_prompt: 'Use $root-skill for this task.',
      },
      policy: { allow_implicit_invocation: false },
      dependencies: { tools: [{ type: 'network' }] },
    });
  });

  it('creates Chinese metadata and a Skill-referencing prompt when openai.yaml is absent', async () => {
    const home = await temporaryDirectory('skill-installer-home-');
    const repository = await temporaryDirectory('skill-installer-repo-');
    await writeSkill(repository, '.', { name: 'new-skill' });

    await installSkillFromGitHub(
      {
        url: 'https://github.com/owner/repository',
        installedCanonicalNames: [],
      },
      {
        homeDirectory: home,
        cloneRepository: cloneFrom(repository),
        localizeMetadata: chineseMetadata,
      },
    );

    const source = await readFile(
      path.join(
        home,
        '.cc-switch',
        'skills',
        'new-skill',
        'agents',
        'openai.yaml',
      ),
      'utf8',
    );
    const metadata = parse(source) as {
      interface: Record<string, string>;
    };
    expect(metadata.interface.display_name).toBe('示例技能');
    expect(metadata.interface.short_description).toContain('示例任务');
    expect(metadata.interface.default_prompt).toContain('$new-skill');
  });

  it('keeps existing Chinese display fields without calling the localizer', async () => {
    const home = await temporaryDirectory('skill-installer-home-');
    const repository = await temporaryDirectory('skill-installer-repo-');
    await writeSkill(repository, '.', {
      name: 'localized-skill',
      metadata: [
        'interface:',
        '  display_name: 已有中文标题',
        '  short_description: 已有中文一句话介绍，安装时不应重新生成。',
        '  default_prompt: Use $localized-skill.',
        '',
      ].join('\n'),
    });
    let localizerCalled = false;

    await installSkillFromGitHub(
      {
        url: 'github.com/owner/repository',
        installedCanonicalNames: [],
      },
      {
        homeDirectory: home,
        cloneRepository: cloneFrom(repository),
        localizeMetadata: async () => {
          localizerCalled = true;
          return chineseMetadata();
        },
      },
    );

    expect(localizerCalled).toBe(false);
  });

  it('installs only the Skill selected by a tree URL', async () => {
    const home = await temporaryDirectory('skill-installer-home-');
    const repository = await temporaryDirectory('skill-installer-repo-');
    await writeSkill(repository, 'skills/alpha', { name: 'alpha' });
    await writeSkill(repository, 'skills/beta', { name: 'beta' });

    const installed = await installSkillFromGitHub(
      {
        url: 'https://github.com/owner/repository/tree/main/skills/beta',
        installedCanonicalNames: [],
      },
      {
        homeDirectory: home,
        cloneRepository: cloneFrom(repository),
        localizeMetadata: chineseMetadata,
      },
    );

    expect(installed).toEqual({ canonicalName: 'beta' });
    await expect(
      lstat(path.join(home, '.cc-switch', 'skills', 'alpha')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects an ambiguous repository containing multiple Skills', async () => {
    const home = await temporaryDirectory('skill-installer-home-');
    const repository = await temporaryDirectory('skill-installer-repo-');
    await writeSkill(repository, 'skills/alpha', { name: 'alpha' });
    await writeSkill(repository, 'skills/beta', { name: 'beta' });

    await expect(
      installSkillFromGitHub(
        {
          url: 'github.com/owner/repository',
          installedCanonicalNames: [],
        },
        {
          homeDirectory: home,
          cloneRepository: cloneFrom(repository),
          localizeMetadata: chineseMetadata,
        },
      ),
    ).rejects.toMatchObject({ code: 'MULTIPLE_SKILLS_FOUND' });
  });

  it('rejects an invalid frontmatter Skill name', async () => {
    const home = await temporaryDirectory('skill-installer-home-');
    const repository = await temporaryDirectory('skill-installer-repo-');
    await writeSkill(repository, '.', { name: '../unsafe' });

    await expect(
      installSkillFromGitHub(
        {
          url: 'github.com/owner/repository',
          installedCanonicalNames: [],
        },
        {
          homeDirectory: home,
          cloneRepository: cloneFrom(repository),
          localizeMetadata: chineseMetadata,
        },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_SKILL' });
  });

  it('reports an already installed canonical Skill before writing files', async () => {
    const home = await temporaryDirectory('skill-installer-home-');
    const repository = await temporaryDirectory('skill-installer-repo-');
    await writeSkill(repository, '.', { name: 'sample-skill' });

    await expect(
      installSkillFromGitHub(
        {
          url: 'github.com/owner/repository',
          installedCanonicalNames: ['Sample Skill'],
        },
        {
          homeDirectory: home,
          cloneRepository: cloneFrom(repository),
          localizeMetadata: chineseMetadata,
        },
      ),
    ).rejects.toMatchObject({ code: 'SKILL_ALREADY_INSTALLED' });
    await expect(
      lstat(path.join(home, '.cc-switch', 'skills', 'sample-skill')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects a Skill containing a symlink that escapes its directory', async () => {
    const home = await temporaryDirectory('skill-installer-home-');
    const repository = await temporaryDirectory('skill-installer-repo-');
    const outsideDirectory = await temporaryDirectory('skill-installer-outside-');
    const skill = await writeSkill(repository, '.', { name: 'unsafe-link' });
    const outside = path.join(outsideDirectory, 'outside-secret.txt');
    await writeFile(outside, 'secret');
    await symlink(outside, path.join(skill, 'secret-link'));

    await expect(
      installSkillFromGitHub(
        {
          url: 'github.com/owner/repository',
          installedCanonicalNames: [],
        },
        {
          homeDirectory: home,
          cloneRepository: cloneFrom(repository),
          localizeMetadata: chineseMetadata,
        },
      ),
    ).rejects.toMatchObject({ code: 'UNSAFE_SKILL' });
  });

  it('removes the published Skill when creating the Codex link fails', async () => {
    const home = await temporaryDirectory('skill-installer-home-');
    const repository = await temporaryDirectory('skill-installer-repo-');
    await writeSkill(repository, '.', { name: 'rollback-skill' });
    await mkdir(path.join(home, '.codex'), { recursive: true });
    await writeFile(path.join(home, '.codex', 'skills'), 'blocks directory');

    await expect(
      installSkillFromGitHub(
        {
          url: 'github.com/owner/repository',
          installedCanonicalNames: [],
        },
        {
          homeDirectory: home,
          cloneRepository: cloneFrom(repository),
          localizeMetadata: chineseMetadata,
        },
      ),
    ).rejects.toBeInstanceOf(SkillInstallError);
    await expect(
      lstat(path.join(home, '.cc-switch', 'skills', 'rollback-skill')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('generateChineseMetadata', () => {
  it('closes stdin so non-interactive Codex execution can finish', async () => {
    const directory = await temporaryDirectory('skill-localizer-stdin-');
    const executable = path.join(directory, 'stdin-codex');
    await writeFile(
      executable,
      [
        '#!/bin/sh',
        'output=""',
        'while [ "$#" -gt 0 ]; do',
        '  if [ "$1" = "--output-last-message" ]; then',
        '    shift',
        '    output="$1"',
        '  fi',
        '  shift',
        'done',
        'cat >/dev/null',
        "printf '%s' '{\"display_name\":\"照片整理\",\"short_description\":\"帮助你把参考照片整理成简洁清晰且便于回顾的视觉记忆板。\"}' > \"$output\"",
        '',
      ].join('\n'),
    );
    await chmod(executable, 0o700);

    await expect(
      generateChineseMetadata(
        {
          canonicalName: 'photo-organizer',
          description: 'Organizes reference photos into a visual memory board.',
        },
        { codexBinary: executable, timeoutMs: 2_000 },
      ),
    ).resolves.toEqual({
      displayName: '照片整理',
      shortDescription:
        '帮助你把参考照片整理成简洁清晰且便于回顾的视觉记忆板。',
    });
  });

  it('stops a Codex invocation that exceeds its timeout', async () => {
    const directory = await temporaryDirectory('skill-localizer-timeout-');
    const executable = path.join(directory, 'slow-codex');
    await writeFile(executable, '#!/bin/sh\nsleep 2\n');
    await chmod(executable, 0o700);
    const startedAt = Date.now();

    await expect(
      generateChineseMetadata(
        {
          canonicalName: 'slow-skill',
          description: 'A test Skill that simulates a slow localization call.',
        },
        { codexBinary: executable, timeoutMs: 50 },
      ),
    ).rejects.toBeDefined();

    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });
});
