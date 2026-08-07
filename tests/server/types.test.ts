import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

type IsExact<Actual, Expected> =
  (<Value>() => Value extends Actual ? 1 : 2) extends <Value>() =>
    Value extends Expected ? 1 : 2
    ? (<Value>() => Value extends Expected ? 1 : 2) extends <Value>() =>
        Value extends Actual ? 1 : 2
      ? true
      : false
    : false;
type Assert<Condition extends true> = Condition;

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

type SkillRecordContract = [
  Assert<IsExact<keyof SkillRecord, keyof ExpectedSkillRecord>>,
  Assert<IsExact<SkillRecord, ExpectedSkillRecord>>,
];
type TagContract = [
  Assert<IsExact<keyof Tag, keyof ExpectedTag>>,
  Assert<IsExact<Tag, ExpectedTag>>,
];
type UserSkillStateContract = [
  Assert<IsExact<keyof UserSkillState, keyof ExpectedUserSkillState>>,
  Assert<IsExact<UserSkillState, ExpectedUserSkillState>>,
];
type UserDataContract = [
  Assert<IsExact<keyof UserData, keyof ExpectedUserData>>,
  Assert<IsExact<UserData, ExpectedUserData>>,
];
type InventoryResponseContract = [
  Assert<IsExact<keyof InventoryResponse, keyof ExpectedInventoryResponse>>,
  Assert<IsExact<InventoryResponse, ExpectedInventoryResponse>>,
];
type UpdateSkillStateRequestContract = [
  Assert<
    IsExact<
      keyof UpdateSkillStateRequest,
      keyof ExpectedUpdateSkillStateRequest
    >
  >,
  Assert<
    IsExact<UpdateSkillStateRequest, ExpectedUpdateSkillStateRequest>
  >,
];
type CreateTagRequestContract = [
  Assert<IsExact<keyof CreateTagRequest, keyof ExpectedCreateTagRequest>>,
  Assert<IsExact<CreateTagRequest, ExpectedCreateTagRequest>>,
];
type CreateTagResponseContract = [
  Assert<IsExact<keyof CreateTagResponse, keyof ExpectedCreateTagResponse>>,
  Assert<IsExact<CreateTagResponse, ExpectedCreateTagResponse>>,
];
type UpdateTagRequestContract = [
  Assert<IsExact<keyof UpdateTagRequest, keyof ExpectedUpdateTagRequest>>,
  Assert<IsExact<UpdateTagRequest, ExpectedUpdateTagRequest>>,
];
type UpdateTagResponseContract = [
  Assert<IsExact<keyof UpdateTagResponse, keyof ExpectedUpdateTagResponse>>,
  Assert<IsExact<UpdateTagResponse, ExpectedUpdateTagResponse>>,
];
type ReorderTagsRequestContract = [
  Assert<IsExact<keyof ReorderTagsRequest, keyof ExpectedReorderTagsRequest>>,
  Assert<IsExact<ReorderTagsRequest, ExpectedReorderTagsRequest>>,
];
type ReorderTagsResponseContract = [
  Assert<IsExact<keyof ReorderTagsResponse, keyof ExpectedReorderTagsResponse>>,
  Assert<IsExact<ReorderTagsResponse, ExpectedReorderTagsResponse>>,
];
type DeleteTagRequestContract = [
  Assert<IsExact<keyof DeleteTagRequest, keyof ExpectedDeleteTagRequest>>,
  Assert<IsExact<DeleteTagRequest, ExpectedDeleteTagRequest>>,
];
type DeleteTagResponseContract = [
  Assert<IsExact<keyof DeleteTagResponse, keyof ExpectedDeleteTagResponse>>,
  Assert<IsExact<DeleteTagResponse, ExpectedDeleteTagResponse>>,
];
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

type ContractAssertions = [
  SkillRecordContract,
  TagContract,
  UserSkillStateContract,
  UserDataContract,
  InventoryResponseContract,
  UpdateSkillStateRequestContract,
  CreateTagRequestContract,
  CreateTagResponseContract,
  UpdateTagRequestContract,
  UpdateTagResponseContract,
  ReorderTagsRequestContract,
  ReorderTagsResponseContract,
  DeleteTagRequestContract,
  DeleteTagResponseContract,
  RemovedCategoryContracts,
];

