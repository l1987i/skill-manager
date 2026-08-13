# Usage Ranking Table Refinements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Refine the existing usage-ranking table so the Skill column uses remaining width, the header stays visible while scrolling, row hover differs from selection, and each subtitle shows the Skill description.

**Architecture:** Keep all data and ranking behavior in the existing `UsageRankingTable`. Change only its supporting text and component-specific CSS, then extend existing client and Playwright assertions for the approved presentation contracts.

**Tech Stack:** React 19, TypeScript, CSS, Vitest, Testing Library, Playwright.

---

### Task 1: Lock The Approved Presentation Contract

**Files:**
- Modify: `tests/client/app.test.tsx`
- Modify: `tests/client/tag-components.test.tsx`

- [ ] **Step 1: Add a failing subtitle assertion**

In the existing ranking test, assert that `把粗略产品想法整理成清晰方案。` is inside the first ranking row and that the canonical `pm-make` text is absent from that row.

- [ ] **Step 2: Add failing CSS contract assertions**

Assert that ranking CSS contains stable widths for columns two through four, no explicit width for column one, sticky header cells with desktop and mobile offsets, a lighter hover token, and a selected-state rule that takes priority over hover.

- [ ] **Step 3: Run focused tests and verify RED**

Run: `npx vitest run tests/client/app.test.tsx tests/client/tag-components.test.tsx`

Expected: FAIL because the subtitle still renders `canonicalName` and the approved CSS contracts do not exist.

### Task 2: Implement The Ranking Table Refinements

**Files:**
- Modify: `src/client/components/UsageRankingTable.tsx`
- Modify: `src/client/styles.css`

- [ ] **Step 1: Render the one-line description**

Replace the canonical-name subtitle with `<span title={skill.description}>{skill.description}</span>` while preserving Skill ID selection and accessible bar names.

- [ ] **Step 2: Allocate remaining width to the Skill column**

Remove the first-column percentage width. Set bounded fixed widths for source, count, and bar columns, allow the title to wrap, and keep the description on one ellipsized line.

- [ ] **Step 3: Make the table header sticky**

Remove table-shell overflow that creates a sticky containing block. Apply `position: sticky` and the approved offsets to header cells with the existing white surface and border.

- [ ] **Step 4: Separate hover and selected surfaces**

Define a component token that mixes `--color-primary-soft` with the white container, apply it only to unselected hover rows, and keep selected plus selected-hover rows on `--color-primary-soft`.

- [ ] **Step 5: Run focused tests and verify GREEN**

Run: `npx vitest run tests/client/app.test.tsx tests/client/tag-components.test.tsx && npm run typecheck`

Expected: all focused tests and typecheck pass.

### Task 3: Verify Real Browser Layout And Ship

**Files:**
- Modify: `tests/e2e/manager.spec.ts`

- [ ] **Step 1: Extend the ranking browser test**

Assert the description is rendered, the header remains at the expected sticky top while the page scrolls, hover and selected computed backgrounds differ, and desktop plus 390px have no horizontal overflow with count and bar visible.

- [ ] **Step 2: Run the focused browser workflow**

Run: `npm run build && npx playwright test tests/e2e/manager.spec.ts -g "usage ranking"`

Expected: PASS on Chromium.

- [ ] **Step 3: Run the complete project check**

Run: `npm run check`

Expected: all unit tests, typecheck, production build, and all Playwright workflows pass.

- [ ] **Step 4: Reinstall and inspect the live service**

Run: `./scripts/install-service.sh`

Verify `http://127.0.0.1:43127/` in the browser at desktop and 390px, including sticky header, readable Skill title/description, distinct hover/selected rows, and no horizontal overflow.

- [ ] **Step 5: Commit the implementation**

Run: `git add src/client/components/UsageRankingTable.tsx src/client/styles.css tests/client/app.test.tsx tests/client/tag-components.test.tsx tests/e2e/manager.spec.ts && git commit -m "fix: refine usage ranking table"`

Expected: one focused implementation commit with no unrelated files.
