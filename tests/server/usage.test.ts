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
  it('counts direct Skill instruction loads once per task and ignores ordinary text', async () => {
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
      { skillId: 'alpha', count: 1, lastUsedAt: '2026-08-12T00:00:00.000Z' },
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
    await writeFile(cachePath, '{"version":1,"tasks":null}');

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
});
