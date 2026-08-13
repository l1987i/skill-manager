# Skill Usage Ranking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a read-only `使用排名` table that ranks current Skills by deduplicated Codex usage during the trailing 90 days and visualizes each exact count with a compact proportional bar.

**Architecture:** Add an isolated server-side usage analyzer and derived cache, exposed through a new lazy `GET /api/usage` endpoint so existing inventory scanning and mutation behavior remain unchanged. Add a ranking-only client scope and table renderer that reuses existing filters and detail selection while leaving grid/list behavior intact.

**Tech Stack:** Node.js 22 streams and filesystem APIs, Express 5, React 19, TypeScript, Vitest, Testing Library, Playwright, CSS.

---

### Task 1: Define Usage Contracts

**Files:**
- Modify: `src/shared/types.ts`
- Modify: `src/client/api.ts`
- Modify: `tests/helpers/client-fakes.ts`
- Test: `tests/server/types.test.ts`

- [ ] **Step 1: Write failing contract tests**

Add compile-time/runtime fixture assertions for `UsageResponse`, containing `status`, `windowStartedAt`, `windowEndedAt`, `skills`, `warnings`, and an optional safe `message`. Add API-fake coverage for `getUsage()`.

- [ ] **Step 2: Run the focused tests and verify RED**

Run: `npm test -- tests/server/types.test.ts tests/client/app.test.tsx`
Expected: FAIL because usage types and `getUsage()` do not exist.

- [ ] **Step 3: Add the minimal shared and client contracts**

Define `SkillUsageRecord`, `UsageReadyResponse`, `UsageUnavailableResponse`, and `UsageResponse`. Add `getUsage(): Promise<UsageResponse>` to `SkillManagerApi`, implement `GET /api/usage` in `createBrowserApi`, and return configurable usage fixtures from `createFakeApi`.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run: `npm test -- tests/server/types.test.ts tests/client/app.test.tsx`
Expected: PASS.

### Task 2: Parse And Cache Codex Usage

**Files:**
- Create: `src/server/usage.ts`
- Test: `tests/server/usage.test.ts`

- [ ] **Step 1: Write failing analyzer tests**

Create temporary JSONL task fixtures proving direct `SKILL.md` tool-call paths count, repeated loads in one task deduplicate, messages and tool output do not count, root-only scans do not count, aliases must be unambiguous, tasks outside 90 days are excluded, malformed lines become warnings, and zero evidence remains a successful result.

- [ ] **Step 2: Run analyzer tests and verify RED**

Run: `npm test -- tests/server/usage.test.ts`
Expected: FAIL because `UsageAnalyzer` does not exist.

- [ ] **Step 3: Implement the minimal streaming analyzer**

Implement a focused `UsageAnalyzer` that receives `sessionsDirectory`, `cachePath`, and `clock`; recursively lists `.jsonl` files, streams each eligible task with `readline`, inspects only `response_item.payload.type === "custom_tool_call"` or `function_call` arguments, extracts explicit absolute paths ending in `/SKILL.md`, matches exact current sources before unambiguous aliases, and aggregates one count per Skill per file.

- [ ] **Step 4: Add derived cache tests and implementation**

Test and implement a versioned JSON cache keyed by task path with `size`, `mtimeMs`, task timestamp, and normalized evidence aliases. Reuse unchanged entries, reparse changed files, drop entries outside the rolling window, invalidate on inventory identity fingerprint changes, and write atomically through a temporary file plus rename.

- [ ] **Step 5: Run analyzer tests and verify GREEN**

Run: `npm test -- tests/server/usage.test.ts`
Expected: PASS with no warnings outside explicit malformed-fixture assertions.

### Task 3: Expose The Read-Only Usage Endpoint

**Files:**
- Modify: `src/server/app.ts`
- Modify: `src/server/index.ts`
- Modify: `src/server/config.ts`
- Test: `tests/server/api.test.ts`
- Test: `tests/server/config.test.ts`

- [ ] **Step 1: Write failing endpoint tests**

Add tests that `GET /api/usage` returns injected aggregates without a mutation token, never returns session paths or task contents, preserves current inventory endpoints unchanged, and converts analyzer failure to an `unavailable` response with a safe message.

- [ ] **Step 2: Run endpoint tests and verify RED**

Run: `npm test -- tests/server/api.test.ts tests/server/config.test.ts`
Expected: FAIL with `/api/usage` not found and missing usage configuration.

- [ ] **Step 3: Wire isolated production dependencies**

