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
const WORKBUDDY_SKILL_BASE_PATTERN = /Base directory for this skill:\s*(\S+)/u;
const WORKBUDDY_TRACE_CACHE_PREFIX = 'workbuddy:';
const CLAUDE_TRACE_CACHE_PREFIX = 'claude:';

interface UsageEvent {
  timestamp: string | null;
  evidence: string[];
  names: string[];
}

interface CachedTask {
  mtimeMs: number;
  size: number;
  events: UsageEvent[];
  warnings: number;
}

interface UsageCache {
  version: 2;
  tasks: Record<string, CachedTask>;
}

export interface AnalyzeSkillUsageOptions {
  sessionsDirectory: string;
  cachePath: string;
  skills: readonly SkillRecord[];
  workbuddyTracesDirectory?: string;
  claudeProjectsDirectory?: string;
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

const listJsonl = async (root: string, optional = false): Promise<string[]> => {
  const files: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (optional && errorCode(error) === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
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
  let fileTimestamp: string | null = null;
  const events: UsageEvent[] = [];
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
      fileTimestamp =
        parseTimestamp(payload.timestamp) ?? parseTimestamp(root.timestamp) ?? fileTimestamp;
      continue;
    }
    if (root.type !== 'response_item' || typeof root.payload !== 'object' || root.payload === null) continue;
    const input = toolInput(root.payload as Record<string, unknown>);
    if (input === null) continue;
    const evidence = new Set<string>();
    for (const match of input.matchAll(SKILL_PATH_PATTERN)) {
      const value = match[0]?.replace(/[),;\]}]+$/u, '');
      if (value !== undefined) evidence.add(normalize(value));
    }
    if (evidence.size === 0) continue;
    events.push({
      timestamp: parseTimestamp(root.timestamp) ?? fileTimestamp,
      evidence: [...evidence],
      names: [],
    });
  }
  const metadata = await stat(filePath);
  return {
    mtimeMs: metadata.mtimeMs,
    size: metadata.size,
    events,
    warnings,
  };
};

const decodeEmbeddedJson = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (typeof parsed === 'string') return parsed;
    if (typeof parsed === 'object' && parsed !== null) {
      const content = (parsed as Record<string, unknown>).content;
      if (typeof content === 'string') return content;
    }
  } catch {
    return value;
  }
  return value;
};

const parseWorkbuddyTrace = async (filePath: string): Promise<CachedTask> => {
  let fileTimestamp: string | null = null;
  const events: UsageEvent[] = [];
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
    if (root.type === 'trace_start' && typeof root.trace === 'object' && root.trace !== null) {
      fileTimestamp =
        parseTimestamp((root.trace as Record<string, unknown>).startedAt) ?? fileTimestamp;
      continue;
    }
    if (root.type !== 'span_end' || typeof root.span !== 'object' || root.span === null) {
      continue;
    }
    const span = root.span as Record<string, unknown>;
    if (span.toolName !== 'Skill') continue;
    const evidence = new Set<string>();
    const names = new Set<string>();
    const input = decodeEmbeddedJson(span.toolInput);
    if (input !== null) {
      try {
        const request = JSON.parse(input) as Record<string, unknown>;
        if (typeof request.skill === 'string' && request.skill.trim().length > 0) {
          names.add(normalize(request.skill));
        }
      } catch {
        // The trace input may be plain text; the base directory below is authoritative.
      }
    }
    const output = decodeEmbeddedJson(span.toolOutput);
    if (output !== null) {
      const match = WORKBUDDY_SKILL_BASE_PATTERN.exec(output);
      const base = match?.[1]?.replace(/[),;\]}"']+$/u, '');
      if (base !== undefined) evidence.add(normalize(path.join(base, 'SKILL.md')));
    }
    if (evidence.size === 0 && names.size === 0) continue;
    events.push({
      timestamp:
        parseTimestamp(span.startedAt) ??
        parseTimestamp(span.endedAt) ??
        fileTimestamp,
      evidence: [...evidence],
      names: [...names],
    });
  }
  const metadata = await stat(filePath);
  return {
    mtimeMs: metadata.mtimeMs,
    size: metadata.size,
    events,
    warnings,
  };
};

