# Filled Tag Chips Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every tag-filter chip a visible neutral fill and border, with distinct hover and selected colors, without changing filtering or wrapping behavior.

**Architecture:** Keep the React component and preference model unchanged. Add state-specific CSS to the existing `.tag-filter-chip` boundary, protect it with the current CSS contract tests, and extend the 390px Playwright workflow to inspect actual computed colors and borders.

**Tech Stack:** React 19, CSS, Vitest, Testing Library, Playwright, TypeScript

---

### Task 1: Lock the filled-chip visual contract with failing tests

**Files:**
- Modify: `tests/client/tag-components.test.tsx:286-320`
- Modify: `tests/e2e/manager.spec.ts:951-1025`

- [ ] **Step 1: Add a CSS contract test for default, hover, selected, and count colors**

Add this test inside `describe('responsive tag layout contracts', ...)`:

```tsx
it('renders tag-style controls as filled chips in every interaction state', () => {
  expect(clientStyles).toMatch(
    /\.sidebar-section\.tag-nav \.tag-filter-chip\s*\{[^}]*border:\s*1px solid #d7dbe0;[^}]*border-radius:\s*5px;[^}]*background:\s*#eef1f4;[^}]*color:\s*#42474f;/u,
  );
  expect(clientStyles).toMatch(
    /\.sidebar-section\.tag-nav \.tag-filter-chip:hover\s*\{[^}]*border-color:\s*#c5cbd3;[^}]*background:\s*#e4e8ed;/u,
  );
  expect(clientStyles).toMatch(
    /\.sidebar-section\.tag-nav \.tag-filter-chip\[aria-pressed="true"\]\s*\{[^}]*border-color:\s*#9fc0eb;[^}]*background:\s*#e2edfc;[^}]*color:\s*#135ebd;/u,
  );
  expect(clientStyles).toMatch(
    /\.sidebar-section\.tag-nav \.tag-filter-chip > span:last-child\s*\{[^}]*color:\s*#737a83;/u,
  );
  expect(clientStyles).toMatch(
    /\.sidebar-section\.tag-nav \.tag-filter-chip\[aria-pressed="true"\] > span:last-child\s*\{[^}]*color:\s*inherit;/u,
  );
});
```

- [ ] **Step 2: Run the component test and verify RED**

Run:

```bash
npx vitest run tests/client/tag-components.test.tsx -t "renders tag-style controls as filled chips"
```

Expected: FAIL because `.tag-filter-chip` still inherits `border: 0` and `background: transparent` from the generic sidebar button rule.

- [ ] **Step 3: Extend the 390px browser test with computed-style evidence**

Inside the existing `chipLayout` evaluation, add computed styles for every chip:

```tsx
styles: chips.map((chip) => {
  const style = getComputedStyle(chip);
  return {
    backgroundColor: style.backgroundColor,
    borderColor: style.borderTopColor,
    borderStyle: style.borderTopStyle,
    borderWidth: style.borderTopWidth,
    color: style.color,
  };
}),
```

After the current containment assertions, require every unselected chip to use the neutral state, then verify one selected chip and clear it again:

```tsx
for (const style of chipLayout.styles) {
  expect(style).toEqual({
    backgroundColor: 'rgb(238, 241, 244)',
    borderColor: 'rgb(215, 219, 224)',
    borderStyle: 'solid',
    borderWidth: '1px',
    color: 'rgb(66, 71, 79)',
  });
}

const firstChip = page.locator('.tag-filter-chip').first();
await firstChip.click();
expect(
  await firstChip.evaluate((chip) => {
    const style = getComputedStyle(chip);
    return {
      backgroundColor: style.backgroundColor,
      borderColor: style.borderTopColor,
      color: style.color,
    };
  }),
).toEqual({
  backgroundColor: 'rgb(226, 237, 252)',
  borderColor: 'rgb(159, 192, 235)',
  color: 'rgb(19, 94, 189)',
});
await firstChip.click();
```

- [ ] **Step 4: Build and run the mobile browser test to verify RED**

Run:

```bash
npm run build
npx playwright test --grep "fits long tag management"
```

Expected: FAIL because the current computed chip background is transparent and its border width is `0px`.

### Task 2: Implement the neutral, hover, selected, and count styles

**Files:**
- Modify: `src/client/styles.css:265-276`
- Test: `tests/client/tag-components.test.tsx`
- Test: `tests/e2e/manager.spec.ts`

- [ ] **Step 1: Add the minimal state-specific CSS**

Replace the current `.sidebar-section.tag-nav .tag-filter-chip` rule with this rule and add the state rules immediately after it:

```css
.sidebar-section.tag-nav .tag-filter-chip {
  display: inline-grid;
  grid-template-columns: minmax(0, auto) auto;
  min-height: 28px;
  padding: 4px 8px;
  border: 1px solid #d7dbe0;
  border-radius: 5px;
  background: #eef1f4;
  color: #42474f;
}

.sidebar-section.tag-nav .tag-filter-chip > span:last-child {
  color: #737a83;
}

.sidebar-section.tag-nav .tag-filter-chip:hover {
  border-color: #c5cbd3;
  background: #e4e8ed;
}

.sidebar-section.tag-nav .tag-filter-chip[aria-pressed="true"] {
  border-color: #9fc0eb;
  background: #e2edfc;
  color: #135ebd;
}

.sidebar-section.tag-nav .tag-filter-chip[aria-pressed="true"] > span:last-child {
  color: inherit;
}
```

- [ ] **Step 2: Run the focused component test and verify GREEN**

Run:

```bash
npx vitest run tests/client/tag-components.test.tsx
```

Expected: PASS with 26 component tests, including the new filled-chip contract test.

- [ ] **Step 3: Rebuild and run the focused browser test and verify GREEN**

Run:

```bash
npm run build
npx playwright test --grep "fits long tag management"
```

Expected: PASS; every chip has the neutral fill and border, the selected chip has the blue state, and the 390px containment assertions remain green.

- [ ] **Step 4: Run the full project verification**

Run:

```bash
npm run check
npx tsx scripts/verify-live-tags.ts
npx tsx scripts/smoke-scan.ts
git diff --check
```

Expected:

- All Vitest, TypeScript, production build, and Playwright checks pass.
- Live inventory remains `skills=79` and `tags=29` unless the user's installed inventory changed independently.
- Smoke scan prints `Skill source files unchanged`.
- `git diff --check` prints no output.

- [ ] **Step 5: Commit the implementation**

```bash
git add src/client/styles.css tests/client/tag-components.test.tsx tests/e2e/manager.spec.ts
git commit -m "style: fill tag filter chips"
```

### Task 3: Verify the installed page visually

**Files:**
- No source changes expected

- [ ] **Step 1: Confirm the running service is healthy**

Run:

```bash
curl --fail --silent --show-error http://127.0.0.1:43127/api/health
```

Expected: `{"service":"codex-skill-manager","status":"ok"}`.

- [ ] **Step 2: Inspect the live tag-style view**

Open `http://127.0.0.1:43127/`, select `标签样式`, and verify:

- Every tag, including unselected tags, has a visible light-gray fill and border.
- Selecting a tag changes its fill, border, label, and count to the blue selected state.
- Tags stay on the same line when space permits and wrap without horizontal overflow when space runs out.
- List style remains unchanged.

- [ ] **Step 3: Preserve the live page for user review**

Keep the verified `http://127.0.0.1:43127/` tab open and return its URL with the final verification summary.
