# Skill Inventory UI Refinements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make inventory counts stable, add persisted list/chip tag navigation, isolate desktop tag scrolling, equalize grid cards, and show source totals in better-spaced native selects.

**Architecture:** Continue using the existing client inventory, preference, Sidebar, and Toolbar boundaries. Derive one unfiltered catalog count object in App, extend the existing v2 preference parser compatibly, render the two tag modes inside a dedicated tag-scroll region, and enforce geometry through focused CSS plus real-browser assertions. No server, Store, scanner, tagger, or Skill source behavior changes.

**Tech Stack:** React 19, TypeScript, Vitest, Testing Library, CSS, Lucide React, Playwright, Vite, Express local service scripts.

---

### Task 1: Use Stable Catalog Counts And Show Source Totals

**Files:**
- Modify: `src/client/App.tsx`
- Modify: `src/client/components/Toolbar.tsx`
- Modify: `tests/client/app.test.tsx`
- Modify: `tests/client/tag-components.test.tsx`

- [ ] **Step 1: Write failing App tests for stable tag and source counts**

Add a test that renders an inventory containing tagged Skills from multiple sources, records the initial tag labels, then changes source, health, query, and tag filters. The same labels must remain present after every filter change:

```tsx
const writing = screen.getByRole('button', { name: '写作，3 项' });
fireEvent.click(screen.getByRole('button', { name: '产品设计，2 项' }));
expect(writing).toHaveAccessibleName('写作，3 项');

fireEvent.change(screen.getByRole('combobox', { name: '工具栏来源筛选' }), {
  target: { value: 'plugin' },
});
expect(screen.getByRole('button', { name: '写作，3 项' })).toBeInTheDocument();
```

Add assertions that source options expose complete-inventory totals and do not change after filters:

```tsx
const source = screen.getByRole('combobox', { name: '工具栏来源筛选' });
expect(within(source).getByRole('option', { name: '全部来源（4）' })).toBeInTheDocument();
expect(within(source).getByRole('option', { name: 'Codex（2）' })).toBeInTheDocument();
expect(within(source).getByRole('option', { name: '插件（2）' })).toBeInTheDocument();
```

- [ ] **Step 2: Run the App tests and verify RED**

Run:

```bash
npm test -- tests/client/app.test.tsx
```

Expected: FAIL because App passes `deriveFacetCounts` output and Toolbar option text has no counts.

- [ ] **Step 3: Write failing Toolbar component tests**

Extend `toolbarProps` with catalog counts and assert exact option labels while keeping `aria-label="工具栏来源筛选"` and single-select behavior:

```tsx
const sourceSelect = screen.getByRole('combobox', {
  name: '工具栏来源筛选',
});
expect(within(sourceSelect).getAllByRole('option').map((option) => option.textContent))
  .toEqual([
    '全部来源（8）',
    'Codex（2）',
    'Agents（1）',
    'CC Switch（1）',
    '插件（2）',
    '自定义（2）',
  ]);
```

- [ ] **Step 4: Run the Toolbar tests and verify RED**

Run:

```bash
npm test -- tests/client/tag-components.test.tsx
```

Expected: FAIL because `ToolbarProps` has no `counts` property and options omit totals.

- [ ] **Step 5: Derive unfiltered catalog counts once in App**

Replace the displayed facet-count derivation with the existing full-inventory primitive:

```tsx
const catalogCounts = deriveInventoryCounts(inventory.skills, inventory.tags);
```

Pass `catalogCounts` to Sidebar and Toolbar. Keep `filterSkills` unchanged for visible results. Do not change query, scope, source, health, or AND-filter semantics.

- [ ] **Step 6: Render exact source option totals**

Add `counts: InventoryCounts` to `ToolbarProps` and render stable labels:

```tsx
<option value="all">全部来源（{counts.all}）</option>
<option value="codex">Codex（{counts.sources.codex}）</option>
<option value="agents">Agents（{counts.sources.agents}）</option>
<option value="cc-switch">CC Switch（{counts.sources['cc-switch']}）</option>
<option value="plugin">插件（{counts.sources.plugin}）</option>
<option value="custom">自定义（{counts.sources.custom}）</option>
```

