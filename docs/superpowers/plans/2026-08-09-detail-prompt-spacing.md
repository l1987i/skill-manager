# Detail Prompt Spacing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the empty copy-status gap between the prompt heading and prompt body while preserving copy feedback and all interactions.

**Architecture:** Keep the existing `DetailPanel` markup and state logic unchanged. Add narrowly scoped CSS rules that collapse the empty live region, reveal it only when populated, and align the prompt body to the 8px spacing baseline.

**Tech Stack:** React, TypeScript, CSS, Vitest

---

### Task 1: Compact the prompt information group

**Files:**
- Modify: `tests/client/tag-editors.test.tsx`
- Modify: `src/client/styles.css`

- [ ] **Step 1: Write the failing CSS contract test**

Add this test inside `describe('DetailPanel tag editing', ...)`:

```tsx
it('collapses an empty copy status and keeps prompt spacing compact', () => {
  expect(clientStyles).toMatch(
    /\.copy-status\s*\{[^}]*margin:\s*0;/u,
  );
  expect(clientStyles).toMatch(
    /\.copy-status:not\(:empty\)\s*\{[^}]*margin-top:\s*4px;/u,
  );
  expect(clientStyles).toMatch(
    /\.full-prompt\s*\{[^}]*margin:\s*8px 0 0;/u,
  );
});
```

- [ ] **Step 2: Run the test and verify RED**

Run:

```bash
npm exec vitest -- run tests/client/tag-editors.test.tsx --reporter=dot
```

Expected: the new test fails because `.copy-status` has no margin rule and `.full-prompt` still uses a 10px top margin.

- [ ] **Step 3: Implement the minimal CSS change**

Replace the existing `.copy-status` and `.full-prompt` spacing with:

```css
.copy-status {
  margin: 0;
  color: var(--color-success-text);
}

.copy-status:not(:empty) {
  margin-top: 4px;
}

.full-prompt {
  margin: 8px 0 0;
}
```

Keep every other `.full-prompt` declaration unchanged.

- [ ] **Step 4: Run targeted verification and verify GREEN**

Run:

```bash
npm exec vitest -- run tests/client/tag-editors.test.tsx --reporter=dot
```

Expected: all tests in `tag-editors.test.tsx` pass.

- [ ] **Step 5: Run the complete project check**

Run:

```bash
npm run check
```

Expected: unit/service tests, typecheck, build, and all Playwright workflows pass.

- [ ] **Step 6: Commit the implementation**

```bash
git add src/client/styles.css tests/client/tag-editors.test.tsx
git commit -m "fix: compact detail prompt spacing"
```
