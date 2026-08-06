import { createHash } from 'node:crypto';
import { readdir, realpath, stat } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';

import type {
  PluginMetadata,
  ScanRootResult,
  ScanSnapshot,
  SkillRecord,
  SkillSource,
  SourceKind,
} from '../shared/types.js';
import {
  parseSkillDirectory,
  suggestedPrompt,
  type ParsedSkill,
} from './metadata.js';

export interface ScanRootDescriptor {
  kind: SourceKind;
  path: string;
}

interface DisplaySelection {
  completeness: 0 | 1 | 2 | 3;
  kind: SourceKind;
  path: string;
}

interface FieldSelection extends DisplaySelection {
  provenanceRank: number;
}

interface RecordSelections {
  canonicalName: DisplaySelection;
  title: FieldSelection;
  description: FieldSelection;
  prompt: FieldSelection;
}

const normalizeIdentity = (name: string): string =>
  name
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-');

const sourceQualifiedIdentity = (
  prefix: 'invalid' | 'unnamed',
  kind: SourceKind,
  root: string,
  relativeCandidate: string,
): string => {
  const base = `${prefix}:${kind}:${normalizeIdentity(relativeCandidate)}`;
  const rootFingerprint = createHash('sha256')
    .update(root)
    .digest('hex')
    .slice(0, 10);
  return `${base}:${rootFingerprint}`;
};

const hasSkillFile = async (
  directory: string,
  root: string,
  warnings: string[],
): Promise<boolean> => {
  const skillFile = path.join(directory, 'SKILL.md');
  try {
    const target = await realpath(skillFile);
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
      warnings.push(
        `${path.relative(root, skillFile)} resolves outside the configured root; skipped escaped file.`,
      );
      return false;
    }
    return (await stat(target)).isFile();
  } catch {
    return false;
  }
};

const discoverSkillDirectories = async (
  directory: string,
  root: string,
  warnings: string[],
  entries?: Dirent[],
  visited = new Set<string>(),
): Promise<string[]> => {
  const resolvedDirectory = await realpath(directory);
  if (visited.has(resolvedDirectory)) return [];
  visited.add(resolvedDirectory);
  if (await hasSkillFile(directory, root, warnings)) return [directory];

  const children =
    entries ?? (await readdir(directory, { withFileTypes: true }));
  const candidates: string[] = [];
  for (const child of [...children].sort((left, right) =>
    left.name.localeCompare(right.name),
  )) {
    const childPath = path.join(directory, child.name);
    if (child.isDirectory()) {
      candidates.push(
        ...(await discoverSkillDirectories(
          childPath,
          root,
          warnings,
          undefined,
          visited,
        )),
      );
      continue;
    }
    if (!child.isSymbolicLink()) continue;

    let target: string;
    try {
      target = await realpath(childPath);
    } catch {
      warnings.push(`${child.name}: symlink target is unavailable.`);
      continue;
    }
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
      warnings.push(
        `${child.name}: symlink resolves outside the configured root; skipped escaped link.`,
      );
      continue;
    }
    if (!(await stat(target)).isDirectory()) continue;
    candidates.push(
      ...(await discoverSkillDirectories(
        target,
        root,
        warnings,
        undefined,
        visited,
      )),
    );
  }
  return candidates;
};

const pluginMetadataFor = (
  root: string,
  directory: string,
): PluginMetadata | undefined => {
  const segments = path.relative(root, directory).split(path.sep);
  if (segments.length !== 5 || segments[3] !== 'skills') return undefined;
  const [marketplace, plugin, version] = segments;
  if (!marketplace || !plugin || !version) return undefined;
  return { marketplace, name: plugin, version };
};

const skillSourceFor = (
  kind: SourceKind,
  root: string,
  directory: string,
  healthy: boolean,
  warnings: string[],
  plugin: PluginMetadata | undefined,
): SkillSource => {
  const source: SkillSource = {
    kind,
    root,
    path: path.join(directory, 'SKILL.md'),
    healthy,
    warnings: [...warnings],
  };
  if (plugin) source.plugin = plugin;
  return source;
};

