import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';

import type {
  SkillRecord,
  SkillUsageRecord,
  UsageResponse,
} from '../shared/types.js';

const WINDOW_MS = 90 * 24 * 60 * 60 * 1_000;
const SKILL_PATH_PATTERN = /(?:[A-Za-z]:[\\/]|\/)[^\s"'`]*?SKILL\.md/giu;

interface CachedTask {
  mtimeMs: number;
  size: number;
  timestamp: string | null;
  evidence: string[];
  warnings: number;
}

interface UsageCache {
  version: 1;
  tasks: Record<string, CachedTask>;
}

export interface AnalyzeSkillUsageOptions {
  sessionsDirectory: string;
  cachePath: string;
  skills: readonly SkillRecord[];
  now?: Date;
}

const normalize = (value: string): string =>
  path.normalize(value).replaceAll('\\', '/').toLocaleLowerCase('en-US');

const skillAliasFrom = (value: string): string | null => {
  const segments = normalize(value).split('/').filter(Boolean);
  if (
    segments.length < 3 ||
    segments.at(-1) !== 'skill.md' ||
    segments.at(-3) !== 'skills'
  ) {
    return null;
  }
  return segments.at(-2) ?? null;
};

const errorCode = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && 'code' in error
    ? error.code
    : undefined;

const listJsonl = async (root: string): Promise<string[]> => {
  const files: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(target);
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push(target);
    }
  };
  await visit(root);
  return files;
};

const parseTimestamp = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};

const toolInput = (payload: Record<string, unknown>): string | null => {
  if (payload.type !== 'custom_tool_call' && payload.type !== 'function_call') {
    return null;
  }
  const input = payload.input ?? payload.arguments;
  return typeof input === 'string' ? input : null;
};

const parseTask = async (filePath: string): Promise<CachedTask> => {
  let timestamp: string | null = null;
  const evidence = new Set<string>();
  let warnings = 0;
  const lines = createInterface({
    input: createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of lines) {
    if (line.trim().length === 0) continue;
    let record: unknown;
    try {
      record = JSON.parse(line) as unknown;
    } catch {
      warnings += 1;
      continue;
    }
    if (typeof record !== 'object' || record === null) continue;
    const root = record as Record<string, unknown>;
    if (root.type === 'session_meta' && typeof root.payload === 'object' && root.payload !== null) {
      const payload = root.payload as Record<string, unknown>;
      timestamp = parseTimestamp(payload.timestamp) ?? parseTimestamp(root.timestamp) ?? timestamp;
      continue;
    }
    if (root.type !== 'response_item' || typeof root.payload !== 'object' || root.payload === null) continue;
    const input = toolInput(root.payload as Record<string, unknown>);
    if (input === null) continue;
    for (const match of input.matchAll(SKILL_PATH_PATTERN)) {
      const value = match[0]?.replace(/[),;\]}]+$/u, '');
      if (value !== undefined) evidence.add(normalize(value));
    }
  }
  const metadata = await stat(filePath);
  return {
    mtimeMs: metadata.mtimeMs,
    size: metadata.size,
    timestamp,
    evidence: [...evidence],
    warnings,
  };
};

const loadCache = async (cachePath: string): Promise<UsageCache> => {
  try {
    const handle = await open(cachePath, 'r');
    try {
      const value: unknown = JSON.parse(await handle.readFile('utf8'));
      if (
        typeof value === 'object' &&
        value !== null &&
        (value as { version?: unknown }).version === 1 &&
        typeof (value as { tasks?: unknown }).tasks === 'object' &&
        (value as { tasks?: unknown }).tasks !== null &&
        !Array.isArray((value as { tasks?: unknown }).tasks)
      ) {
        return value as UsageCache;
      }
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') return { version: 1, tasks: {} };
  }
  return { version: 1, tasks: {} };
};

const saveCache = async (cachePath: string, cache: UsageCache): Promise<void> => {
  try {
    await mkdir(path.dirname(cachePath), { recursive: true });
    const temporary = `${cachePath}.${process.pid}.tmp`;
    const handle = await open(temporary, 'w', 0o600);
    try {
      await handle.writeFile(JSON.stringify(cache), 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, cachePath);
  } catch {
    // Usage cache is derived data and must not block the manager.
  }
};

export const analyzeSkillUsage = async (
  options: AnalyzeSkillUsageOptions,
): Promise<UsageResponse> => {
  const now = options.now ?? new Date();
  const windowStartedAt = new Date(now.getTime() - WINDOW_MS).toISOString();
  const windowEndedAt = now.toISOString();
  const exactPaths = new Map<string, string>();
  const aliases = new Map<string, Set<string>>();
  for (const skill of options.skills) {
    for (const source of skill.sources) {
      exactPaths.set(normalize(source.path), skill.id);
      const alias = normalize(path.basename(path.dirname(source.path)));
      const ids = aliases.get(alias) ?? new Set<string>();
      ids.add(skill.id);
      aliases.set(alias, ids);
    }
  }

  try {
    const cache = await loadCache(options.cachePath);
    const nextTasks: Record<string, CachedTask> = {};
    const files = await listJsonl(options.sessionsDirectory);
    for (const filePath of files) {
      const metadata = await stat(filePath);
      const cached = cache.tasks[filePath];
      nextTasks[filePath] = cached !== undefined &&
        cached.size === metadata.size && cached.mtimeMs === metadata.mtimeMs
        ? cached
        : await parseTask(filePath);
    }
    void saveCache(options.cachePath, { version: 1, tasks: nextTasks });

    const aggregates = new Map<string, SkillUsageRecord>(
      options.skills.map((skill) => [skill.id, { skillId: skill.id, count: 0, lastUsedAt: null }]),
    );
    let malformedLines = 0;
    for (const task of Object.values(nextTasks)) {
      malformedLines += task.warnings;
      if (task.timestamp === null) continue;
      const time = Date.parse(task.timestamp);
      if (time < Date.parse(windowStartedAt) || time > now.getTime()) continue;
      const matched = new Set<string>();
      for (const evidence of task.evidence) {
        const exact = exactPaths.get(evidence);
        if (exact !== undefined) {
          matched.add(exact);
          continue;
        }
        const alias = skillAliasFrom(evidence);
        if (alias === null) continue;
        const ids = aliases.get(alias);
        if (ids?.size === 1) matched.add([...ids][0]!);
      }
      for (const skillId of matched) {
        const aggregate = aggregates.get(skillId);
        if (aggregate === undefined) continue;
        aggregate.count += 1;
        if (aggregate.lastUsedAt === null || task.timestamp > aggregate.lastUsedAt) {
          aggregate.lastUsedAt = task.timestamp;
        }
      }
    }
    return {
      status: 'ready',
      windowStartedAt,
      windowEndedAt,
      skills: [...aggregates.values()],
      warnings: malformedLines === 0 ? [] : [`已跳过 ${malformedLines} 条无法解析的历史记录。`],
    };
  } catch {
    return {
      status: 'unavailable',
      windowStartedAt,
      windowEndedAt,
      skills: [],
      warnings: [],
      message: '使用数据暂不可用。',
    };
  }
};
