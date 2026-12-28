import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { analyzeSkillUsage } from '../../src/server/usage.js';
import type { SkillRecord } from '../../src/shared/types.js';

const roots: string[] = [];

const skill = (id: string, sourcePath: string): SkillRecord => ({
  id,
  canonicalName: id,
  title: id,
  description: id,
  prompt: { text: id, generated: false },
  sources: [{
    kind: 'codex',
    root: path.dirname(path.dirname(sourcePath)),
    path: sourcePath,
    healthy: true,
    warnings: [],
  }],
  favorite: false,
  tagIds: [],
  note: '',
  warnings: [],
});

const task = (timestamp: string, inputs: string[]): string => [
  JSON.stringify({
    timestamp,
    type: 'session_meta',
    payload: { id: 'task', timestamp },
  }),
  ...inputs.map((input) => JSON.stringify({
    timestamp,
    type: 'response_item',
    payload: { type: 'custom_tool_call', name: 'exec', input },
  })),
].join('\n');

afterEach(async () => {
  const { rm } = await import('node:fs/promises');
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('Codex Skill usage analyzer', () => {
  it('counts every direct Skill instruction load and ignores ordinary text', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'usage-test-'));
    roots.push(directory);
    const sessions = path.join(directory, 'sessions');
    await mkdir(sessions);
    const alphaPath = '/Users/test/.codex/skills/alpha/SKILL.md';
    const betaPath = '/Users/test/.codex/skills/beta/SKILL.md';
    await writeFile(path.join(sessions, 'one.jsonl'), task('2026-08-12T00:00:00.000Z', [
      `sed -n '1,200p' ${alphaPath}`,
      `sed -n '1,200p' ${alphaPath}`,
      'echo Use $beta and mention /Users/test/.codex/skills only',
    ]));
    await writeFile(path.join(sessions, 'two.jsonl'), [
      JSON.stringify({ timestamp: '2026-08-11T00:00:00.000Z', type: 'session_meta', payload: { timestamp: '2026-08-11T00:00:00.000Z' } }),
      JSON.stringify({ timestamp: '2026-08-11T00:00:00.000Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: alphaPath } }),
    ].join('\n'));

    const result = await analyzeSkillUsage({
      sessionsDirectory: sessions,
      cachePath: path.join(directory, 'usage-cache.json'),
      skills: [skill('alpha', alphaPath), skill('beta', betaPath)],
      now: new Date('2026-08-13T00:00:00.000Z'),
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.skills).toEqual([
      { skillId: 'alpha', count: 2, lastUsedAt: '2026-08-12T00:00:00.000Z' },
      { skillId: 'beta', count: 0, lastUsedAt: null },
    ]);
  });

  it('excludes tasks outside 90 days and reports malformed lines without losing valid evidence', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'usage-test-'));
    roots.push(directory);
    const sessions = path.join(directory, 'sessions');
    await mkdir(sessions);
    const alphaPath = '/Users/test/.codex/skills/alpha/SKILL.md';
    await writeFile(path.join(sessions, 'recent.jsonl'), `${task('2026-08-12T00:00:00.000Z', [`read ${alphaPath}`])}\n{bad`);
    await writeFile(path.join(sessions, 'old.jsonl'), task('2026-05-01T00:00:00.000Z', [`read ${alphaPath}`]));

    const result = await analyzeSkillUsage({
      sessionsDirectory: sessions,
      cachePath: path.join(directory, 'usage-cache.json'),
      skills: [skill('alpha', alphaPath)],
      now: new Date('2026-08-13T00:00:00.000Z'),
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.skills[0]).toMatchObject({ count: 1 });
    expect(result.warnings).toHaveLength(1);
  });

  it('uses aliases only for explicit historical skills directories', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'usage-test-'));
    roots.push(directory);
    const sessions = path.join(directory, 'sessions');
    await mkdir(sessions);
    const alphaPath = '/Users/test/.codex/skills/alpha/SKILL.md';
    await writeFile(
      path.join(sessions, 'historical.jsonl'),
      task('2026-08-12T00:00:00.000Z', [
        'read /Users/test/.codex/plugins/cache/example/1.0/skills/alpha/SKILL.md',
      ]),
    );
    await writeFile(
      path.join(sessions, 'unrelated.jsonl'),
      task('2026-08-11T00:00:00.000Z', [
        'read /Users/test/Documents/alpha/SKILL.md',
      ]),
    );

    const result = await analyzeSkillUsage({
      sessionsDirectory: sessions,
      cachePath: path.join(directory, 'usage-cache.json'),
      skills: [skill('alpha', alphaPath)],
      now: new Date('2026-08-13T00:00:00.000Z'),
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.skills[0]).toEqual({
      skillId: 'alpha',
      count: 1,
      lastUsedAt: '2026-08-12T00:00:00.000Z',
    });
  });

  it('rebuilds an invalid derived cache instead of reporting zero or unavailable', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'usage-test-'));
    roots.push(directory);
    const sessions = path.join(directory, 'sessions');
    const cachePath = path.join(directory, 'usage-cache.json');
    await mkdir(sessions);
    const alphaPath = '/Users/test/.codex/skills/alpha/SKILL.md';
    await writeFile(path.join(sessions, 'one.jsonl'), task('2026-08-12T00:00:00.000Z', [`read ${alphaPath}`]));
    await writeFile(cachePath, '{"version":2,"tasks":null}');

    const result = await analyzeSkillUsage({
      sessionsDirectory: sessions,
      cachePath,
      skills: [skill('alpha', alphaPath)],
      now: new Date('2026-08-13T00:00:00.000Z'),
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.skills[0]).toMatchObject({ count: 1 });
  });

  it('applies the 90-day window to each call timestamp rather than the session start', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'usage-window-'));
    roots.push(directory);
    const sessions = path.join(directory, 'sessions');
    await mkdir(sessions);
    const alphaPath = '/Users/test/.codex/skills/alpha/SKILL.md';
    await writeFile(path.join(sessions, 'one.jsonl'), [
      JSON.stringify({
        timestamp: '2026-05-01T00:00:00.000Z',
        type: 'session_meta',
        payload: { id: 'task', timestamp: '2026-05-01T00:00:00.000Z' },
      }),
      JSON.stringify({
        timestamp: '2026-05-01T00:00:00.000Z',
        type: 'response_item',
        payload: { type: 'custom_tool_call', name: 'exec', input: `read ${alphaPath}` },
      }),
      JSON.stringify({
        timestamp: '2026-08-12T00:00:00.000Z',
        type: 'response_item',
        payload: { type: 'custom_tool_call', name: 'exec', input: `read ${alphaPath}` },
      }),
    ].join('\n'));

    const result = await analyzeSkillUsage({
      sessionsDirectory: sessions,
      cachePath: path.join(directory, 'usage-cache.json'),
      skills: [skill('alpha', alphaPath)],
      now: new Date('2026-08-13T00:00:00.000Z'),
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.skills[0]).toEqual({
      skillId: 'alpha',
      count: 1,
      lastUsedAt: '2026-08-12T00:00:00.000Z',
    });
  });
});

