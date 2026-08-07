# Skill 管理器多标签实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将单分类完整替换为可持久化的多标签管理、首次扫描确定性打标、标签优先筛选和来源单选下拉，同时保证所有 Skill 源文件不变。

**Architecture:** 共享协议和 `UserStore` 升级到 UserData v2。独立的服务端标签器负责 29 个内置中文标签、评分规则、稳定 ID 和当前 Skill 校准；Store 负责一次性初始化与迁移，确保重扫不覆盖人工修改。React 客户端保留现有并发保护和显式保存机制，把分类状态替换为相互独立的范围、标签、来源和健康状态筛选。

**Tech Stack:** Node.js 22+、TypeScript、Express、React 19、Vite、Lucide React、Vitest、Testing Library、Supertest、Playwright

---

## 文件映射

- `src/shared/types.ts`: replace `Category/categoryId` contracts with `Tag/tagIds`, UserData v2, and tag API payloads.
- `src/server/tagger.ts`: new built-in tag catalog, deterministic IDs, weighted matching, fallbacks, and current-Skill calibration.
- `src/server/store.ts`: v1-to-v2 migration, tag lifecycle, automatic one-time initialization, and retained atomic persistence.
- `src/server/app.ts`: pass complete Skill metadata into reconciliation, merge tag state, and expose tag endpoints.
- `src/client/api.ts`: call the tag endpoints and use tag response types.
- `src/client/inventory.ts`: preference v2 migration, AND tag filtering, source single-select, tag search, and facet counts.
- `src/client/App.tsx`: coordinate tag mutations, invalid-selection cleanup, and existing write/scan guards.
- `src/client/components/Sidebar.tsx`: tag-first navigation with primary single-select and auxiliary multi-select controls.
- `src/client/components/Toolbar.tsx`: keep source as a true single-select dropdown.
- `src/client/components/TagBadges.tsx`: new shared three-tag display used by grid and list views.
- `src/client/components/SkillGrid.tsx`, `SkillList.tsx`: render stable-height tag summaries.
- `src/client/components/DetailPanel.tsx`: searchable checkbox-based multi-tag editor.
- `src/client/components/TagDialog.tsx`: replace `CategoryDialog.tsx` with tag create, rename, order, and delete management.
- `src/client/styles.css`: tag controls, stable card/list dimensions, dialog layout, and responsive behavior.
- `tests/helpers/server-fakes.ts`, `tests/helpers/client-fakes.ts`: v2 fixtures and fake tag API.
- `tests/server/tagger.test.ts`: new deterministic catalog, scoring, calibration, and fallback tests.
- `tests/server/types.test.ts`, `store.test.ts`, `api.test.ts`: v2 contract, migration, persistence, and endpoint coverage.
- `tests/client/inventory.test.ts`, `app.test.tsx`, `editing.test.tsx`: preference migration, tag filtering, and edit lifecycle coverage.
- `tests/e2e/fixture.ts`, `manager.spec.ts`: browser workflows for tagging, AND filters, persistence, and mobile layout.
- `scripts/verify-live-tags.ts`: new read-only production inventory validation.

### Task 1: 将共享分类协议替换为标签协议

**Files:**
- Modify: `src/shared/types.ts`
- Modify: `tests/server/types.test.ts`
- Modify: `tests/helpers/server-fakes.ts`
- Modify: `tests/helpers/client-fakes.ts`

- [ ] **Step 1: Write the failing v2 contract test**

Add a compile-time fixture and runtime assertions that use only tag fields:

```ts
const tag: Tag = {
  id: 'builtin:product-design',
  name: '产品设计',
  ruleKey: 'product-design',
  createdAt: '2026-08-07T00:00:00.000Z',
  updatedAt: '2026-08-07T00:00:00.000Z',
};
const skill: SkillRecord = {
  id: 'make-prd',
  canonicalName: 'make-prd',
  title: 'Make-PRD',
  description: '生成产品需求文档',
  prompt: { text: '帮我生成 PRD', generated: false },
  sources: [],
  favorite: false,
  tagIds: [tag.id, 'builtin:document'],
  note: '',
  warnings: [],
};
const data: UserData = {
  version: 2,
  tags: [tag],
  disabledRuleKeys: [],
  skills: Object.create(null),
  updatedAt: '2026-08-07T00:00:00.000Z',
};
expect(skill.tagIds).toHaveLength(2);
expect(data.version).toBe(2);
```