const selectionPrecedes = (
  candidate: DisplaySelection,
  selected: DisplaySelection,
): boolean => {
  if (candidate.completeness !== selected.completeness) {
    return candidate.completeness > selected.completeness;
  }
  if (candidate.kind !== selected.kind) return candidate.kind < selected.kind;
  return candidate.path < selected.path;
};

const fieldSelectionPrecedes = (
  candidate: FieldSelection,
  selected: FieldSelection,
): boolean => {
  if (candidate.provenanceRank !== selected.provenanceRank) {
    return candidate.provenanceRank > selected.provenanceRank;
  }
  return selectionPrecedes(candidate, selected);
};

const selectionsFor = (
  parsed: ParsedSkill,
  kind: SourceKind,
  sourcePath: string,
): RecordSelections => {
  const base: DisplaySelection = {
    completeness: parsed.provenance.openAiUiCompleteness,
    kind,
    path: sourcePath,
  };
  return {
    canonicalName: base,
    title: {
      ...base,
      provenanceRank:
        parsed.provenance.title === 'openai'
          ? 2
          : parsed.provenance.title === 'skill'
            ? 1
            : 0,
    },
    description: {
      ...base,
      provenanceRank: parsed.provenance.description === 'openai' ? 1 : 0,
    },
    prompt: {
      ...base,
      provenanceRank: parsed.provenance.prompt === 'openai' ? 1 : 0,
    },
  };
};

const conflictWarning = (
  field: 'title' | 'description' | 'prompt',
  left: string,
  right: string,
): string => {
  const values = [left, right].sort();
  const label = `${field.charAt(0).toUpperCase()}${field.slice(1)}`;
  return `${label} conflict across sources: "${values[0]}" and "${values[1]}".`;
};

