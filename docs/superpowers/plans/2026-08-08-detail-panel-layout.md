# Detail Panel Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reorganize the Skill detail drawer into fixed header, scrollable grouped content, and fixed footer while replacing the checkbox tag list with chip-based draft editing.

**Architecture:** Keep all draft state and persistence in the existing `DetailPanel` and `App` flow. Restructure only the panel DOM and CSS, derive selected/unselected tags from the existing `tagIds`, and retain the current update API. Separate confirmed close controls from guarded Skill switching so the new Close button can discard drafts immediately without removing the existing switch confirmation.

**Tech Stack:** React 19, TypeScript, Lucide React, CSS, Vitest, Testing Library, Playwright

---

### Task 1: Lock the chip editor and footer behavior with tests

**Files:**
- Modify: `tests/client/tag-editors.test.tsx`
- Modify: `tests/client/editing.test.tsx`

- [ ] **Step 1: Replace checkbox expectations with chip/menu expectations**

Update the DetailPanel tests to open the menu before searching or adding tags, remove selected tags through named buttons, and assert canonical save order:

```tsx
expect(screen.getByRole('button', { name: '移除标签 产品 设计' })).toBeInTheDocument();
expect(screen.getByRole('button', { name: '移除标签 用户研究' })).toBeInTheDocument();
fireEvent.click(screen.getByRole('button', { name: '添加标签' }));
fireEvent.change(screen.getByRole('searchbox', { name: '搜索未选标签' }), {
  target: { value: '  ai   工具  ' },
});
fireEvent.click(screen.getByRole('button', { name: '添加标签 ＡＩ　工具' }));
expect(screen.getByRole('button', { name: '移除标签 ＡＩ　工具' })).toBeInTheDocument();
expect(screen.queryByRole('button', { name: '添加标签 ＡＩ　工具' })).not.toBeInTheDocument();
```

- [ ] **Step 2: Add a fixed-region layout contract test**

```tsx
expect(clientStyles).toMatch(
  /\.detail-panel\s*\{[^}]*display:\s*grid;[^}]*grid-template-rows:\s*auto minmax\(0, 1fr\) auto;[^}]*overflow:\s*hidden;/u,
);
expect(clientStyles).toMatch(
  /\.detail-scroll-region\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/u,
);
expect(clientStyles).toMatch(
  /\.detail-footer\s*\{[^}]*justify-content:\s*space-between;/u,
);
```

- [ ] **Step 3: Add direct-close coverage**

Open a detail, change the note, click the bottom `关闭` button, and assert the detail disappears without calling `window.confirm`. Keep the existing confirmation assertion for switching to another Skill.

- [ ] **Step 4: Run the focused tests and verify RED**

Run:

```bash
npx vitest run tests/client/tag-editors.test.tsx tests/client/editing.test.tsx
```

Expected: FAIL because chip controls, fixed regions, and direct close do not exist yet.

### Task 2: Implement chip-based tag draft editing

**Files:**
- Modify: `src/client/components/DetailPanel.tsx`

- [ ] **Step 1: Add menu state, refs, and derived tag sets**

Add `Plus` to the Lucide import and introduce:

```tsx
const addTagButtonRef = useRef<HTMLButtonElement>(null);
const tagEditorRef = useRef<HTMLDivElement>(null);
const [tagMenuOpen, setTagMenuOpen] = useState(false);
const selectedTags = tags.filter((tag) => tagIds.includes(tag.id));
const availableTags = tags.filter(
  (tag) => !tagIds.includes(tag.id)
    && normalizeTagSearch(tag.name).includes(normalizedTagQuery),
);
```

Reset the menu and search when the selected Skill changes. While the menu is open, close it on outside pointer interaction; on `Escape`, close it and restore focus to `addTagButtonRef`.

- [ ] **Step 2: Replace the persistent checkbox list with chip controls**

Render selected tags as filled chips with native remove buttons:

```tsx
<div className="detail-tag-chips" aria-label="已选标签">
  {selectedTags.map((tag) => (
    <span className="detail-tag-chip" key={tag.id}>
      <span>{tag.name}</span>
      <button
        type="button"
        aria-label={`移除标签 ${tag.name}`}
        disabled={savePending || writeBlocked}
        onClick={() => removeTag(tag.id)}
      >
        <X aria-hidden="true" size={12} />
      </button>
    </span>
  ))}
  <button ref={addTagButtonRef} type="button" aria-label="添加标签">
    <Plus aria-hidden="true" size={13} /> 添加标签
  </button>
</div>
```

