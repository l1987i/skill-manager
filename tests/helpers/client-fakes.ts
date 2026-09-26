import { vi } from 'vitest';

import type { SkillManagerApi } from '../../src/client/api.js';
import type {
  CreateTagResponse,
  DeleteTagRequest,
  DeleteTagResponse,
  InstallSkillResponse,
  InventoryResponse,
  ReorderTagsResponse,
  SkillRecord,
  Tag,
  UpdateTagResponse,
  UpdateSkillStateRequest,
  UpdateSkillStateResponse,
  UsageResponse,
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
  tagIds: ['builtin:product-design', 'custom:frequent'],
  note: 'PRD 前使用',
  warnings: [],
  ...overrides,
});

export const makeClientTag = (overrides: Partial<Tag> = {}): Tag => ({
  id: 'builtin:product-design',
  name: '产品设计',
  ruleKey: 'product-design',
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
      tagIds: [
        'builtin:skill-development',
        'builtin:quality-assurance',
        'custom:frequent',
      ],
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
  const tags = overrides.tags ?? [
    makeClientTag(),
    makeClientTag({
      id: 'builtin:skill-development',
      name: '技能开发',
      ruleKey: 'skill-development',
    }),
    makeClientTag({
      id: 'builtin:quality-assurance',
      name: '质量保障',
      ruleKey: 'quality-assurance',
    }),
    makeClientTag({
      id: 'custom:frequent',
      name: '常用',
      ruleKey: null,
    }),
  ];
  return {
    skills,
    tags,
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
  getUsage: ReturnType<typeof vi.fn<SkillManagerApi['getUsage']>>;
  rescan: ReturnType<typeof vi.fn<SkillManagerApi['rescan']>>;
  installSkill: ReturnType<typeof vi.fn<SkillManagerApi['installSkill']>>;
  updateSkill: ReturnType<typeof vi.fn<SkillManagerApi['updateSkill']>>;
  createTag: ReturnType<
    typeof vi.fn<(name: string) => Promise<CreateTagResponse>>
  >;
  renameTag: ReturnType<
    typeof vi.fn<(id: string, name: string) => Promise<UpdateTagResponse>>
  >;
  reorderTags: ReturnType<
    typeof vi.fn<(orderedTagIds: string[]) => Promise<ReorderTagsResponse>>
  >;
  deleteTag: ReturnType<
    typeof vi.fn<
      (id: string, request: DeleteTagRequest) => Promise<DeleteTagResponse>
    >
  >;
  inventory: () => InventoryResponse;
}

export const createFakeApi = (
  inventory: InventoryResponse = makeClientInventory(),
  usage: UsageResponse = {
    status: 'ready',
    windowStartedAt: '2026-05-15T00:00:00.000Z',
    windowEndedAt: '2026-08-13T00:00:00.000Z',
    skills: [
      { skillId: 'pm-make', count: 12, lastUsedAt: '2026-08-12T00:00:00.000Z' },
      { skillId: 'skill-review', count: 0, lastUsedAt: null },
    ],
    warnings: [],
  },
): FakeSkillManagerApi => {
  let current = structuredClone(inventory);
  let nextTag = 1;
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
    getUsage: vi.fn(async () => structuredClone(usage)),
    rescan: vi.fn(async () => structuredClone(current)),
    installSkill: vi.fn(
      async (_url: string): Promise<InstallSkillResponse> => {
        throw new Error('Skill installation is not configured for this test');
      },
    ),
    updateSkill: vi.fn(
      async (
        id: string,
        patch: UpdateSkillStateRequest,
      ): Promise<UpdateSkillStateResponse> => {
        const existing = current.skills.find((skill) => skill.id === id);
        if (existing === undefined) throw new Error('Skill not found');
        const skill = { ...existing, ...patch };
        if (patch.tagIds !== undefined) skill.tagIds = [...patch.tagIds];
        replaceSkill(skill);
        return {
          skill: structuredClone(skill),
          userState: {
            skillId: id,
            favorite: skill.favorite,
            tagIds: [...skill.tagIds],
            tagsInitialized: true,
            note: skill.note,
            updatedAt: current.updatedAt,
            firstSeenAt: current.updatedAt,
            lastSeenAt: current.updatedAt,
            missingSince: null,
          },
        };
      },
    ),
    createTag: vi.fn(async (name: string): Promise<CreateTagResponse> => {
      const tag = makeClientTag({
        id: `custom:tag-${nextTag++}`,
        name: name.trim(),
        ruleKey: null,
      });
      current = { ...current, tags: [...current.tags, tag] };
      return { tag: structuredClone(tag) };
    }),
    renameTag: vi.fn(
      async (id: string, name: string): Promise<UpdateTagResponse> => {
        const existing = current.tags.find((tag) => tag.id === id);
        if (existing === undefined) throw new Error('Tag not found');
        const tag = { ...existing, name: name.trim() };
        current = {
          ...current,
          tags: current.tags.map((item) =>
            item.id === id ? tag : item,
          ),
        };
        return { tag: structuredClone(tag) };
      },
    ),
    reorderTags: vi.fn(
      async (orderedTagIds: string[]): Promise<ReorderTagsResponse> => {
        const byId = new Map(current.tags.map((tag) => [tag.id, tag]));
        const tags = orderedTagIds.map((id) => byId.get(id)!);
        current = { ...current, tags };
        return { tags: structuredClone(tags) };
      },
    ),
    deleteTag: vi.fn(
      async (
        id: string,
        request: DeleteTagRequest,
      ): Promise<DeleteTagResponse> => {
        if (request.confirm !== true) {
          throw new Error('Tag deletion requires confirmation');
        }
        const updatedSkillIds = current.skills
          .filter((skill) => skill.tagIds.includes(id))
          .map((skill) => skill.id);
        current = {
          ...current,
          tags: current.tags.filter((tag) => tag.id !== id),
        };
        for (const skill of [...current.skills]) {
          if (skill.tagIds.includes(id)) {
            replaceSkill({
              ...skill,
              tagIds: skill.tagIds.filter((tagId) => tagId !== id),
            });
          }
        }
        return { deletedTagId: id, updatedSkillIds };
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
