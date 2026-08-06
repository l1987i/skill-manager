import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { parse } from 'yaml';

export interface ParsedSkill {
  canonicalName: string;
  title: string;
  description: string;
  prompt: {
    text: string;
    generated: boolean;
  };
  warnings: string[];
  provenance: {
    title: 'openai' | 'skill' | 'directory';
    description: 'openai' | 'skill';
    prompt: 'openai' | 'generated';
    openAiUiCompleteness: number;
  };
}

interface SkillFrontmatter {
  name?: unknown;
  description?: unknown;
}

interface OpenAiMetadata {
  interface?: {
    display_name?: unknown;
    short_description?: unknown;
    default_prompt?: unknown;
  };
}

export type SkillMetadataErrorCode =
  | 'skill-file-unreadable'
  | 'invalid-skill-frontmatter';

export class SkillMetadataError extends Error {
  readonly code: SkillMetadataErrorCode;
  readonly filePath: string;

  constructor(
    code: SkillMetadataErrorCode,
    message: string,
    filePath: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'SkillMetadataError';
    this.code = code;
    this.filePath = filePath;
  }
}

const oneLine = (value: string): string => value.trim().replace(/\s+/g, ' ');

const nonEmptyString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const normalized = oneLine(value);
  return normalized.length > 0 ? normalized : undefined;
};

const parseFrontmatter = (source: string, filePath: string): SkillFrontmatter => {
  const normalized = source.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (lines[0] !== '---') {
    throw new SkillMetadataError(
      'invalid-skill-frontmatter',
      `Invalid SKILL.md frontmatter in ${filePath}: opening delimiter is missing.`,
      filePath,
    );
  }

  const closingIndex = lines.indexOf('---', 1);
  if (closingIndex < 0) {
    throw new SkillMetadataError(
      'invalid-skill-frontmatter',
      `Invalid SKILL.md frontmatter in ${filePath}: closing delimiter is missing.`,
      filePath,
    );
  }

  try {
    const parsed = parse(lines.slice(1, closingIndex).join('\n')) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new TypeError('frontmatter must be a YAML mapping');
    }
    return parsed as SkillFrontmatter;
  } catch (error) {
    throw new SkillMetadataError(
      'invalid-skill-frontmatter',
      `Invalid SKILL.md frontmatter in ${filePath}.`,
      filePath,
      { cause: error },
    );
  }
};

const readSkillFrontmatter = async (
  directory: string,
): Promise<SkillFrontmatter> => {
  const filePath = path.join(directory, 'SKILL.md');
  let source: string;
  try {
    source = await readFile(filePath, 'utf8');
  } catch (error) {
    throw new SkillMetadataError(
      'skill-file-unreadable',
      `Unable to read required skill file ${filePath}.`,
      filePath,
      { cause: error },
    );
  }
  return parseFrontmatter(source, filePath);
};

const authoredPrompt = (value: unknown): string | undefined => {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const prompt = nonEmptyString(entry);
      if (prompt) return prompt;
    }
    return undefined;
  }
  return nonEmptyString(value);
};

export const suggestedPrompt = (title: string, description: string): string => {
  const purpose = oneLine(description);
  return purpose
    ? `请使用 ${title} 帮我完成这项任务：${purpose}`
    : `请使用 ${title} 帮我完成这项任务。`;
};

export const parseSkillDirectory = async (
  directory: string,
): Promise<ParsedSkill> => {
  const warnings: string[] = [];
  const folderName = path.basename(path.resolve(directory));
  const frontmatter = await readSkillFrontmatter(directory);
  const skillName = nonEmptyString(frontmatter.name);
  const canonicalName = skillName ?? folderName;
  const skillDescription = nonEmptyString(frontmatter.description);

  if (!skillName) {
    warnings.push(
      `SKILL.md frontmatter is missing a valid name; using folder name "${folderName}".`,
    );
  }

  if (!skillDescription) {
    throw new SkillMetadataError(
      'invalid-skill-frontmatter',
      `Invalid SKILL.md frontmatter in ${path.join(directory, 'SKILL.md')}: description must be a non-empty string.`,
      path.join(directory, 'SKILL.md'),
    );
  }

  let openAi: OpenAiMetadata | undefined;
  const openAiPath = path.join(directory, 'agents', 'openai.yaml');
  try {
    openAi = parse(await readFile(openAiPath, 'utf8')) as OpenAiMetadata;
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? error.code
        : undefined;
    warnings.push(
      code === 'ENOENT'
        ? 'Optional agents/openai.yaml was not found.'
        : 'Optional agents/openai.yaml could not be parsed.',
    );
  }

  const displayName = nonEmptyString(openAi?.interface?.display_name);
  const shortDescription = nonEmptyString(
    openAi?.interface?.short_description,
  );
  const defaultPrompt = authoredPrompt(openAi?.interface?.default_prompt);
  const title = displayName ?? skillName ?? folderName;
  const description = shortDescription ?? skillDescription;
  if (!defaultPrompt) {
    warnings.push(
      'No authored default prompt was found; using a generated prompt.',
    );
  }
  const prompt = defaultPrompt
    ? { text: defaultPrompt, generated: false }
    : { text: suggestedPrompt(title, description), generated: true };

  return {
    canonicalName,
    title,
    description,
    prompt,
    warnings,
    provenance: {
      title: displayName ? 'openai' : skillName ? 'skill' : 'directory',
      description: shortDescription ? 'openai' : 'skill',
      prompt: defaultPrompt ? 'openai' : 'generated',
      openAiUiCompleteness: [displayName, shortDescription, defaultPrompt].filter(
        Boolean,
      ).length,
    },
  };
};