- [ ] **Step 2: Run the focused test and verify failure**

Run: `npm test -- tests/server/types.test.ts`

Expected: FAIL because `Tag`, `tagIds`, `disabledRuleKeys`, and tag mutation types do not exist.

- [ ] **Step 3: Define the complete v2 shared contract**

Replace category types and payloads with these shapes:

```ts
export interface Tag {
  id: string;
  name: string;
  ruleKey: string | null;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface UserSkillState {
  skillId: string;
  favorite: boolean;
  tagIds: string[];
  tagsInitialized: boolean;
  note: string;
  updatedAt: IsoTimestamp;
  firstSeenAt: IsoTimestamp;
  lastSeenAt: IsoTimestamp;
  missingSince: IsoTimestamp | null;
}

export interface UserData {
  version: 2;
  tags: Tag[];
  disabledRuleKeys: string[];
  skills: Record<string, UserSkillState>;
  updatedAt: IsoTimestamp;
}

export interface UpdateSkillStateRequest {
  favorite?: boolean;
  tagIds?: string[];
  note?: string;
}

export interface CreateTagResponse { tag: Tag }
export interface UpdateTagResponse { tag: Tag }
export interface ReorderTagsRequest { orderedTagIds: string[] }
export interface ReorderTagsResponse { tags: Tag[] }
export interface DeleteTagResponse {
  deletedTagId: string;
  updatedSkillIds: string[];
}
```

Change `SkillRecord.categoryId` to `tagIds: string[]` and `InventoryResponse.categories` to `tags: Tag[]`. Rename the remaining category request types to tag request types.

- [ ] **Step 4: Update shared test fixtures and pass the contract test**

Use `tagIds: []` in raw scan fixtures and `tagsInitialized: true` in persisted client user-state fixtures. Replace `makeClientCategory` with `makeClientTag` and give the default inventory 2-4 valid tags per Skill.

Run: `npm test -- tests/server/types.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit the contract migration**

```bash
git add src/shared/types.ts tests/server/types.test.ts tests/helpers/server-fakes.ts tests/helpers/client-fakes.ts
git commit -m "refactor: define multi-tag data contracts"
```

### Task 2: 建立确定性标签库与分类器

**Files:**
- Create: `src/server/tagger.ts`
- Create: `tests/server/tagger.test.ts`

- [ ] **Step 1: Write failing catalog and classification tests**

Cover deterministic IDs, exactly 29 unique built-ins, platform/output recognition, 2-4 rule results, stable order, and representative current-Skill overrides:

```ts
expect(BUILTIN_TAGS).toHaveLength(29);
expect(new Set(BUILTIN_TAGS.map(({ id }) => id)).size).toBe(29);
expect(builtInTagId('product-design')).toBe('builtin:product-design');