export const scanRoots = async (
  roots: ScanRootDescriptor[],
): Promise<ScanSnapshot> => {
  const scannedAt = new Date().toISOString();
  const records = new Map<string, SkillRecord>();
  const selections = new Map<string, RecordSelections>();
  const rootResults: ScanRootResult[] = [];
  const snapshotWarnings: string[] = [];

  for (const descriptor of roots) {
    const configuredRoot = path.resolve(descriptor.path);
    let root = configuredRoot;
    let entries: Dirent[];
    try {
      root = await realpath(configuredRoot);
      entries = await readdir(root, { withFileTypes: true });
    } catch (error) {
      const detail = error instanceof Error ? ` ${error.message}` : '';
      const warning = `Root is unavailable.${detail}`;
      rootResults.push({
        kind: descriptor.kind,
        root,
        healthy: false,
        warnings: [warning],
        skillIds: [],
        scannedAt,
      });
      snapshotWarnings.push(`${descriptor.kind} root ${root}: ${warning}`);
      continue;
    }
    const skillIds: string[] = [];
    const rootWarnings: string[] = [];

    const traversalWarnings: string[] = [];
    const candidates = await discoverSkillDirectories(
      root,
      root,
      traversalWarnings,
      entries,
    );
    rootWarnings.push(...traversalWarnings);
    snapshotWarnings.push(
      ...traversalWarnings.map(
        (warning) => `${descriptor.kind} root ${root}: ${warning}`,
      ),
    );
    for (const directory of candidates) {
      const candidateName = path.basename(directory);
      const plugin =
        descriptor.kind === 'plugin'
          ? pluginMetadataFor(root, directory)
          : undefined;

      let parsed;
      try {
        parsed = await parseSkillDirectory(directory);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Unknown metadata error.';
        const warning = `${candidateName}: ${message}`;
        const id = sourceQualifiedIdentity(
          'invalid',
          descriptor.kind,
          root,
          path.relative(root, directory),
        );
        const title = candidateName;
        const description = 'Skill metadata could not be parsed.';
        records.set(id, {
          id,
          canonicalName: candidateName,
          title,
          description,
          prompt: {
            text: suggestedPrompt(title, description),
            generated: true,
          },
          sources: [
            skillSourceFor(
              descriptor.kind,
              root,
              directory,
              false,
              [message],
              plugin,
            ),
          ],
          favorite: false,
          categoryId: null,
          note: '',
          warnings: [message],
        });
        skillIds.push(id);
        rootWarnings.push(warning);
        snapshotWarnings.push(`${descriptor.kind} root ${root}: ${warning}`);
        continue;
      }
      const hasAuthoredName = parsed.provenance.title !== 'directory';
      const relativeCandidate = normalizeIdentity(
        path.relative(root, directory),
      );
      const id = hasAuthoredName
        ? normalizeIdentity(parsed.canonicalName)
        : sourceQualifiedIdentity(
            'unnamed',
            descriptor.kind,
            root,
            relativeCandidate,
          );
      const source = skillSourceFor(
        descriptor.kind,
        root,
        directory,
        hasAuthoredName,
        parsed.warnings,
        plugin,
      );
      if (!hasAuthoredName) {
        const warning = `${candidateName}: missing authored Skill name; using a source-qualified identity.`;
        rootWarnings.push(warning);
        snapshotWarnings.push(`${descriptor.kind} root ${root}: ${warning}`);
      }
      const existing = records.get(id);
      const candidateSelections = selectionsFor(
        parsed,
        descriptor.kind,
        source.path,
      );
      if (existing) {
        if (existing.title !== parsed.title) {
          existing.warnings.push(
            conflictWarning('title', existing.title, parsed.title),
          );
        }
        if (existing.description !== parsed.description) {
          existing.warnings.push(
            conflictWarning(
              'description',
              existing.description,
              parsed.description,
            ),
          );
        }
        if (existing.prompt.text !== parsed.prompt.text) {
          existing.warnings.push(
            conflictWarning('prompt', existing.prompt.text, parsed.prompt.text),
          );
        }
        existing.sources.push(source);
        existing.warnings.push(...parsed.warnings);
        const selected = selections.get(id);
        if (
          selected &&
          selectionPrecedes(
            candidateSelections.canonicalName,
            selected.canonicalName,
          )
        ) {
          existing.canonicalName = parsed.canonicalName;
          selected.canonicalName = candidateSelections.canonicalName;
        }
        if (
          selected &&
          fieldSelectionPrecedes(candidateSelections.title, selected.title)
        ) {
          existing.title = parsed.title;
          selected.title = candidateSelections.title;
        }
        if (
          selected &&
          fieldSelectionPrecedes(
            candidateSelections.description,
            selected.description,
          )
        ) {
          existing.description = parsed.description;
          selected.description = candidateSelections.description;
        }
        if (
          selected &&
          fieldSelectionPrecedes(candidateSelections.prompt, selected.prompt)
        ) {
          existing.prompt = parsed.prompt;
          selected.prompt = candidateSelections.prompt;
        }
      } else {
        records.set(id, {
          id,
          canonicalName: parsed.canonicalName,
          title: parsed.title,
          description: parsed.description,
          prompt: parsed.prompt,
          sources: [source],
          favorite: false,
          categoryId: null,
          note: '',
          warnings: [...parsed.warnings],
        });
        selections.set(id, candidateSelections);
      }
      skillIds.push(id);
    }

    rootResults.push({
      kind: descriptor.kind,
      root,
      healthy: rootWarnings.length === 0,
      warnings: rootWarnings,
      skillIds: [...new Set(skillIds)].sort(),
      scannedAt,
    });
  }

  const skills = [...records.values()].sort((left, right) =>
    left.id.localeCompare(right.id),
  );
  for (const skill of skills) {
    skill.warnings = [...new Set(skill.warnings)].sort();
    skill.sources.sort(
      (left, right) =>
        left.kind.localeCompare(right.kind) ||
        left.path.localeCompare(right.path),
    );
  }

  return {
    scannedAt,
    roots: rootResults,
    skills,
    warnings: snapshotWarnings,
  };
};