When open, render the search box and only unselected tag buttons. Selecting a tag updates the draft, removes it from the menu, and leaves the menu open. Show `所有标签均已添加` or `没有匹配的标签` as appropriate.

- [ ] **Step 3: Run the focused component tests and verify GREEN**

Run:

```bash
npx vitest run tests/client/tag-editors.test.tsx
```

Expected: all DetailPanel and TagDialog tests pass.

### Task 3: Implement grouped fixed-region layout and direct close

**Files:**
- Modify: `src/client/components/DetailPanel.tsx`
- Modify: `src/client/App.tsx`
- Modify: `src/client/styles.css`

- [ ] **Step 1: Restructure DetailPanel into three regions**

Use this top-level structure:

```tsx
<aside className="detail-panel">
  <header className="detail-header">single-line title and close icon</header>
  <div className="detail-scroll-region">
    <section className="detail-identity">canonical name and description</section>
    <section className="detail-section">source information</section>
    <section className="detail-section">prompt information</section>
    <form id="detail-edit-form" className="detail-form">tags and note</form>
  </div>
  <footer className="detail-footer">
    <button className="favorite-button">favorite</button>
    <div className="form-actions">
      <button type="button" onClick={onClose}>关闭</button>
      <button type="submit" form="detail-edit-form">保存</button>
    </div>
  </footer>
</aside>
```

Keep save validation and payload construction in the existing form submit handler.

- [ ] **Step 2: Separate immediate dismissal from guarded switching in App**

Extract the existing state cleanup into `dismissDetail`. Keep `closeDetail` as the confirmation-aware function used by backdrop and Escape, but pass `dismissDetail` to `DetailPanel`:

```tsx
const dismissDetail = (): void => {
  const previous = selectedSkillId;
  setSelectedSkillId(null);
  setDetailDirty(false);
  setDetailError(null);
  if (previous !== null) focusSkill(previous);
};

const closeDetail = (): void => {
  if (detailDirty && !window.confirm('未保存的更改将丢失，继续吗？')) return;
  dismissDetail();
};
```

- [ ] **Step 3: Apply the spacing and scroll layout**

Set `.detail-panel` to `display: grid`, `grid-template-rows: auto minmax(0, 1fr) auto`, and `overflow: hidden`. Give `.detail-scroll-region` the only `overflow-y: auto`. Use 16px horizontal padding, 18px section padding, 10px heading/content gaps, 18px edit-field gaps, and a 64px footer separated by a top border. Style selected tag chips with a restrained filled blue-gray state and the add button with a dashed neutral border.

- [ ] **Step 4: Run focused behavior tests and verify GREEN**

Run:

```bash
npx vitest run tests/client/tag-editors.test.tsx tests/client/editing.test.tsx
```

Expected: both files pass.

### Task 4: Verify the full change

**Files:**
- Verify: `src/client/components/DetailPanel.tsx`
- Verify: `src/client/App.tsx`
- Verify: `src/client/styles.css`

- [ ] **Step 1: Run static verification**

```bash
npm run typecheck
npm run build
git diff --check
```

Expected: all commands exit successfully.

- [ ] **Step 2: Run all tests**

```bash
npm test
```

Expected: all test files and tests pass. Run outside the filesystem sandbox if loopback test servers receive `EPERM`.

- [ ] **Step 3: Verify the live page**

Open `http://127.0.0.1:43127/`, select a Skill, and verify desktop plus narrow viewport states:

- Header and footer remain visible while the middle region scrolls.
- Favorite is bottom-left; Close and Save are bottom-right.
- Tag chips remove correctly, the add menu lists only unselected tags, and multiple additions remain possible.
- Close dismisses the panel without saving; Save persists the complete draft.

- [ ] **Step 4: Commit implementation**

```bash
git add src/client/components/DetailPanel.tsx src/client/App.tsx src/client/styles.css tests/client/tag-editors.test.tsx tests/client/editing.test.tsx
git commit -m "feat: reorganize skill detail panel"
```