expect(classifySkillRules(makeSkill({ id: 'make-prd', title: 'Make-PRD' }))).toEqual([
  'product-design',
  'writing',
  'document',
]);
expect(classifySkillRules(makeSkill({ id: 'obsidian-markdown' }))).toEqual([
  'knowledge-management',
  'obsidian',
  'document',
]);
expect(classifySkillRules(makeSkill({ id: 'figma-code-connect' }))).toContain(
  'figma',
);
expect(classifySkillRules(makeSkill({ id: 'unknown-empty', description: '' }))).toHaveLength(2);
```

- [ ] **Step 2: Run the tagger test and verify failure**

Run: `npm test -- tests/server/tagger.test.ts`

Expected: FAIL because `src/server/tagger.ts` does not exist.

- [ ] **Step 3: Add the complete built-in catalog**

Define these names in this stable order, with `id = builtin:${ruleKey}`:

```ts
export const BUILTIN_TAG_DEFINITIONS = [
  ['writing', '写作'], ['product-design', '产品设计'],
  ['user-research', '用户研究'], ['research-analysis', '研究分析'],
  ['visual-design', '视觉设计'], ['software-development', '软件开发'],
  ['development-workflow', '开发工作流'], ['debug-testing', '调试测试'],
  ['data-processing', '数据处理'], ['document-processing', '文档处理'],
  ['knowledge-management', '知识管理'], ['automation', '自动化'],
  ['project-collaboration', '项目协作'], ['skill-development', 'Skill 开发'],
  ['codex', 'Codex'], ['openai', 'OpenAI'], ['figma', 'Figma'],
  ['obsidian', 'Obsidian'], ['office', 'Office'],
  ['content-operations', '内容运营'], ['webpage', '网页'],
  ['document', '文档'], ['presentation', '演示文稿'],
  ['spreadsheet', '表格'], ['image', '图片'], ['video', '视频'],
  ['audio', '音频'], ['prototype', '原型'], ['chart', '图表'],
] as const;
```

Export `BUILTIN_TAGS`, `builtInTagId(ruleKey)`, `ensureBuiltInTags(data, now)`, and `classifySkillRules(skill, disabledRuleKeys?)`. The classifier returns stable rule keys, not tag IDs; the Store resolves each rule key to the current Tag ID so a migrated legacy ID remains canonical.

- [ ] **Step 4: Implement weighted rules, calibration, and fallback**

Normalize `id`, title, description, prompt, source kinds, plugin name, and marketplace. Score exact platform/output terms above generic task words. Use stable catalog order for ties. Add explicit overrides for current ambiguous IDs including:

```ts
const CURRENT_SKILL_OVERRIDES: Readonly<Record<string, readonly string[]>> = {
  'dianzi-pinggu': ['product-design', 'research-analysis'],
  'fangan-tiaoci': ['product-design', 'research-analysis'],
  'fangxiang-panduan': ['product-design', 'research-analysis'],
  'haodazi-prototype-design': ['product-design', 'visual-design', 'prototype', 'figma'],
  'make-prd': ['product-design', 'writing', 'document'],
  'pm-make': ['product-design', 'research-analysis', 'document'],
  'pmf-fangxiang-pinggu': ['user-research', 'research-analysis', 'product-design'],
  'xuqiu-kuaiping': ['product-design', 'research-analysis'],
  'xuqiu-youxianji-panduan': ['product-design', 'research-analysis'],
  'weekly-report-generator': ['writing', 'content-operations', 'document'],
  'video-to-subtitle-summary': ['video', 'audio', 'content-operations'],
};
```

After removing disabled rules, de-duplicate and clamp to 2-4 rule keys. If fewer than two rules score, append `development-workflow` for technical/plugin Skills or `automation` and `project-collaboration` for general Skills.

- [ ] **Step 5: Pass classifier tests and commit**

Run: `npm test -- tests/server/tagger.test.ts`

Expected: PASS with stable results on repeated runs and no unknown rule keys.

```bash
git add src/server/tagger.ts tests/server/tagger.test.ts
git commit -m "feat: classify skills with built-in tags"
```

### Task 3: 迁移 UserData 并持久化标签生命周期

**Files:**
- Modify: `src/server/store.ts`
- Modify: `tests/server/store.test.ts`

- [ ] **Step 1: Write failing v1 migration tests**

Write a literal v1 JSON file with categories, a categorized Skill, an uncategorized Skill, favorite, note, and timestamps. Assert load writes v2 atomically and keeps the old category ID when its name matches a built-in:

```ts
expect(migrated).toMatchObject({
  version: 2,
  disabledRuleKeys: [],
  tags: [expect.objectContaining({
    id: 'legacy-product',
    name: '产品设计',
    ruleKey: 'product-design',
  })],
});
expect(migrated.skills['make-prd']).toMatchObject({
  favorite: true,
  tagIds: ['legacy-product'],
  tagsInitialized: false,
  note: 'keep me',
});
```

Add failure tests proving malformed v1 data leaves the original file byte-for-byte unchanged.

- [ ] **Step 2: Write failing tag CRUD and one-time initialization tests**

Test custom tag creation, NFKC/case-insensitive uniqueness, rename, complete ordering, deletion cleanup, `disabledRuleKeys`, unknown/duplicate `tagIds`, and initialization behavior:

```ts
await store.reconcileSeenSkills([makeSkill({ id: 'make-prd' })]);
const initialized = await store.load();
expect(initialized.skills['make-prd']!.tagIds).toHaveLength(3);
await store.updateSkill('make-prd', { tagIds: ['builtin:document'] });
await store.reconcileSeenSkills([makeSkill({ id: 'make-prd' })]);
expect((await store.load()).skills['make-prd']!.tagIds).toEqual(['builtin:document']);
```

- [ ] **Step 3: Run store tests and verify failure**

Run: `npm test -- tests/server/store.test.ts`

Expected: FAIL on unsupported v1, missing tag methods, and the old ID-only reconcile signature.

- [ ] **Step 4: Implement v2 load and migration before publishing memory state**

Set `STORE_VERSION = 2`. Add strict `validateV1UserData`, `validateV2UserData`, and `migrateV1`. In `load`, validate first, write the complete migrated document through the existing temporary-file/fsync/rename transaction, and only then assign `#data`.

