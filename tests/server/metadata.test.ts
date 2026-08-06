import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, expectTypeOf, it } from 'vitest';

import type { SkillPrompt } from '../../src/shared/types.js';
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

  it('trims authored block prompts without collapsing Markdown or newlines', async () => {
    const parsed = await parseSkillDirectory(fixture('block-prompt'));

    expect(parsed.prompt).toEqual({
      text: 'Start here:\n\n- **First item**\n- `second item`',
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

  it.each(['scalar-openai', 'list-openai'])(
    'warns and falls back for a non-mapping openai.yaml root: %s',
    async (fixtureName) => {
      const parsed = await parseSkillDirectory(fixture(fixtureName));

      expect(parsed.title).toBe(fixtureName);
      expect(parsed.prompt.generated).toBe(true);
      expect(parsed.warnings.join(' ')).toMatch(/root.*mapping/i);
    },
  );

  it('warns and falls back for a non-mapping interface', async () => {
    const parsed = await parseSkillDirectory(fixture('nonmapping-interface'));

    expect(parsed.title).toBe('nonmapping-interface');
    expect(parsed.description).toBe(
      'Falls back from an invalid interface value.',
    );
    expect(parsed.prompt.generated).toBe(true);
    expect(parsed.warnings.join(' ')).toMatch(/interface.*mapping/i);
  });

  it('warns for invalid present interface field types', async () => {
    const parsed = await parseSkillDirectory(fixture('invalid-fields'));
    const warnings = parsed.warnings.join(' ');

    expect(parsed.title).toBe('invalid-fields');
    expect(parsed.description).toBe(
      'Falls back from invalid interface field types.',
    );
    expect(parsed.prompt.generated).toBe(true);
    expect(warnings).toMatch(/display_name.*string/i);
    expect(warnings).toMatch(/short_description.*string/i);
    expect(warnings).toMatch(/default_prompt.*string.*list/i);
  });

  it('distinguishes optional metadata read errors from YAML parse errors', async () => {
    const parsed = await parseSkillDirectory(fixture('unreadable-openai'));
    const warnings = parsed.warnings.join(' ');

    expect(parsed.title).toBe('unreadable-openai');
    expect(parsed.prompt.generated).toBe(true);
    expect(warnings).toMatch(/could not be read/i);
    expect(warnings).not.toMatch(/could not be parsed/i);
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

  it('rejects a missing SKILL.md with its typed source error and path', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'metadata-missing-'));
    const expectedPath = path.join(directory, 'SKILL.md');

    await expect(parseSkillDirectory(directory)).rejects.toMatchObject({
      name: 'SkillMetadataError',
      code: 'skill-file-unreadable',
      filePath: expectedPath,
    } satisfies Partial<SkillMetadataError>);
  });

  it('uses shared prompt and bounded completeness contracts', async () => {
    const parsed = await parseSkillDirectory(fixture('healthy'));

    expectTypeOf(parsed.prompt).toEqualTypeOf<SkillPrompt>();
    expectTypeOf(
      parsed.provenance.openAiUiCompleteness,
    ).toEqualTypeOf<0 | 1 | 2 | 3>();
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
