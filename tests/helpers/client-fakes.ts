import { vi } from 'vitest';

import type { SkillManagerApi } from '../../src/client/api.js';
import type {
  Category,
  CreateCategoryResponse,
  DeleteCategoryResponse,
  InventoryResponse,
  ReorderCategoriesResponse,
  SkillRecord,
  UpdateCategoryResponse,
  UpdateSkillStateRequest,
  UpdateSkillStateResponse,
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

export interface FakeSkillManagerApi extends SkillManagerApi {
  getInventory: ReturnType<typeof vi.fn<SkillManagerApi['getInventory']>>;
  rescan: ReturnType<typeof vi.fn<SkillManagerApi['rescan']>>;
  updateSkill: ReturnType<typeof vi.fn<SkillManagerApi['updateSkill']>>;
  createCategory: ReturnType<typeof vi.fn<SkillManagerApi['createCategory']>>;
  renameCategory: ReturnType<typeof vi.fn<SkillManagerApi['renameCategory']>>;
  reorderCategories: ReturnType<
    typeof vi.fn<SkillManagerApi['reorderCategories']>
  >;
  deleteCategory: ReturnType<typeof vi.fn<SkillManagerApi['deleteCategory']>>;
  inventory: () => InventoryResponse;
}

export const createFakeApi = (
  inventory: InventoryResponse = makeClientInventory(),
): FakeSkillManagerApi => {
  let current = structuredClone(inventory);
  let nextCategory = 1;
  const replaceSkill = (nextSkill: SkillRecord): void => {
    current = {
      ...current,
      skills: current.skills.map((skill) =>
        skill.id === nextSkill.id ? nextSkill : skill,
      ),
      scan: {
        ...current.scan,
        skills: current.scan.skills.map((skill) =>
          skill.id === nextSkill.id ? nextSkill : skill,
        ),
      },
    };
  };
  const api: FakeSkillManagerApi = {
    getInventory: vi.fn(async () => structuredClone(current)),
    rescan: vi.fn(async () => structuredClone(current)),
    updateSkill: vi.fn(
      async (
        id: string,
        patch: UpdateSkillStateRequest,
      ): Promise<UpdateSkillStateResponse> => {
        const existing = current.skills.find((skill) => skill.id === id);
        if (existing === undefined) throw new Error('Skill not found');
        const skill = { ...existing, ...patch };
        replaceSkill(skill);
        return {
          skill: structuredClone(skill),
          userState: {
            skillId: id,
            favorite: skill.favorite,
            categoryId: skill.categoryId,
            note: skill.note,
            updatedAt: current.updatedAt,
            firstSeenAt: current.updatedAt,
            lastSeenAt: current.updatedAt,
            missingSince: null,
          },
        };
      },
    ),
    createCategory: vi.fn(async (name: string): Promise<CreateCategoryResponse> => {
      const category = makeClientCategory({
        id: `category-${nextCategory++}`,
        name: name.trim(),
      });
      current = { ...current, categories: [...current.categories, category] };
      return { category: structuredClone(category) };
    }),
    renameCategory: vi.fn(
      async (id: string, name: string): Promise<UpdateCategoryResponse> => {
        const existing = current.categories.find((category) => category.id === id);
        if (existing === undefined) throw new Error('Category not found');
        const category = { ...existing, name: name.trim() };
        current = {
          ...current,
          categories: current.categories.map((item) =>
            item.id === id ? category : item,
          ),
        };
        return { category: structuredClone(category) };
      },
    ),
    reorderCategories: vi.fn(
      async (orderedCategoryIds: string[]): Promise<ReorderCategoriesResponse> => {
        const byId = new Map(current.categories.map((category) => [category.id, category]));
        const categories = orderedCategoryIds.map((id) => byId.get(id)!);
        current = { ...current, categories };
        return { categories: structuredClone(categories) };
      },
    ),
    deleteCategory: vi.fn(
      async (id: string): Promise<DeleteCategoryResponse> => {
        const updatedSkillIds = current.skills
          .filter((skill) => skill.categoryId === id)
          .map((skill) => skill.id);
        current = {
          ...current,
          categories: current.categories.filter((category) => category.id !== id),
        };
        for (const skill of [...current.skills]) {
          if (skill.categoryId === id) replaceSkill({ ...skill, categoryId: null });
        }
        return { deletedCategoryId: id, updatedSkillIds };
      },
    ),
    inventory: () => structuredClone(current),
  };
  return api;
};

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