const workbuddyTrace = (
  startedAt: string,
  calls: Array<{ name: string; base: string }>,
): string => [
  JSON.stringify({
    type: 'trace_start',
    trace: { traceId: 'trace-1', startedAt, name: 'Agent workflow' },
  }),
  ...calls.flatMap(({ name, base }) => [
    JSON.stringify({
      type: 'span_start',
      span: { spanId: 'span-1', name: 'Skill', type: 'function', toolName: 'Skill', toolInput: '' },
    }),
    JSON.stringify({
      type: 'span_end',
      span: {
        spanId: 'span-1',
        name: 'Skill',
        type: 'function',
        toolName: 'Skill',
        toolInput: JSON.stringify({ skill: name }),
        toolOutput: JSON.stringify({ content: `Base directory for this skill: ${base}\n---\n` }),
        startedAt,
      },
    }),
  ]),
].join('\n');

describe('WorkBuddy Skill usage analyzer', () => {
  it('counts a WorkBuddy Skill call through its base directory', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'usage-workbuddy-'));
    roots.push(directory);
    const sessions = path.join(directory, 'sessions');
    const traces = path.join(directory, 'traces');
    await mkdir(sessions);
    await mkdir(traces);
    const alphaPath = '/Users/test/.workbuddy/skills/alpha/SKILL.md';
    await writeFile(
      path.join(traces, 'trace_1.jsonl'),
      workbuddyTrace('2026-08-12T00:00:00.000Z', [
        { name: 'alpha', base: '/Users/test/.workbuddy/skills/alpha' },
      ]),
    );

    const result = await analyzeSkillUsage({
      sessionsDirectory: sessions,
      workbuddyTracesDirectory: traces,
      cachePath: path.join(directory, 'usage-cache.json'),
      skills: [skill('alpha', alphaPath)],
      now: new Date('2026-08-13T00:00:00.000Z'),
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.skills).toEqual([
      { skillId: 'alpha', count: 1, lastUsedAt: '2026-08-12T00:00:00.000Z' },
    ]);
  });

  it('counts repeated Skill calls inside one WorkBuddy trace', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'usage-wb-repeat-'));
    roots.push(directory);
    const sessions = path.join(directory, 'sessions');
    const traces = path.join(directory, 'traces');
    await mkdir(sessions);
    await mkdir(traces);
    const alphaPath = '/Users/test/.workbuddy/skills/alpha/SKILL.md';
    await writeFile(
      path.join(traces, 'trace_1.jsonl'),
      [
        JSON.stringify({ type: 'trace_start', trace: { traceId: 'trace-1', startedAt: '2026-08-12T00:00:00.000Z' } }),
        ...['2026-08-12T00:01:00.000Z', '2026-08-12T00:02:00.000Z'].map((startedAt) =>
          JSON.stringify({
            type: 'span_end',
            span: {
              toolName: 'Skill',
              toolInput: JSON.stringify({ skill: 'alpha' }),
              toolOutput: JSON.stringify({ content: 'Base directory for this skill: /Users/test/.workbuddy/skills/alpha\n' }),
              startedAt,
            },
          }),
        ),
      ].join('\n'),
    );

    const result = await analyzeSkillUsage({
      sessionsDirectory: sessions,
      workbuddyTracesDirectory: traces,
      cachePath: path.join(directory, 'usage-cache.json'),
      skills: [skill('alpha', alphaPath)],
      now: new Date('2026-08-13T00:00:00.000Z'),
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.skills).toEqual([
      { skillId: 'alpha', count: 2, lastUsedAt: '2026-08-12T00:02:00.000Z' },
    ]);
  });

  it('merges Codex and WorkBuddy calls sharing one skill id', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'usage-shared-'));
    roots.push(directory);
    const sessions = path.join(directory, 'sessions');
    const traces = path.join(directory, 'traces');
    await mkdir(sessions);
    await mkdir(traces);
    const sharedPath = '/Users/test/.codex/skills/shared/SKILL.md';
    await writeFile(
      path.join(sessions, 'one.jsonl'),
      task('2026-08-10T00:00:00.000Z', [`read ${sharedPath}`]),
    );
    await writeFile(
      path.join(traces, 'trace_1.jsonl'),
      workbuddyTrace('2026-08-12T00:00:00.000Z', [
        { name: 'shared', base: '/Users/test/.workbuddy/skills/shared' },
      ]),
    );

    const result = await analyzeSkillUsage({
      sessionsDirectory: sessions,
      workbuddyTracesDirectory: traces,
      cachePath: path.join(directory, 'usage-cache.json'),
      skills: [skill('shared', sharedPath)],
      now: new Date('2026-08-13T00:00:00.000Z'),
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.skills).toEqual([
      { skillId: 'shared', count: 2, lastUsedAt: '2026-08-12T00:00:00.000Z' },
    ]);
  });

  it('counts a Claude Code Skill call through input.skill', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'usage-claude-'));
    roots.push(directory);
    const sessions = path.join(directory, 'sessions');
    const projects = path.join(directory, 'claude-projects');
    await mkdir(sessions);
    await mkdir(projects);
    await writeFile(
      path.join(projects, 'session.jsonl'),
      [
        JSON.stringify({ type: 'user', timestamp: '2026-08-12T00:00:00.000Z', message: { role: 'user', content: 'hi' } }),
        JSON.stringify({
          type: 'assistant',
          timestamp: '2026-08-12T00:00:01.000Z',
          message: {
            role: 'assistant',
            content: [
              { type: 'text', text: 'ok' },
              { type: 'tool_use', name: 'Skill', input: { skill: 'alpha' } },
            ],
          },
        }),
      ].join('\n'),
    );

    const result = await analyzeSkillUsage({
      sessionsDirectory: sessions,
      claudeProjectsDirectory: projects,
      cachePath: path.join(directory, 'usage-cache.json'),
      skills: [skill('alpha', '/Users/test/.claude/skills/alpha/SKILL.md')],
      now: new Date('2026-08-13T00:00:00.000Z'),
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.skills).toEqual([
      { skillId: 'alpha', count: 1, lastUsedAt: '2026-08-12T00:00:01.000Z' },
    ]);
  });

  it('merges Codex, WorkBuddy and Claude calls sharing one skill id', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'usage-three-'));
    roots.push(directory);
    const sessions = path.join(directory, 'sessions');
    const traces = path.join(directory, 'traces');
    const projects = path.join(directory, 'claude-projects');
    await mkdir(sessions);
    await mkdir(traces);
    await mkdir(projects);
    const sharedPath = '/Users/test/.codex/skills/shared/SKILL.md';
    await writeFile(path.join(sessions, 'one.jsonl'), task('2026-08-10T00:00:00.000Z', [`read ${sharedPath}`]));
    await writeFile(
      path.join(traces, 'trace_1.jsonl'),
      workbuddyTrace('2026-08-11T00:00:00.000Z', [
        { name: 'shared', base: '/Users/test/.workbuddy/skills/shared' },
      ]),
    );
    await writeFile(
      path.join(projects, 'session.jsonl'),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-08-12T00:00:00.000Z',
        message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'shared' } }] },
      }),
    );

    const result = await analyzeSkillUsage({
      sessionsDirectory: sessions,
      workbuddyTracesDirectory: traces,
      claudeProjectsDirectory: projects,
      cachePath: path.join(directory, 'usage-cache.json'),
      skills: [skill('shared', sharedPath)],
      now: new Date('2026-08-13T00:00:00.000Z'),
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.skills).toEqual([
      { skillId: 'shared', count: 3, lastUsedAt: '2026-08-12T00:00:00.000Z' },
    ]);
  });

  it('tolerates a missing WorkBuddy traces directory', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'usage-nowb-'));
    roots.push(directory);
    const sessions = path.join(directory, 'sessions');
    await mkdir(sessions);
    const alphaPath = '/Users/test/.codex/skills/alpha/SKILL.md';
    await writeFile(path.join(sessions, 'one.jsonl'), task('2026-08-12T00:00:00.000Z', [`read ${alphaPath}`]));

    const result = await analyzeSkillUsage({
      sessionsDirectory: sessions,
      workbuddyTracesDirectory: path.join(directory, 'does-not-exist'),
      cachePath: path.join(directory, 'usage-cache.json'),
      skills: [skill('alpha', alphaPath)],
      now: new Date('2026-08-13T00:00:00.000Z'),
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.skills[0]).toMatchObject({ count: 1 });
  });
});
