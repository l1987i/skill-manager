import { describe, expect, it } from 'vitest';

import '../../src/shared/types.js';
import type {
  ReorderCategoriesRequest,
  ReorderCategoriesResponse,
  SkillRecord,
  UserSkillState,
} from '../../src/shared/types.js';

describe('shared contracts', () => {
  it('represents a skill with one discovered source', () => {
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
      categoryId: null,
      note: '',
      warnings: [],
    };

    expect(skill.sources).toHaveLength(1);
  });

  it('retains skill discovery timestamps when a source disappears', () => {
    const state: UserSkillState = {
      skillId: 'skill-creator',
      favorite: false,
      categoryId: null,
      note: '',
      updatedAt: '2026-08-06T12:00:00.000Z',
      firstSeenAt: '2026-08-01T12:00:00.000Z',
      lastSeenAt: '2026-08-06T12:00:00.000Z',
      missingSince: null,
    };

    expect(state.missingSince).toBeNull();
  });

  it('represents a category-order mutation', () => {
    const request: ReorderCategoriesRequest = {
      orderedCategoryIds: ['favorites', 'development'],
    };
    const response: ReorderCategoriesResponse = {
      categories: [
        {
          id: 'favorites',
          name: 'Favorites',
          createdAt: '2026-08-06T12:00:00.000Z',
          updatedAt: '2026-08-06T12:00:00.000Z',
        },
      ],
    };

    expect(request.orderedCategoryIds).toHaveLength(2);
    expect(response.categories).toHaveLength(1);
  });
});