For migrated Skills, preserve the legacy category tag first, merge classifier results in score order, de-duplicate, and clamp to 2-4 during the next successful reconciliation. Never remove the migrated tag to satisfy the upper bound.

- [ ] **Step 5: Implement tag CRUD and full-metadata reconciliation**

Rename methods to `createTag`, `renameTag`, `reorderTags`, and `deleteTag`. Change reconciliation to:

```ts
async reconcileSeenSkills(seenSkills: readonly SkillRecord[]): Promise<UserData>
```

Ensure enabled built-ins exist before classification. Treat an existing Tag with the same `ruleKey` as canonical, even when its ID came from a v1 category, and do not create the default ID beside it. Resolve classifier rule keys through this canonical map. Initialize only states where `tagsInitialized === false`, then set it to true. `updateSkill(..., { tagIds })` also sets `tagsInitialized = true`. Deleting a built-in adds its `ruleKey` to `disabledRuleKeys`; deleting a custom tag does not.

- [ ] **Step 6: Run store tests and commit**

Run: `npm test -- tests/server/store.test.ts`

Expected: PASS for v1 migration, failure preservation, tag lifecycle, one-time initialization, retention, and atomic rollback.

```bash
git add src/server/store.ts tests/server/store.test.ts
git commit -m "feat: migrate and persist skill tags"
```

### Task 4: 将分类 API 替换为标签 API

**Files:**
- Modify: `src/server/app.ts`
- Modify: `src/client/api.ts`
- Modify: `tests/server/api.test.ts`

- [ ] **Step 1: Write failing API tests for the v2 inventory and tag endpoints**

Replace category route cases with:

```ts
['POST', '/api/tags', { name: '调研' }],
['PATCH', '/api/tags/custom%3Aresearch', { name: '研究' }],
['PUT', '/api/tags/order', { orderedTagIds: [] }],
['DELETE', '/api/tags/custom%3Aresearch', { confirm: true }],
```

Assert `GET /api/inventory` returns `tags` and every Skill has `tagIds`; PATCH Skill rejects unknown fields, duplicate tag IDs, and unknown tag IDs. Assert deleting an encoded built-in tag removes only that ID and disables its rule.

- [ ] **Step 2: Run API tests and verify failure**

Run: `npm test -- tests/server/api.test.ts`

Expected: FAIL because the service still exposes category endpoints and merges `categoryId`.

- [ ] **Step 3: Integrate full Skill reconciliation and v2 inventory merging**