- [ ] **Step 7: Pass focused client tests**

Run:

```bash
npm test -- tests/client/app.test.tsx tests/client/tag-components.test.tsx tests/client/inventory.test.ts
```

Expected: PASS with stable tag, scope, health, and source numbers while visible results still change.

- [ ] **Step 8: Commit stable catalog counts**

```bash
git add src/client/App.tsx src/client/components/Toolbar.tsx tests/client/app.test.tsx tests/client/tag-components.test.tsx
git commit -m "fix: keep inventory facet totals stable"
```

### Task 2: Add Persisted List And Chip Tag Modes

**Files:**
- Modify: `src/client/inventory.ts`
- Modify: `src/client/App.tsx`
- Modify: `src/client/components/Sidebar.tsx`
- Modify: `tests/client/inventory.test.ts`
- Modify: `tests/client/app.test.tsx`
- Modify: `tests/client/tag-components.test.tsx`

- [ ] **Step 1: Write failing preference tests**

Add the display type and expected preference behavior to tests:

```ts
expect(DEFAULT_PREFERENCES).toMatchObject({ tagDisplay: 'list' });

savePreferences(storage, {
  ...DEFAULT_PREFERENCES,
  tagDisplay: 'chips',
});
expect(loadPreferences(storage).tagDisplay).toBe('chips');
```

Cover missing and invalid values without wiping other valid fields:

```ts
const raw = JSON.stringify({
  version: 2,
  view: 'list',
  source: 'plugin',
  health: ['warning'],
  scope: 'favorites',
  selectedTagIds: ['product'],
  tagDisplay: 'unknown',
});
expect(loadPreferences({ getItem: () => raw })).toEqual({
  version: 2,
  view: 'list',
  source: 'plugin',
  health: ['warning'],
  scope: 'favorites',
  selectedTagIds: ['product'],
  tagDisplay: 'list',
});
```

- [ ] **Step 2: Run preference tests and verify RED**

Run:

```bash
npm test -- tests/client/inventory.test.ts
```

Expected: FAIL because `InventoryPreferences` and defaults have no `tagDisplay`.

- [ ] **Step 3: Extend v2 preferences compatibly**

Add the type without changing the storage key or version:

```ts
export type TagDisplayMode = 'list' | 'chips';

export interface InventoryPreferences {
  version: 2;
  view: ViewMode;
  tagDisplay: TagDisplayMode;
  source: SourceKind | null;
  health: HealthFilter[];
  scope: ScopeFilter;
  selectedTagIds: string[];
}
```

Set `tagDisplay: 'list'` in defaults and legacy migration. In `parseV2Preferences`, preserve all otherwise-valid fields and normalize display mode with:

```ts
tagDisplay: value.tagDisplay === 'chips' ? 'chips' : 'list',
```

- [ ] **Step 4: Write failing Sidebar mode tests**

Extend `SidebarProps` test fixtures with `tagDisplay` and `onTagDisplayChange`. Test pressed states and mode callbacks:

```tsx
expect(screen.getByRole('button', { name: '列表样式' }))
  .toHaveAttribute('aria-pressed', 'true');
fireEvent.click(screen.getByRole('button', { name: '标签样式' }));
expect(onTagDisplayChange).toHaveBeenCalledWith('chips');
```

In chip mode assert that no auxiliary checkboxes exist and a tag click still reports `onTagPrimary(tag.id)`:

```tsx
render(<Sidebar {...sidebarProps} tagDisplay="chips" />);
expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
fireEvent.click(screen.getByRole('button', { name: '原型安全，1 项' }));
expect(onTagPrimary).toHaveBeenCalledWith('__proto__');
```

- [ ] **Step 5: Run Sidebar tests and verify RED**

Run:

```bash
npm test -- tests/client/tag-components.test.tsx
```

Expected: FAIL because Sidebar has no display control and always renders checkboxes.

- [ ] **Step 6: Implement the accessible display control and chip rendering**

Import Lucide `List` and `Tags` icons. Add a header and segmented control:

```tsx
<div className="tag-section-header">
  <h2>标签</h2>
  <div className="tag-display-control" role="group" aria-label="标签显示方式">
    <button type="button" title="列表样式" aria-label="列表样式"
      aria-pressed={tagDisplay === 'list'}
      onClick={() => onTagDisplayChange('list')}>
      <List aria-hidden="true" size={14} />
    </button>
    <button type="button" title="标签样式" aria-label="标签样式"
      aria-pressed={tagDisplay === 'chips'}
      onClick={() => onTagDisplayChange('chips')}>
      <Tags aria-hidden="true" size={14} />
    </button>
  </div>
</div>
```

Wrap tag items in `.tag-scroll-region`. Render `.tag-filter-row` plus checkbox only for list mode; render `.tag-filter-chip` primary buttons for chip mode.

- [ ] **Step 7: Write failing App transition tests**

Cover confirmed selection behavior:

```tsx
// Two selected list tags are cleared when chips are selected.
const allSkillCount = inventory.skills.length;
fireEvent.click(screen.getByRole('checkbox', { name: '加入组合筛选 产品设计' }));
fireEvent.click(screen.getByRole('checkbox', { name: '加入组合筛选 写作' }));
fireEvent.click(screen.getByRole('button', { name: '标签样式' }));
expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
expect(screen.getByTestId('inventory-results').querySelectorAll('.skill-card'))
  .toHaveLength(allSkillCount);
```

Add a separate case where one selected tag survives the mode change, another chip replaces it, and clicking the active chip clears it.

- [ ] **Step 8: Run App tests and verify RED**

Run:

```bash
npm test -- tests/client/app.test.tsx
```

Expected: FAIL because App neither persists display mode nor clears multi-selection during the transition.

- [ ] **Step 9: Coordinate display mode in App**

Pass display props to Sidebar and update preferences atomically:

```tsx
onTagDisplayChange={(tagDisplay) =>
  setPreferences((current) => ({
    ...current,
    tagDisplay,
    selectedTagIds:
      tagDisplay === 'chips' && current.selectedTagIds.length > 1
        ? []
        : current.selectedTagIds,
  }))
}
```

Keep the existing primary selection handler so chip selection remains replace-or-clear single selection.

- [ ] **Step 10: Pass all client behavior tests**

Run:

```bash
npm test -- tests/client/inventory.test.ts tests/client/tag-components.test.tsx tests/client/app.test.tsx
```

Expected: PASS for preferences, both display modes, mode transitions, and stable counts.

- [ ] **Step 11: Commit tag display modes**

```bash
git add src/client/inventory.ts src/client/App.tsx src/client/components/Sidebar.tsx tests/client/inventory.test.ts tests/client/app.test.tsx tests/client/tag-components.test.tsx
git commit -m "feat: add list and chip tag navigation"
```

### Task 3: Isolate Sidebar Scrolling And Stabilize Geometry

**Files:**
- Modify: `src/client/styles.css`
- Modify: `tests/client/tag-components.test.tsx`

- [ ] **Step 1: Write failing CSS contract tests**

Add focused assertions for desktop sidebar containment, tag-only scrolling, stable cards, chip wrapping, and select inset:

```ts
expect(clientStyles).toMatch(
  /\.sidebar\s*\{[^}]*height:\s*calc\(100vh - 54px\);[^}]*overflow:\s*hidden;/u,
);
expect(clientStyles).toMatch(
  /\.tag-scroll-region\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior:\s*contain;/u,
);
expect(clientStyles).toMatch(
  /\.tag-chip-list\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*wrap;/u,
);
expect(clientStyles).toMatch(
  /\.skill-grid\s*\{[^}]*grid-auto-rows:\s*var\(--skill-card-height\);/u,
);
expect(clientStyles).toMatch(
  /\.toolbar select\s*\{[^}]*padding:\s*0 38px 0 10px;/u,
);
```

- [ ] **Step 2: Run CSS contract tests and verify RED**

Run:

```bash
npm test -- tests/client/tag-components.test.tsx
```

Expected: FAIL because the whole sidebar scrolls, cards have only a minimum height, chips do not exist, and select right padding is 28px.

- [ ] **Step 3: Implement desktop sidebar containment**

Use explicit zero-minimum grid rows:

```css
.sidebar {
  display: grid;
  height: calc(100vh - 54px);
  min-height: 0;
  grid-template-rows: 32px minmax(0, 1fr);
  overflow: hidden;
}

.sidebar nav {
  display: grid;
  min-height: 0;
  grid-template-rows: auto minmax(0, 1fr) auto;
}

.tag-nav {
  min-height: 0;
  grid-template-rows: auto minmax(0, 1fr);
}

.tag-scroll-region {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
```

Keep the tag header outside `.tag-scroll-region`. Reset sidebar height, grid, and overflow under the existing `max-width: 899px` media query.

- [ ] **Step 4: Implement list and wrapping chip geometry**

Use a compact control and wrapping container:

```css
.tag-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.tag-chip-list {
  display: flex;
  align-content: flex-start;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 6px;
}

.tag-filter-chip {
  display: inline-flex;
  width: auto;
  min-height: 30px;
  padding: 5px 9px;
}
```

At mobile widths, make the chip tag section one `calc(100vw - 24px)` segment and keep `.tag-scroll-region` vertically unscrolled. The chip list wraps within that bounded width.

- [ ] **Step 5: Enforce one card height**

Define one shared variable and make both list item and article fill it:

```css
.skill-grid {
  --skill-card-height: 224px;
  grid-auto-rows: var(--skill-card-height);
}

.skill-grid > li,
.skill-card {
  height: 100%;
}

.skill-card {
  min-height: 0;
  overflow: hidden;
}

.skill-card-header {
  height: 24px;
  overflow: hidden;
}
```

Do not alter `.skill-row` sizing. Preserve existing tag, title, description, and prompt truncation.

- [ ] **Step 6: Increase native select disclosure inset**

Increase right padding and allow counted source labels to fit:

```css
.toolbar select {
  max-width: 160px;
  padding: 0 38px 0 10px;
}
```

Keep mobile `width: 100%` behavior and existing select height.

- [ ] **Step 7: Pass component and type checks**

Run:

```bash
npm test -- tests/client/tag-components.test.tsx tests/client/app.test.tsx
npm run typecheck
```

Expected: PASS with no new TypeScript or DOM accessibility errors.

- [ ] **Step 8: Commit geometry changes**

```bash
git add src/client/styles.css tests/client/tag-components.test.tsx
git commit -m "fix: stabilize inventory navigation geometry"
```

### Task 4: Verify Browser Workflows And Reinstall The Live Service

**Files:**
- Modify: `tests/e2e/manager.spec.ts`

- [ ] **Step 1: Write failing E2E assertions for stable totals and mode transitions**

In the initial desktop flow, capture source option text and all tag accessible names before filtering. Select a tag, add a second list-mode tag, change source and health, and assert the captured totals do not change.

```ts
const stableSourceOptions = await page
  .getByRole('combobox', { name: '工具栏来源筛选' })
  .locator('option')
  .allTextContents();
const stableTagLabels = await page
  .getByRole('group', { name: '标签筛选' })
  .locator('.tag-primary-button')
  .evaluateAll((buttons) =>
    buttons.map((button) => button.getAttribute('aria-label')),
  );
```

Then switch to chips and assert:

```ts
await page.getByRole('button', { name: '标签样式' }).click();
await expect(page.getByRole('group', { name: '标签筛选' }).getByRole('checkbox'))
  .toHaveCount(0);
await expect(resultButtons(page)).toHaveCount(4);
```

Select two different chips in sequence and verify the second replaces the first.

```ts
const userResearchCount = inventory.skills.filter((skill) =>
  skill.tagIds.includes('builtin:user-research'),
).length;
const automationCount = inventory.skills.filter((skill) =>
  skill.tagIds.includes('builtin:automation'),
).length;
const userResearchLabel = `用户研究，${userResearchCount} 项`;
const automationLabel = `自动化，${automationCount} 项`;
await page.getByRole('button', { name: userResearchLabel }).click();
await page.getByRole('button', { name: automationLabel }).click();
await expect(page.getByRole('button', { name: userResearchLabel }))
  .toHaveAttribute('aria-pressed', 'false');
await expect(page.getByRole('button', { name: automationLabel }))
  .toHaveAttribute('aria-pressed', 'true');
expect(await page.getByRole('combobox', { name: '工具栏来源筛选' })
  .locator('option').allTextContents()).toEqual(stableSourceOptions);
expect(await page.getByRole('group', { name: '标签筛选' })
  .locator('.tag-filter-chip').evaluateAll((buttons) =>
    buttons.map((button) => button.getAttribute('aria-label')),
  )).toEqual(stableTagLabels);
```

