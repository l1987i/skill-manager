import { describe, expect, it } from 'vitest';

import '../../src/shared/types.js';
import type { SkillRecord } from '../../src/shared/types.js';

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
});
