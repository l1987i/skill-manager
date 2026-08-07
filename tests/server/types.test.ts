import { spawnSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import '../../src/shared/types.js';
import type {
  CreateTagRequest,
  CreateTagResponse,
  DeleteTagRequest,
  DeleteTagResponse,
  InventoryResponse,
  ReorderTagsRequest,
  ReorderTagsResponse,
  ScanSnapshot,
  SkillPrompt,
  SkillRecord,
  SkillSource,
  Tag,
  UpdateSkillStateRequest,
  UpdateTagRequest,
  UpdateTagResponse,
  UserData,
  UserSkillState,
} from '../../src/shared/types.js';
import type {
  // @ts-expect-error v2 removed the Category contract.
  Category,
  // @ts-expect-error v2 renamed category mutations to tag mutations.
  CreateCategoryRequest,
  // @ts-expect-error v2 renamed category mutations to tag mutations.
  CreateCategoryResponse,
  // @ts-expect-error v2 renamed category mutations to tag mutations.
  DeleteCategoryRequest,
  // @ts-expect-error v2 renamed category mutations to tag mutations.
  DeleteCategoryResponse,
  // @ts-expect-error v2 renamed category mutations to tag mutations.
  ReorderCategoriesRequest,
  // @ts-expect-error v2 renamed category mutations to tag mutations.
  ReorderCategoriesResponse,
  // @ts-expect-error v2 renamed category mutations to tag mutations.
  UpdateCategoryRequest,
  // @ts-expect-error v2 renamed category mutations to tag mutations.
  UpdateCategoryResponse,
} from '../../src/shared/types.js';

type RemovedCategoryContracts = [
  Category,
  CreateCategoryRequest,
  CreateCategoryResponse,
  DeleteCategoryRequest,
  DeleteCategoryResponse,
  ReorderCategoriesRequest,
  ReorderCategoriesResponse,
  UpdateCategoryRequest,
  UpdateCategoryResponse,
];

type IsExact<Actual, Expected> =
  (<Value>() => Value extends Actual ? 1 : 2) extends <Value>() =>
    Value extends Expected ? 1 : 2
    ? (<Value>() => Value extends Expected ? 1 : 2) extends <Value>() =>
        Value extends Actual ? 1 : 2
      ? true
      : false
    : false;

type UserDataTags = UserData['tags'];
type DisabledRuleKeys = UserData['disabledRuleKeys'];

type ExpectedSkillRecord = {
  id: string;
  canonicalName: string;
  title: string;
  description: string;
  prompt: SkillPrompt;
  sources: SkillSource[];
  favorite: boolean;
  tagIds: string[];
  note: string;
  warnings: string[];
};
type ExpectedTag = {
  id: string;
  name: string;
  ruleKey: string | null;
  createdAt: string;
  updatedAt: string;
};
type ExpectedUserSkillState = {
  skillId: string;
  favorite: boolean;
  tagIds: string[];
  tagsInitialized: boolean;
  note: string;
  updatedAt: string;
  firstSeenAt: string;
  lastSeenAt: string;
  missingSince: string | null;
};
type ExpectedUserData = {
  version: 2;
  tags: Tag[];
  disabledRuleKeys: string[];
  skills: Record<string, UserSkillState>;
  updatedAt: string;
};
type ExpectedInventoryResponse = {
  skills: SkillRecord[];
  tags: Tag[];
  scan: ScanSnapshot;
  updatedAt: string;
};
type ExpectedUpdateSkillStateRequest = {
  favorite?: boolean;
  tagIds?: string[];
  note?: string;
};
type ExpectedCreateTagRequest = { name: string };
type ExpectedCreateTagResponse = { tag: Tag };
type ExpectedUpdateTagRequest = { name: string };
type ExpectedUpdateTagResponse = { tag: Tag };
type ExpectedReorderTagsRequest = { orderedTagIds: string[] };
type ExpectedReorderTagsResponse = { tags: Tag[] };
type ExpectedDeleteTagRequest = { confirm: boolean };
type ExpectedDeleteTagResponse = {
  deletedTagId: string;
  updatedSkillIds: string[];
};

type ContractKeyChecks = [
  IsExact<keyof SkillRecord, keyof ExpectedSkillRecord>,
  IsExact<keyof Tag, keyof ExpectedTag>,
  IsExact<keyof UserSkillState, keyof ExpectedUserSkillState>,
  IsExact<keyof UserData, keyof ExpectedUserData>,
  IsExact<keyof InventoryResponse, keyof ExpectedInventoryResponse>,
  IsExact<
    keyof UpdateSkillStateRequest,
    keyof ExpectedUpdateSkillStateRequest
  >,
  IsExact<keyof CreateTagRequest, keyof ExpectedCreateTagRequest>,
  IsExact<keyof CreateTagResponse, keyof ExpectedCreateTagResponse>,
  IsExact<keyof UpdateTagRequest, keyof ExpectedUpdateTagRequest>,
  IsExact<keyof UpdateTagResponse, keyof ExpectedUpdateTagResponse>,
  IsExact<keyof ReorderTagsRequest, keyof ExpectedReorderTagsRequest>,
  IsExact<keyof ReorderTagsResponse, keyof ExpectedReorderTagsResponse>,
  IsExact<keyof DeleteTagRequest, keyof ExpectedDeleteTagRequest>,
  IsExact<keyof DeleteTagResponse, keyof ExpectedDeleteTagResponse>,
];
type ContractTypeChecks = [
  IsExact<SkillRecord, ExpectedSkillRecord>,
  IsExact<Tag, ExpectedTag>,
  IsExact<UserSkillState, ExpectedUserSkillState>,
  IsExact<UserData, ExpectedUserData>,
  IsExact<InventoryResponse, ExpectedInventoryResponse>,
  IsExact<UpdateSkillStateRequest, ExpectedUpdateSkillStateRequest>,
  IsExact<CreateTagRequest, ExpectedCreateTagRequest>,
  IsExact<CreateTagResponse, ExpectedCreateTagResponse>,
  IsExact<UpdateTagRequest, ExpectedUpdateTagRequest>,
  IsExact<UpdateTagResponse, ExpectedUpdateTagResponse>,
  IsExact<ReorderTagsRequest, ExpectedReorderTagsRequest>,
  IsExact<ReorderTagsResponse, ExpectedReorderTagsResponse>,
  IsExact<DeleteTagRequest, ExpectedDeleteTagRequest>,
  IsExact<DeleteTagResponse, ExpectedDeleteTagResponse>,
];

const contractKeyChecks: ContractKeyChecks = [
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
];
const contractTypeChecks: ContractTypeChecks = [
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
];
const removedCategoryContracts: RemovedCategoryContracts | null = null;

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
    const userSkillState: UserSkillState = {
      skillId: skill.id,
      favorite: skill.favorite,
      tagIds: skill.tagIds,
      tagsInitialized: true,
      note: skill.note,
      updatedAt: now,
      firstSeenAt: now,
      lastSeenAt: now,
      missingSince: null,
    };
    const userData: UserData = {
      version: 2,
      tags,
      disabledRuleKeys,
      skills: { [skill.id]: userSkillState },
      updatedAt: now,
    };
    const inventory: InventoryResponse = {
      skills: [skill],
      tags,
      scan: {
        scannedAt: now,
        roots: [],
        skills: [skill],
        warnings: [],
      },
      updatedAt: now,
    };
    const updateSkillRequest: UpdateSkillStateRequest = {
      tagIds: skill.tagIds,
    };
    const createTagRequest: CreateTagRequest = { name: '产品设计' };
    const createTagResponse: CreateTagResponse = { tag };
    const updateTagRequest: UpdateTagRequest = { name: '产品与设计' };
    const updateTagResponse: UpdateTagResponse = { tag };
    const reorderTagsRequest: ReorderTagsRequest = {
      orderedTagIds: [tag.id, 'custom:frequent'],
    };
    const reorderTagsResponse: ReorderTagsResponse = { tags: [tag] };
    const deleteTagRequest: DeleteTagRequest = { confirm: true };
    const deleteTagResponse: DeleteTagResponse = {
      deletedTagId: tag.id,
      updatedSkillIds: [skill.id],
    };

    expect(skill.tagIds).toHaveLength(2);
    expect(versionIsExactlyTwo).toBe(true);
    expect(userData.version).toBe(2);
    expect(contractKeyChecks).toEqual(Array(14).fill(true));
    expect(contractTypeChecks).toEqual(Array(14).fill(true));
    expect(removedCategoryContracts).toBeNull();
    expect(Object.keys(inventory)).toEqual([
      'skills',
      'tags',
      'scan',
      'updatedAt',
    ]);
    expect(inventory).not.toHaveProperty('categories');
    expect(Object.keys(updateSkillRequest)).toEqual(['tagIds']);
    expect(updateSkillRequest).not.toHaveProperty('categoryId');
    expect(Object.keys(createTagRequest)).toEqual(['name']);
    expect(Object.keys(createTagResponse)).toEqual(['tag']);
    expect(Object.keys(updateTagRequest)).toEqual(['name']);
    expect(Object.keys(updateTagResponse)).toEqual(['tag']);
    expect(Object.keys(reorderTagsRequest)).toEqual(['orderedTagIds']);
    expect(Object.keys(reorderTagsResponse)).toEqual(['tags']);
    expect(Object.keys(deleteTagRequest)).toEqual(['confirm']);
    expect(Object.keys(deleteTagResponse)).toEqual([
      'deletedTagId',
      'updatedSkillIds',
    ]);
  });
});