Call `deps.store.reconcileSeenSkills(scanned.skills)`. Merge `favorite`, `tagIds`, and `note` into both `InventoryResponse.skills` and `scan.skills`; return `tags: userData.tags`.

- [ ] **Step 4: Add strict tag routes and client calls**

Expose `POST /api/tags`, `PATCH /api/tags/:id`, `PUT /api/tags/order`, and `DELETE /api/tags/:id`. Keep token, exact-key, body-size, loopback, origin, serialization, and error mapping behavior unchanged. Rename client methods to `createTag`, `renameTag`, `reorderTags`, and `deleteTag`.

- [ ] **Step 5: Run API tests and commit**

Run: `npm test -- tests/server/api.test.ts`

Expected: PASS, including encoded IDs, authentication, confirmation, and stable `TAG_NOT_FOUND`/`INVALID_INPUT` errors.

```bash
git add src/server/app.ts src/client/api.ts tests/server/api.test.ts
git commit -m "feat: expose multi-tag manager api"
```

### Task 5: 增加偏好 v2 与标签 AND 筛选

**Files:**
- Modify: `src/client/inventory.ts`
- Modify: `tests/client/inventory.test.ts`

- [ ] **Step 1: Write failing filter and preference migration tests**

Cover tag-name search, independent favorites/untagged scope, source single-select, AND matching, facet counts, invalid tag cleanup, and old preference migration:

```ts
expect(filterSkills(skills, {
  query: '', source: null, health: [], scope: 'all',
  selectedTagIds: ['product', 'document'], tagNames,
}).map(({ id }) => id)).toEqual(['make-prd']);

expect(loadPreferences(storageWithV1({
  version: 1,
  view: 'list',
  sources: ['codex'],
  health: [],
  collection: { kind: 'category', categoryId: 'product' },
}))).toMatchObject({
  version: 2,
  view: 'list',
  source: 'codex',
  scope: 'all',
  selectedTagIds: ['product'],
});
```

Assert that multiple legacy sources migrate to `source: null` and `uncategorized` migrates to `scope: 'untagged'`. `loadPreferences` first reads the v2 key and, when absent, reads `codex-skill-manager:inventory:v1`, migrates it in memory, and lets the existing save effect persist v2.

- [ ] **Step 2: Run inventory tests and verify failure**

Run: `npm test -- tests/client/inventory.test.ts`

Expected: FAIL because preferences and filtering still use categories and source arrays.

- [ ] **Step 3: Implement the v2 preference and filter model**

Use:

```ts
export interface InventoryPreferences {
  version: 2;
  view: 'grid' | 'list';
  source: SourceKind | null;
  health: HealthFilter[];
  scope: 'all' | 'favorites' | 'untagged';
  selectedTagIds: string[];
}
export const PREFERENCES_KEY = 'codex-skill-manager:inventory:v2';
```

The filter requires `selectedTagIds.every(id => skill.tagIds.includes(id))`. Search concatenates all associated tag names. Facet counts ignore the candidate tag itself while retaining all other selected tags.

- [ ] **Step 4: Run inventory tests and commit**

Run: `npm test -- tests/client/inventory.test.ts`

Expected: PASS for migrations, AND filtering, search, and counts.

```bash
git add src/client/inventory.ts tests/client/inventory.test.ts
git commit -m "feat: filter skills by multiple tags"
```

### Task 6: 构建标签优先导航与共用标签摘要

**Files:**
- Create: `src/client/components/TagBadges.tsx`
- Modify: `src/client/components/Sidebar.tsx`
- Modify: `src/client/components/Toolbar.tsx`
- Modify: `src/client/components/SkillGrid.tsx`
- Modify: `src/client/components/SkillList.tsx`
- Modify: `src/client/styles.css`
- Modify: `tests/client/app.test.tsx`

- [ ] **Step 1: Write failing interaction and display tests**

Assert primary tag clicks select only that tag, clicking the sole selected tag clears it, auxiliary controls add/remove tags without clearing others, AND results update, source exists only in the toolbar, and cards/lists show the first three ordered tags plus `+N`.