Add `sessionsDirectory` and `usageCachePath` to `ManagerConfig`, defaulting to `~/.codex/sessions` and the manager application-support directory. Add an injectable `usage` dependency to `createApp`; the route obtains current inventory only for identity matching, invokes the analyzer, and returns aggregate data. Do not modify `mergeInventory`, scan reconciliation, Store mutations, or existing route response shapes.

- [ ] **Step 4: Run endpoint and regression tests and verify GREEN**

Run: `npm test -- tests/server/api.test.ts tests/server/config.test.ts tests/server/scanner.test.ts tests/server/store.test.ts`
Expected: PASS.

### Task 4: Add Ranking Scope And Table

**Files:**
- Create: `src/client/components/UsageRankingTable.tsx`
- Modify: `src/client/components/Sidebar.tsx`
- Modify: `src/client/components/Toolbar.tsx`
- Modify: `src/client/App.tsx`
- Modify: `src/client/inventory.ts`
- Modify: `src/client/styles.css`
- Test: `tests/client/app.test.tsx`
- Test: `tests/client/inventory.test.ts`
- Test: `tests/client/tag-components.test.tsx`

- [ ] **Step 1: Write failing ranking behavior tests**

Test the `使用排名` sidebar position, lazy one-time `getUsage()` call, ranking table columns, count/last-use/title ordering, exact count labels, proportional bar widths, all-zero tracks, existing filter composition, row-to-detail selection, unavailable state, retry, and persistence without changing normal grid/list rendering.

- [ ] **Step 2: Run client tests and verify RED**

Run: `npm test -- tests/client/app.test.tsx tests/client/inventory.test.ts tests/client/tag-components.test.tsx`
Expected: FAIL because the ranking scope and table do not exist.

- [ ] **Step 3: Implement ranking state and renderer**

Add `usage-ranking` to `ScopeFilter` preference parsing. Keep `filterSkills` behavior for this scope equivalent to `all`, then sort a derived copy with the usage map. Fetch usage only when ranking is selected, retain a successful snapshot until rescan, and render `UsageRankingTable` instead of `SkillGrid` or `SkillList`. Hide or disable only the irrelevant grid/list view control while ranking is active.

- [ ] **Step 4: Implement compact responsive styling**

Add stable table columns, numeric alignment, a bounded bar track, CSS custom-property bar fill, zero-state styling, row focus/hover behavior, and narrow rules that merge source badges into the Skill cell while retaining the count and bar without horizontal overflow.

- [ ] **Step 5: Run client tests and verify GREEN**

Run: `npm test -- tests/client/app.test.tsx tests/client/inventory.test.ts tests/client/tag-components.test.tsx`
Expected: PASS.

### Task 5: End-To-End Verification And Service Update

**Files:**
- Modify: `tests/e2e/fixture.ts`
- Modify: `tests/e2e/manager.spec.ts`
- Modify: `tests/scripts/service-scripts.test.ts` only if the existing installer contract requires a new runtime path

- [ ] **Step 1: Add failing browser workflow**

Add a fixture usage response with nonzero, lower, and zero counts. Test selection of `使用排名`, descending rows, the full-width maximum bar, proportional lower bar, `未使用`, filtering, detail opening, and a 390-pixel viewport with no horizontal overflow.

- [ ] **Step 2: Run the focused browser test and verify RED**

Run: `npm run build && npx playwright test tests/e2e/manager.spec.ts -g "usage ranking"`
Expected: FAIL until fixture wiring and UI behavior are complete.

- [ ] **Step 3: Complete fixture wiring and verify browser GREEN**

Run: `npm run build && npx playwright test tests/e2e/manager.spec.ts -g "usage ranking"`
Expected: PASS.

- [ ] **Step 4: Run the full verification suite**

Run: `npm run check`
Expected: all unit tests, typecheck, build, and Playwright workflows pass.

- [ ] **Step 5: Reinstall and verify the live service**

Run: `./scripts/install-service.sh`
Expected: service installation reports success and `GET http://127.0.0.1:43127/api/health` returns `status: ok`.

Open `http://127.0.0.1:43127/`, select `使用排名`, and verify real 90-day counts, proportional bars, at least one confirmed zero-use row when present, filtering, desktop layout, and 390-pixel layout.

- [ ] **Step 6: Commit the implementation**

Run: `git add src tests docs/superpowers/specs/2026-08-13-skill-usage-ranking-design.md docs/superpowers/plans/2026-08-13-skill-usage-ranking.md && git commit -m "feat: add Codex skill usage ranking"`
Expected: one implementation commit containing only usage-ranking changes.