- [ ] **Step 2: Write failing E2E geometry assertions**

At 1440x900:

- record collection-nav, health group, inventory pane, and window scroll positions;
- set `.tag-scroll-region.scrollTop` through locator evaluation;
- assert its scrollTop changes while the other recorded positions do not;
- assert the tag region has `scrollHeight > clientHeight`;
- read every visible `.skill-card` bounding box in one page evaluation and assert all heights are equal within 1 pixel;
- read computed `paddingRight` on both toolbar selects and require at least 38 pixels.

At 390x844, switch to chips and assert the chip container has at least two distinct item `y` positions, no horizontal overflow, and all visible cards have equal height.

```ts
const desktopGeometry = await page.evaluate(() => ({
  cardHeights: [...document.querySelectorAll<HTMLElement>('.skill-card')]
    .map((card) => card.getBoundingClientRect().height),
  selectInsets: [...document.querySelectorAll<HTMLElement>('.toolbar select')]
    .map((select) => Number.parseFloat(getComputedStyle(select).paddingRight)),
  tagScroll: (() => {
    const region = document.querySelector<HTMLElement>('.tag-scroll-region')!;
    return { clientHeight: region.clientHeight, scrollHeight: region.scrollHeight };
  })(),
}));
expect(new Set(desktopGeometry.cardHeights.map(Math.round))).toHaveProperty('size', 1);
expect(desktopGeometry.selectInsets.every((inset) => inset >= 38)).toBe(true);
expect(desktopGeometry.tagScroll.scrollHeight)
  .toBeGreaterThan(desktopGeometry.tagScroll.clientHeight);
```

- [ ] **Step 3: Run E2E and verify RED**

Run:

```bash
npm run test:e2e
```

Expected: FAIL at stable totals, missing display control, whole-sidebar scroll, unequal card heights, or insufficient select inset.

- [ ] **Step 4: Pass the complete project check**

Run:

```bash
npm run check
```

Expected: 16 Vitest files, all TypeScript/build checks, and all four Playwright workflows PASS.

- [ ] **Step 5: Verify Skill sources remain untouched**

Run:

```bash
npx tsx scripts/smoke-scan.ts
```

Expected: output ends with `Skill source files unchanged` and includes the same source roots and symlink coverage.

- [ ] **Step 6: Reinstall and verify the live manager**

Run:

```bash
bash scripts/install-service.sh
npx tsx scripts/verify-live-tags.ts
```

Expected: health succeeds at `http://127.0.0.1:43127/`, the live validator reports 79 Skills and 29 tags with 2-4 known tags per Skill, and no custom test tag remains.

- [ ] **Step 7: Inspect the live UI**

Use the in-app browser at desktop and 390-pixel widths. Verify stable tag and source totals, independent tag scrolling, both display modes, equal card geometry, native select inset, and no overlap or horizontal overflow. Keep the live manager tab open for the user.

- [ ] **Step 8: Commit E2E coverage**

```bash
git add tests/e2e/manager.spec.ts
git commit -m "test: verify inventory ui refinements"
```

## Specification Coverage

- Stable tag totals across every filter: Task 1, Task 4.
- Stable counted source options with multi-source membership: Task 1, Task 4.
- List/chip modes, persistence, single-select chips, and multi-selection clearing: Task 2, Task 4.
- Desktop tag-only scroll with fixed collections and health: Task 3, Task 4.
- Mobile bounded chip wrapping without nested vertical scroll: Task 3, Task 4.
- Equal grid card dimensions: Task 3, Task 4.
- Native select right inset: Task 3, Task 4.
- No server, Store, scanner, tagger, or Skill source mutation: Task 4.