```ts
fireEvent.click(screen.getByRole('button', { name: /产品设计，.*项/ }));
expect(screen.getByRole('button', { name: /产品设计，.*项/ })).toHaveAttribute(
  'aria-current', 'page',
);
fireEvent.click(screen.getByRole('checkbox', { name: '加入组合筛选 文档' }));
expect(screen.getByTestId('inventory-results').getAllByRole('button')).toHaveLength(1);
expect(screen.queryByRole('group', { name: '来源筛选' })).not.toBeInTheDocument();
```

- [ ] **Step 2: Run the focused client test and verify failure**

Run: `npm test -- tests/client/app.test.tsx`

Expected: FAIL because the sidebar and result views still render categories and sources.

- [ ] **Step 3: Implement sidebar single-select-first behavior**

Render `全部技能`, `收藏`, `无标签`, then all tags, then status. Each tag row contains a primary button and an icon/checkbox auxiliary control. The primary callback receives `[id]` or `[]`; the auxiliary callback toggles only that ID. Set dynamic accessible names to `加入组合筛选 ${name}` and `移出组合筛选 ${name}`.

- [ ] **Step 4: Implement shared tag summaries and source single-select**

`TagBadges` maps Skill tag IDs through ordered inventory tags, renders at most three, and renders `+${count - 3}` when needed. Pass tags into both views. Change `Toolbar` props to `source: SourceKind | null` and `onSourceChange`; remove the synthetic `multiple` option.

- [ ] **Step 5: Add stable responsive styling and pass tests**

Give `.skill-tags` a fixed two-line grid/card region and a single-line list region; chips use neutral borders, maximum widths, ellipsis, and no color customization. Keep source badges separate from tag chips.

Run: `npm test -- tests/client/app.test.tsx`

Expected: PASS.

- [ ] **Step 6: Commit navigation and display**

```bash
git add src/client/components/TagBadges.tsx src/client/components/Sidebar.tsx src/client/components/Toolbar.tsx src/client/components/SkillGrid.tsx src/client/components/SkillList.tsx src/client/styles.css tests/client/app.test.tsx
git commit -m "feat: add tag-first inventory navigation"
```

### Task 7: 将分类编辑替换为多标签编辑

**Files:**
- Create: `src/client/components/TagDialog.tsx`
- Delete: `src/client/components/CategoryDialog.tsx`
- Modify: `src/client/components/DetailPanel.tsx`
- Modify: `src/client/styles.css`
- Modify: `tests/client/editing.test.tsx`

- [ ] **Step 1: Write failing detail and management tests**

Test searchable tag checkboxes, keyboard operation, dirty reset/save, exact delete counts, preservation of other tags, built-in/custom tag management, focus trap, failed writes, and pending-write guards:

```ts
fireEvent.click(screen.getByRole('checkbox', { name: '文档' }));
fireEvent.click(screen.getByRole('checkbox', { name: '写作' }));
fireEvent.click(screen.getByRole('button', { name: '保存' }));
await waitFor(() => expect(api.updateSkill).toHaveBeenCalledWith('pm-make', {
  tagIds: ['builtin:document', 'builtin:writing'],
  note: 'PRD 前使用',
}));
```

- [ ] **Step 2: Run editing tests and verify failure**

Run: `npm test -- tests/client/editing.test.tsx`

Expected: FAIL because detail editing is single-category and the management dialog uses category APIs.

- [ ] **Step 3: Implement the searchable detail tag editor**

Store a local `tagIds` array, canonicalize it into inventory tag order before dirty comparison and save, filter tags by normalized search text, and render checkboxes in the same order. Submit `{ tagIds, note }`; reset restores both from the current Skill. Keep favorite immediate-save and note/tag explicit-save behavior unchanged.

- [ ] **Step 4: Implement `TagDialog` from the existing modal lifecycle**

Rename all visible text, props, classes where useful, and mutation callbacks. Delete confirmation says `删除“{name}”后，{count} 个技能将移除此标签。` It must not imply Skills become untagged, because other tag relationships remain.

