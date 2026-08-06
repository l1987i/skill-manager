import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  parseSkillDirectory,
  SkillMetadataError,
  suggestedPrompt,
} from '../../src/server/metadata.js';

const fixture = (name: string): string =>
  path.resolve('tests/fixtures/metadata', name);

describe('parseSkillDirectory', () => {
  it('prefers complete authored UI metadata from openai.yaml', async () => {
    const parsed = await parseSkillDirectory(fixture('healthy'));

    expect(parsed).toMatchObject({
      canonicalName: 'healthy-skill',
      title: '产品想法梳理',
      description: '把模糊的产品想法梳理成清晰方案',
      prompt: {
        text: '帮我梳理这个产品想法',
        generated: false,
      },
    });
    expect(parsed.provenance).toMatchObject({
      title: 'openai',
      description: 'openai',
      prompt: 'openai',
      openAiUiCompleteness: 3,
    });
    expect(parsed.warnings).toEqual([]);
  });

  it('generates a safe prompt when optional UI metadata is absent', async () => {
    const parsed = await parseSkillDirectory(fixture('fallback'));

    expect(parsed.title).toBe('fallback-skill');
    expect(parsed.prompt.generated).toBe(true);
    expect(parsed.prompt.text).toContain('fallback-skill');
    expect(parsed.warnings.join(' ')).toMatch(/openai\.yaml/i);
  });

  it('selects the first non-empty string from a prompt list', async () => {
    const parsed = await parseSkillDirectory(fixture('list-prompt'));

    expect(parsed.prompt).toEqual({
      text: 'Use the first non-empty string',
      generated: false,
    });
  });

  it('normalizes multiline descriptions to one trimmed line', async () => {
    const parsed = await parseSkillDirectory(fixture('multiline'));

    expect(parsed.description).toBe(
      'A display description spread across lines.',
    );
    expect(parsed.prompt.generated).toBe(true);
    expect(parsed.warnings.join(' ')).toMatch(/prompt/i);
  });

  it('supports CRLF frontmatter and quoted YAML values', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'metadata-crlf-'));
    await writeFile(
      path.join(directory, 'SKILL.md'),
      '---\r\nname: "quoted-skill"\r\ndescription: "Quoted purpose"\r\n---\r\n',
    );

    const parsed = await parseSkillDirectory(directory);

    expect(parsed.canonicalName).toBe('quoted-skill');
    expect(parsed.description).toBe('Quoted purpose');
  });

  it('warns and falls back when optional openai.yaml is malformed', async () => {
    const parsed = await parseSkillDirectory(fixture('malformed-openai'));

    expect(parsed.title).toBe('malformed-openai');
    expect(parsed.prompt.generated).toBe(true);
    expect(parsed.warnings.join(' ')).toMatch(/could not be parsed/i);
  });

  it('rejects invalid required frontmatter with a typed error', async () => {
    await expect(
      parseSkillDirectory(fixture('invalid-skill')),
    ).rejects.toMatchObject({
      name: 'SkillMetadataError',
      code: 'invalid-skill-frontmatter',
    } satisfies Partial<SkillMetadataError>);
  });

  it('uses the folder name and warns when canonical name is missing', async () => {
    const parsed = await parseSkillDirectory(fixture('missing-name'));

    expect(parsed.canonicalName).toBe('missing-name');
    expect(parsed.title).toBe('missing-name');
    expect(parsed.provenance.title).toBe('directory');
    expect(parsed.warnings.join(' ')).toMatch(/name/i);
  });
});

describe('suggestedPrompt', () => {
  it('includes a normalized purpose when present', () => {
    expect(suggestedPrompt('Skill', '  do\n useful work  ')).toBe(
      '请使用 Skill 帮我完成这项任务：do useful work',
    );
  });

  it('uses a terminal full stop when purpose is empty', () => {
    expect(suggestedPrompt('Skill', '   ')).toBe(
      '请使用 Skill 帮我完成这项任务。',
    );
  });
});