const parseClaudeTrace = async (filePath: string): Promise<CachedTask> => {
  const events: UsageEvent[] = [];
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
    if (root.type !== 'assistant' || typeof root.message !== 'object' || root.message === null) {
      continue;
    }
    const message = root.message as Record<string, unknown>;
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (typeof block !== 'object' || block === null) continue;
      const item = block as Record<string, unknown>;
      if (item.type !== 'tool_use' || item.name !== 'Skill') continue;
      const input = item.input;
      if (typeof input !== 'object' || input === null) continue;
      const skill = (input as Record<string, unknown>).skill;
      if (typeof skill !== 'string' || skill.trim().length === 0) continue;
      const value = skill.trim();
      const names = [normalize(value)];
      const unscoped = value.split(':').at(-1);
      if (unscoped !== undefined) names.push(normalize(unscoped));
      events.push({
        timestamp: parseTimestamp(root.timestamp),
        evidence: [],
        names,
      });
    }
  }
  const metadata = await stat(filePath);
  return {
    mtimeMs: metadata.mtimeMs,
    size: metadata.size,
    events,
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
        (value as { version?: unknown }).version === 2 &&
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
    if (errorCode(error) !== 'ENOENT') return { version: 2, tasks: {} };
  }
  return { version: 2, tasks: {} };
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
    const refresh = async (
      root: string,
      keyPrefix: string,
      parse: (filePath: string) => Promise<CachedTask>,
      optional = false,
    ): Promise<void> => {
      for (const filePath of await listJsonl(root, optional)) {
        const key = `${keyPrefix}${filePath}`;
        const metadata = await stat(filePath);
        const cached = cache.tasks[key];
        nextTasks[key] = cached !== undefined &&
          cached.size === metadata.size && cached.mtimeMs === metadata.mtimeMs
          ? cached
          : await parse(filePath);
      }
    };
    await refresh(options.sessionsDirectory, '', parseTask);
    if (options.workbuddyTracesDirectory !== undefined) {
      await refresh(
        options.workbuddyTracesDirectory,
        WORKBUDDY_TRACE_CACHE_PREFIX,
        parseWorkbuddyTrace,
        true,
      );
    }
    if (options.claudeProjectsDirectory !== undefined) {
      await refresh(
        options.claudeProjectsDirectory,
        CLAUDE_TRACE_CACHE_PREFIX,
        parseClaudeTrace,
        true,
      );
    }
    await saveCache(options.cachePath, { version: 2, tasks: nextTasks });

    const aggregates = new Map<string, SkillUsageRecord>(
      options.skills.map((skill) => [skill.id, { skillId: skill.id, count: 0, lastUsedAt: null }]),
    );
    let malformedLines = 0;
    const windowStart = Date.parse(windowStartedAt);
    for (const task of Object.values(nextTasks)) {
      malformedLines += task.warnings;
      for (const event of task.events) {
        if (event.timestamp === null) continue;
        const time = Date.parse(event.timestamp);
        if (time < windowStart || time > now.getTime()) continue;
        const matched = new Set<string>();
        for (const evidence of event.evidence) {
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
        for (const name of event.names) {
          const ids = aliases.get(name);
          if (ids?.size === 1) matched.add([...ids][0]!);
        }
        for (const skillId of matched) {
          const aggregate = aggregates.get(skillId);
          if (aggregate === undefined) continue;
          aggregate.count += 1;
          if (aggregate.lastUsedAt === null || event.timestamp > aggregate.lastUsedAt) {
            aggregate.lastUsedAt = event.timestamp;
          }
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