const testFilePath = fileURLToPath(import.meta.url);
const projectRoot = path.resolve(path.dirname(testFilePath), '../..');
const typescriptCompilerPath = createRequire(import.meta.url).resolve(
  'typescript/bin/tsc',
);

const runIsolatedContractTypecheck = (): {
  showConfig: ReturnType<typeof spawnSync>;
  typecheck: ReturnType<typeof spawnSync>;
} => {
  const temporaryDirectory = mkdtempSync(
    path.join(projectRoot, '.contract-typecheck-'),
  );
  const configPath = path.join(temporaryDirectory, 'tsconfig.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      extends: path.join(projectRoot, 'tsconfig.json'),
      compilerOptions: {
        noEmit: true,
        outDir: path.join(temporaryDirectory, 'dist'),
      },
      files: [testFilePath],
      include: [],
    }),
  );

  try {
    const showConfig = spawnSync(
      process.execPath,
      [typescriptCompilerPath, '--showConfig', '--project', configPath],
      { encoding: 'utf8' },
    );
    const typecheck = spawnSync(
      process.execPath,
      [typescriptCompilerPath, '--project', configPath],
      { encoding: 'utf8' },
    );
    return { showConfig, typecheck };
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
};

describe('shared contracts', () => {
  it('represents the v2 multi-tag data contract', () => {
    const { showConfig, typecheck } = runIsolatedContractTypecheck();

    expect(showConfig.status).toBe(0);
    expect(showConfig.stderr).toBe('');
    const resolvedConfig = JSON.parse(showConfig.stdout.toString()) as {
      compilerOptions: Record<string, unknown>;
    };
    expect(resolvedConfig.compilerOptions).toMatchObject({
      exactOptionalPropertyTypes: true,
      isolatedModules: true,
      noUncheckedIndexedAccess: true,
      strict: true,
    });
    expect(typecheck.stdout.toString() + typecheck.stderr.toString()).toBe('');
    expect(typecheck.status).toBe(0);

    const now = '2026-08-06T12:00:00.000Z';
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
      prompt: { text: 'Create a reusable skill.', generated: false },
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
      tags: [tag],
      disabledRuleKeys: [],
      skills: { [skill.id]: userSkillState },
      updatedAt: now,
    };
    const inventory: InventoryResponse = {
      skills: [skill],
      tags: [tag],
      scan: { scannedAt: now, roots: [], skills: [skill], warnings: [] },
      updatedAt: now,
    };
    const updateSkillRequest: UpdateSkillStateRequest = {
      tagIds: skill.tagIds,
    };
    const createTagRequest: CreateTagRequest = { name: tag.name };
    const createTagResponse: CreateTagResponse = { tag };
    const updateTagRequest: UpdateTagRequest = { name: '产品与设计' };
    const updateTagResponse: UpdateTagResponse = { tag };
    const reorderTagsRequest: ReorderTagsRequest = {
      orderedTagIds: skill.tagIds,
    };
    const reorderTagsResponse: ReorderTagsResponse = { tags: [tag] };
    const deleteTagRequest: DeleteTagRequest = { confirm: true };
    const deleteTagResponse: DeleteTagResponse = {
      deletedTagId: tag.id,
      updatedSkillIds: [skill.id],
    };

    expect({
      version: userData.version,
      skillTagIds: skill.tagIds,
      inventoryTagIds: inventory.tags.map(({ id }) => id),
      updatedTagIds: updateSkillRequest.tagIds,
      create: [createTagRequest.name, createTagResponse.tag.id],
      update: [updateTagRequest.name, updateTagResponse.tag.id],
      reorder: [reorderTagsRequest.orderedTagIds, reorderTagsResponse.tags],
      delete: [deleteTagRequest.confirm, deleteTagResponse.deletedTagId],
    }).toEqual({
      version: 2,
      skillTagIds: [tag.id, 'custom:frequent'],
      inventoryTagIds: [tag.id],
      updatedTagIds: [tag.id, 'custom:frequent'],
      create: [tag.name, tag.id],
      update: ['产品与设计', tag.id],
      reorder: [[tag.id, 'custom:frequent'], [tag]],
      delete: [true, tag.id],
    });
    expect(inventory).not.toHaveProperty('categories');
    expect(updateSkillRequest).not.toHaveProperty('categoryId');
  });
});
