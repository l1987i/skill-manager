import { spawnSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import '../../src/shared/types.js';
import type {
  ReorderTagsRequest,
  ReorderTagsResponse,
  SkillRecord,
  Tag,
  UserData,
} from '../../src/shared/types.js';

type IsExact<T, Expected> =
  (<Value>() => Value extends T ? 1 : 2) extends <Value>() =>
    Value extends Expected ? 1 : 2
    ? true
    : false;

type UserDataTags = UserData['tags'];
type DisabledRuleKeys = UserData['disabledRuleKeys'];

describe('shared contracts', () => {
  it('represents the v2 multi-tag data contract', () => {
    const typecheck = spawnSync(
      process.execPath,
      [
        'node_modules/typescript/bin/tsc',
        '--noEmit',
        '--strict',
        '--skipLibCheck',
        '--target',
        'ES2022',
        '--module',
        'ESNext',
        '--moduleResolution',
        'Bundler',
        'tests/server/types.test.ts',
      ],
      { cwd: process.cwd(), encoding: 'utf8' },
    );

    expect(typecheck.stdout + typecheck.stderr).toBe('');
    expect(typecheck.status).toBe(0);

    const now = '2026-08-06T12:00:00.000Z';
    const versionIsExactlyTwo: IsExact<UserData['version'], 2> = true;
    const disabledRuleKeys: DisabledRuleKeys = [];
    const tag: Tag = {
      id: 'builtin:product-design',
      name: '产品设计',
      ruleKey: 'product-design',
      createdAt: now,
      updatedAt: now,
    };
    const skill: SkillRecord = {
      id: 'skill-creator',
      canonicalName: 'skill-creator',
      title: 'Skill Creator',
      description: 'Creates reusable Codex skills.',
      prompt: {
        text: 'Create a reusable skill.',
        generated: false,
      },
      sources: [
        {
          kind: 'codex',
          root: '/Users/example/.codex/skills',
          path: '/Users/example/.codex/skills/skill-creator/SKILL.md',
          healthy: true,
          warnings: [],
        },
      ],
      favorite: false,
      tagIds: [tag.id, 'custom:frequent'],
      note: '',
      warnings: [],
    };
    const tags: UserDataTags = [tag];
    const userData: UserData = {
      version: 2,
      tags,
      disabledRuleKeys,
      skills: {
        [skill.id]: {
          skillId: skill.id,
          favorite: skill.favorite,
          tagIds: skill.tagIds,
          tagsInitialized: true,
          note: skill.note,
          updatedAt: now,
          firstSeenAt: now,
          lastSeenAt: now,
          missingSince: null,
        },
      },
      updatedAt: now,
    };
    const request: ReorderTagsRequest = {
      orderedTagIds: [tag.id, 'custom:frequent'],
    };
    const response: ReorderTagsResponse = { tags: [tag] };

    expect(skill.tagIds).toHaveLength(2);
    expect(versionIsExactlyTwo).toBe(true);
    expect(userData.version).toBe(2);
    expect(request.orderedTagIds).toHaveLength(2);
    expect(response.tags).toEqual([tag]);
  });
});