- [ ] **Step 5: Run editing tests and commit**

Run: `npm test -- tests/client/editing.test.tsx`

Expected: PASS for multi-tag drafts, create/rename/reorder/delete, focus, failure retry, and lifecycle guards.

```bash
git add src/client/components/TagDialog.tsx src/client/components/DetailPanel.tsx src/client/styles.css tests/client/editing.test.tsx
git rm src/client/components/CategoryDialog.tsx
git commit -m "feat: edit and manage skill tags"
```

### Task 8: 重接 App 状态并保留并发保护

**Files:**
- Modify: `src/client/App.tsx`
- Modify: `tests/client/app.test.tsx`
- Modify: `tests/client/editing.test.tsx`

- [ ] **Step 1: Add failing App orchestration tests**

Assert inventory refresh removes nonexistent selected tag IDs, tag deletion patches every affected Skill, source is single-select, a dirty detail blocks tag management/rescan, and tag writes remain serialized with scans and Skill writes.

- [ ] **Step 2: Run App tests and verify failure**

Run: `npm test -- tests/client/app.test.tsx tests/client/editing.test.tsx`

Expected: FAIL on remaining category state and mutation names.

- [ ] **Step 3: Replace category orchestration with tag orchestration**

Rename dialog/busy/error/revision refs to tag equivalents. Compute tag counts over the complete inventory. On accepted inventory, remove invalid `selectedTagIds`. On deletion, remove only the deleted ID from every returned `updatedSkillIds` record and from preferences. Pass tags to Sidebar, grid/list, DetailPanel, and TagDialog.

- [ ] **Step 4: Preserve existing scan/write guards with tag wording**

Keep mutation IDs, generation checks, optimistic favorite rollback, explicit Skill save, and modal focus restoration unchanged. Replace messages such as `请等待分类修改完成后再扫描` with tag equivalents.

- [ ] **Step 5: Run client suites and commit**

Run: `npm test -- tests/client`

Expected: PASS with no `Category`, `categoryId`, `categories`, or `uncategorized` usage under `src/client`.

```bash
git add src/client/App.tsx tests/client/app.test.tsx tests/client/editing.test.tsx
git commit -m "refactor: coordinate multi-tag client state"
```

### Task 9: 更新浏览器流程与响应式验收

**Files:**
- Modify: `tests/e2e/fixture.ts`
- Modify: `tests/e2e/manager.spec.ts`
- Modify: `src/client/styles.css`

- [ ] **Step 1: Update E2E expectations before implementation fixes**

The browser flow must verify: initial 2-4 automatic tags, source dropdown single-select, primary tag toggle, auxiliary two-tag AND filtering, `+N`, tag search, detail multi-tag persistence after reload, tag CRUD/order/delete, manual tag removal surviving rescan, and no source-file changes.

- [ ] **Step 2: Run E2E and capture the first failure**

Run: `npm run test:e2e`

Expected: FAIL at the first old category selector or missing tag control.

- [ ] **Step 3: Finish desktop, 950/949, and 390x844 layout rules**

Keep tag rows and auxiliary controls non-overlapping; allow tag names to wrap in management only; constrain detail checkbox lists with internal scrolling; ensure cards and rows do not change size when selected tags or `+N` change.

- [ ] **Step 4: Run E2E and commit**

Run: `npm run test:e2e`

Expected: PASS at 1440x900, the 950/949 detail transition, 820x900, and 390x844 with nonblank screenshots and unchanged Skill source hashes.

```bash
git add tests/e2e/fixture.ts tests/e2e/manager.spec.ts src/client/styles.css
git commit -m "test: verify multi-tag browser workflows"
```

### Task 10: 验证当前全部 Skill 并重新安装本地服务

**Files:**
- Create: `scripts/verify-live-tags.ts`
- Create: `tests/scripts/verify-live-tags.test.ts`

- [ ] **Step 1: Write failing validator tests**

