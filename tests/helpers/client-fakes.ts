import { vi } from 'vitest';

import type { SkillManagerApi } from '../../src/client/api.js';
import type {
  Category,
  InventoryResponse,
  SkillRecord,
} from '../../src/shared/types.js';

export const makeClientSkill = (
  overrides: Partial<SkillRecord> = {},
): SkillRecord => ({
  id: 'pm-make',
  canonicalName: 'pm-make',
  title: 'PM Make',
  description: '把粗略产品想法整理成清晰方案。',
  prompt: { text: '先明确目标用户、场景和成功标准。', generated: false },
  sources: [
    {
      kind: 'codex',
      root: '/safe/codex',
      path: '/safe/codex/pm-make/SKILL.md',
      healthy: true,
      warnings: [],
    },
  ],
  favorite: true,
  categoryId: 'product',
  note: 'PRD 前使用',
  warnings: [],
  ...overrides,
});

export const makeClientCategory = (
  overrides: Partial<Category> = {},
): Category => ({
  id: 'product',
  name: '产品策划',
  createdAt: '2026-08-07T00:00:00.000Z',
  updatedAt: '2026-08-07T00:00:00.000Z',
  ...overrides,
});

export const makeClientInventory = (
  overrides: Partial<InventoryResponse> = {},
): InventoryResponse => {
  const skills = overrides.skills ?? [
    makeClientSkill(),
    makeClientSkill({
      id: 'skill-review',
      canonicalName: 'skill-review',
      title: 'Skill Review',
      description: '检查技能质量与结构。',
      prompt: { text: '审查技能并列出风险。', generated: false },
      favorite: false,
      categoryId: null,
      note: '',
      warnings: ['缺少示例'],
      sources: [
        {
          kind: 'agents',
          root: '/safe/agents',
          path: '/safe/agents/skill-review/SKILL.md',
          healthy: true,
          warnings: [],
        },
      ],
    }),
  ];
  return {
    skills,
    categories: [makeClientCategory()],
    scan: {
      scannedAt: '2026-08-07T00:00:00.000Z',
      roots: [
        {
          kind: 'codex',
          root: '/safe/codex',
          healthy: true,
          warnings: [],
          skillIds: ['pm-make'],
          scannedAt: '2026-08-07T00:00:00.000Z',
        },
        {
          kind: 'agents',
          root: '/safe/agents',
          healthy: true,
          warnings: [],
          skillIds: ['skill-review'],
          scannedAt: '2026-08-07T00:00:00.000Z',
        },
      ],
      skills,
      warnings: [],
    },
    updatedAt: '2026-08-07T00:00:00.000Z',
    ...overrides,
  };
};

export const createFakeApi = (
  inventory: InventoryResponse = makeClientInventory(),
): SkillManagerApi & {
  getInventory: ReturnType<typeof vi.fn<SkillManagerApi['getInventory']>>;
  rescan: ReturnType<typeof vi.fn<SkillManagerApi['rescan']>>;
} => ({
  getInventory: vi.fn(async () => inventory),
  rescan: vi.fn(async () => inventory),
});

export const deferred = <T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
};
