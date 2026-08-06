import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

import { parse } from 'yaml';

import type { SkillPrompt } from '../shared/types.js';

export interface ParsedSkill {
  canonicalName: string;
  title: string;
  description: string;
  prompt: SkillPrompt;
  warnings: string[];
  provenance: {
    canonicalName: 'skill' | 'directory';
    title: 'openai' | 'skill' | 'directory';
    description: 'openai' | 'skill';
    prompt: 'openai' | 'generated';
    openAiUiCompleteness: 0 | 1 | 2 | 3;
  };
}

interface SkillFrontmatter {
  name?: unknown;
  description?: unknown;
}

interface OpenAiMetadata {
  displayName?: string;
  shortDescription?: string;
  defaultPrompt?: string;
}

export interface ParseSkillDirectoryOptions {
  allowedRoot?: string;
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

const nonEmptyPromptString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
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
  allowedRoot: string | undefined,
): Promise<SkillFrontmatter> => {
  const filePath = path.join(directory, 'SKILL.md');
  let source: string;
  try {
    const resolvedPath = await realpath(filePath);
    if (allowedRoot && !isWithinRoot(allowedRoot, resolvedPath)) {
      throw new Error('SKILL.md resolves outside the allowed root.');
    }
    source = await readFile(resolvedPath, 'utf8');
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
      const prompt = nonEmptyPromptString(entry);
      if (prompt) return prompt;
    }
    return undefined;
  }
  return nonEmptyPromptString(value);
};

const isMapping = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const errorCode = (error: unknown): unknown =>
  isMapping(error) ? error.code : undefined;

const isWithinRoot = (root: string, candidate: string): boolean =>
  candidate === root || candidate.startsWith(`${root}${path.sep}`);

const validateOpenAiMetadata = (
  value: unknown,
  warnings: string[],
): OpenAiMetadata => {
  if (!isMapping(value)) {
    warnings.push(
      'Optional agents/openai.yaml root must be a YAML mapping; ignoring its UI metadata.',
    );
    return {};
  }

  const interfaceValue = value.interface;
  if (!isMapping(interfaceValue)) {
    warnings.push(
      'Optional agents/openai.yaml interface must be a YAML mapping; ignoring its UI metadata.',
    );
    return {};
  }

  const metadata: OpenAiMetadata = {};
  if ('display_name' in interfaceValue) {
    if (typeof interfaceValue.display_name === 'string') {
      const displayName = nonEmptyString(interfaceValue.display_name);
      if (displayName) metadata.displayName = displayName;
    } else {
      warnings.push(
        'Optional agents/openai.yaml interface.display_name must be a string; ignoring this field.',
      );
    }
  }

  if ('short_description' in interfaceValue) {
    if (typeof interfaceValue.short_description === 'string') {
      const shortDescription = nonEmptyString(
        interfaceValue.short_description,
      );
      if (shortDescription) metadata.shortDescription = shortDescription;
    } else {
      warnings.push(
        'Optional agents/openai.yaml interface.short_description must be a string; ignoring this field.',
      );
    }
  }

  if ('default_prompt' in interfaceValue) {
    const promptValue = interfaceValue.default_prompt;
    if (typeof promptValue === 'string' || Array.isArray(promptValue)) {
      const defaultPrompt = authoredPrompt(promptValue);
      if (defaultPrompt) metadata.defaultPrompt = defaultPrompt;
    } else {
      warnings.push(
        'Optional agents/openai.yaml interface.default_prompt must be a string or list of strings; ignoring this field.',
      );
    }
  }

  return metadata;
};

const metadataCompleteness = (
  displayName: string | undefined,
  shortDescription: string | undefined,
  defaultPrompt: string | undefined,
): 0 | 1 | 2 | 3 => {
  if (displayName && shortDescription && defaultPrompt) return 3;
  if (
    (displayName && shortDescription) ||
    (displayName && defaultPrompt) ||
    (shortDescription && defaultPrompt)
  ) {
    return 2;
  }
  return displayName || shortDescription || defaultPrompt ? 1 : 0;
};

export const suggestedPrompt = (title: string, description: string): string => {
  const purpose = oneLine(description);
  return purpose
    ? `请使用 ${title} 帮我完成这项任务：${purpose}`
    : `请使用 ${title} 帮我完成这项任务。`;
};

export const parseSkillDirectory = async (
  directory: string,
  options: ParseSkillDirectoryOptions = {},
): Promise<ParsedSkill> => {
  const warnings: string[] = [];
  const allowedRoot = options.allowedRoot
    ? await realpath(options.allowedRoot)
    : undefined;
  const folderName = path.basename(path.resolve(directory));
  const frontmatter = await readSkillFrontmatter(directory, allowedRoot);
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
  let openAiSource: string | undefined;
  try {
    const resolvedOpenAiPath = await realpath(openAiPath);
    if (allowedRoot && !isWithinRoot(allowedRoot, resolvedOpenAiPath)) {
      warnings.push(
        'Optional agents/openai.yaml resolves outside the allowed root; ignoring its UI metadata.',
      );
    } else {
      openAiSource = await readFile(resolvedOpenAiPath, 'utf8');
    }
  } catch (error) {
    const code = errorCode(error);
    warnings.push(
      code === 'ENOENT'
        ? 'Optional agents/openai.yaml was not found.'
        : `Optional agents/openai.yaml could not be read${typeof code === 'string' ? ` (${code})` : ''}.`,
    );
  }

  if (openAiSource !== undefined) {
    try {
      const parsed: unknown = parse(openAiSource);
      openAi = validateOpenAiMetadata(parsed, warnings);
    } catch {
      warnings.push('Optional agents/openai.yaml could not be parsed.');
    }
  }

  const displayName = openAi?.displayName;
  const shortDescription = openAi?.shortDescription;
  const defaultPrompt = openAi?.defaultPrompt;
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
      canonicalName: skillName ? 'skill' : 'directory',
      title: displayName ? 'openai' : skillName ? 'skill' : 'directory',
      description: shortDescription ? 'openai' : 'skill',
      prompt: defaultPrompt ? 'openai' : 'generated',
      openAiUiCompleteness: metadataCompleteness(
        displayName,
        shortDescription,
        defaultPrompt,
      ),
    },
  };
};