Export a pure `validateLiveInventory` contract and test valid inventory plus catalog-size, 1/5-tag, and unknown-ID failures:

```ts
import { makeClientInventory, makeClientSkill } from '../helpers/client-fakes.js';

expect(() => validateLiveInventory(makeClientInventory())).not.toThrow();
expect(() => validateLiveInventory(makeClientInventory({ tags: [] }))).toThrow(
  'Tag catalog size',
);
expect(() => validateLiveInventory(makeClientInventory({
  skills: [makeClientSkill({ id: 'bad', tagIds: ['builtin:writing'] })],
}))).toThrow('bad');
```

- [ ] **Step 2: Run the validator test and verify failure**

Run: `npm test -- tests/scripts/verify-live-tags.test.ts`

Expected: FAIL because `scripts/verify-live-tags.ts` does not exist.

- [ ] **Step 3: Add the read-only live tag validator**

Fetch `http://127.0.0.1:43127/api/inventory` and fail unless:

```ts
if (inventory.tags.length < 20 || inventory.tags.length > 30) throw new Error('Tag catalog size');
const known = new Set(inventory.tags.map(({ id }) => id));
for (const skill of inventory.skills) {
  if (skill.tagIds.length < 2 || skill.tagIds.length > 4) throw new Error(skill.id);
  if (skill.tagIds.some((id) => !known.has(id))) throw new Error(skill.id);
}
```

Print one tab-separated line per Skill with ID and resolved Chinese tag names, followed by totals. Do not write Skill files or user data.

- [ ] **Step 4: Pass the validator test and complete pre-install verification**

Run: `npm test -- tests/scripts/verify-live-tags.test.ts`

Expected: PASS for valid and invalid inventories.

Run: `npm run check`

Expected: all Vitest, typecheck, build, and Playwright checks PASS.

- [ ] **Step 5: Snapshot sources, install, and verify service health**

Run: `npx tsx scripts/smoke-scan.ts`

Expected: summary ends with `Skill source files unchanged`.

Run: `bash scripts/install-service.sh`

Expected: LaunchAgent rebuilds and health check succeeds on `127.0.0.1:43127`.

Run: `npx tsx scripts/verify-live-tags.ts`

Expected: every currently discovered Skill prints 2-4 valid Chinese tags and the catalog total is 29 unless a user-deleted built-in is intentionally recorded in `disabledRuleKeys`.

- [ ] **Step 6: Verify manual priority and source immutability**

In the local browser, remove one initialized tag from a Skill, save, rescan, and verify the tag does not return. Create and delete a temporary custom tag and verify only associations change. Run `npx tsx scripts/smoke-scan.ts` again.

Expected: manual changes persist, `Skill source files unchanged` prints again, and no `SKILL.md`, `agents/openai.yaml`, directory, or symlink is modified.

- [ ] **Step 7: Commit verification tooling**

```bash
git add scripts/verify-live-tags.ts tests/scripts/verify-live-tags.test.ts
git commit -m "test: validate live skill tag assignments"
```

## 规格覆盖自检

- 数据模型、稳定 ID 与 v1 迁移：Task 1、Task 3。
- 29 个标签、当前 Skill 校准、以后新 Skill 自动打标签：Task 2、Task 3、Task 10。
- 人工优先、删除内置规则后不重建：Task 3、Task 9、Task 10。
- 标签新建、重命名、排序、删除与 API：Task 3、Task 4、Task 7、Task 8。
- 标签快速单选、多选辅助、AND 语义和动态计数：Task 5、Task 6、Task 8。
- 来源单选下拉、搜索标签名称、偏好迁移：Task 5、Task 6。
- 卡片和列表最多显示 3 个标签并提供 `+N`：Task 6、Task 9。
- 详情多标签编辑、显式保存与脏状态保护：Task 7、Task 8。
- 错误处理、串行写入、扫描失败保留：Task 3、Task 4、Task 8。
- 桌面、窄屏、390x844 移动端与 Skill 源文件只读验收：Task 9、Task 10。

自检未发现遗漏项。
