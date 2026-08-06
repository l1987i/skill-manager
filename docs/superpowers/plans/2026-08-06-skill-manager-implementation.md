# Codex Skill Manager Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and install a local Codex Skill manager that scans four Skill sources, de-duplicates inventory, supports search and grid/list views, and safely persists categories, favorites, and notes.

**Architecture:** A TypeScript Node service owns scanning, metadata normalization, JSON persistence, and a loopback-only HTTP API. A React/Vite client renders the library-style three-pane interface. Setup scripts build the app and install a per-user macOS LaunchAgent on a fixed port; Skill source files remain read-only.

**Tech Stack:** Node.js 22+, TypeScript, Express, YAML, React, Vite, Lucide React, Vitest, Testing Library, Supertest, Playwright

---

## File Map

- `package.json`: commands, runtime dependencies, and test dependencies.
- `tsconfig.json`, `tsconfig.server.json`, `vite.config.ts`: browser/server compilation and test configuration.
- `index.html`: Vite application entry.
- `src/shared/types.ts`: API, inventory, source, category, and user-data contracts.
- `src/server/config.ts`: fixed port, application-support path, source roots, and token path.
- `src/server/metadata.ts`: `SKILL.md` and `openai.yaml` parsing and display fallbacks.
- `src/server/scanner.ts`: safe discovery, source classification, and duplicate merging.
- `src/server/store.ts`: atomic JSON persistence and 30-day retention.
- `src/server/app.ts`: Express API, loopback/origin checks, and narrow mutation endpoints.
- `src/server/index.ts`: production server entry and static client serving.
- `src/client/*`: React application, filters, inventory views, and detail editor.
- `src/client/styles.css`: restrained responsive desktop/in-app-browser presentation.
- `scripts/install-service.sh`: build and install the per-user LaunchAgent.
- `scripts/uninstall-service.sh`: unload and remove only manager-owned service files.
- `scripts/smoke-scan.ts`: read-only scan of the current machine with source-file checksums.
- `tests/fixtures/*`: representative healthy, duplicate, and malformed Skill trees.
- `tests/server/*`: parser, scanner, store, and API tests.
- `tests/client/*`: search, layout, and edit interaction tests.
- `tests/helpers/server-fakes.ts`: in-memory scanner/store dependencies for API tests.
- `tests/helpers/client-fakes.ts`: complete Skill fixtures and fake client API for UI tests.
- `tests/e2e/manager.spec.ts`: browser workflow and responsive screenshot checks.
- `docs/skill-manager-task-message.md`: exact content for the pinned Codex task.

### Task 1: Scaffold The TypeScript Application

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `tsconfig.server.json`
- Create: `vite.config.ts`
- Create: `index.html`
- Create: `src/shared/types.ts`
- Test: `tests/server/types.test.ts`

- [ ] **Step 1: Create the package manifest and compiler configuration**

Use scripts that keep server tests, client tests, production builds, and browser tests independently runnable:

```json
{
  "name": "codex-skill-manager",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22" },
  "scripts": {
    "dev": "tsx watch src/server/index.ts",
    "build:client": "vite build",
    "build:server": "tsc -p tsconfig.server.json",
    "build": "npm run build:client && npm run build:server",
    "start": "node dist/server/index.js",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:e2e": "playwright test",
    "check": "npm run test && npm run build && npm run test:e2e"
  },
  "dependencies": {
    "express": "^5.1.0",
    "lucide-react": "^0.468.0",
    "react": "^19.1.0",
    "react-dom": "^19.1.0",
    "yaml": "^2.8.0"
  },
  "devDependencies": {
    "@playwright/test": "^1.54.0",
    "@testing-library/jest-dom": "^6.6.0",
    "@testing-library/react": "^16.3.0",
    "@types/express": "^5.0.0",
    "@types/node": "^22.0.0",
    "@types/react": "^19.1.0",
    "@types/react-dom": "^19.1.0",
    "@vitejs/plugin-react": "^4.6.0",
    "jsdom": "^26.1.0",
    "supertest": "^7.1.0",
    "tsx": "^4.20.0",
    "typescript": "^5.9.0",
    "vite": "^7.1.0",
    "vitest": "^3.2.0"
  }
}
```

Configure Vite to build `src/client/main.tsx` into `dist/client`, Vitest to use `node` by default and `jsdom` for `tests/client`, and TypeScript strict mode for shared, server, and client code.

Use `43127` as the production loopback port. This value must be shared by server defaults, LaunchAgent setup, health checks, and the pinned task link.

- [ ] **Step 2: Write the failing shared-contract test**

```ts
import { describe, expect, it } from "vitest";
import type { SkillRecord } from "../../src/shared/types.js";

describe("SkillRecord", () => {
  it("represents one de-duplicated skill with all sources", () => {
    const record: SkillRecord = {
      id: "pm-make",
      canonicalName: "pm-make",
      title: "PM-Make",
      description: "Shape a product idea",
      prompt: { text: "Help me shape this idea", generated: false },
      sources: [{ kind: "cc-switch", root: "/tmp/cc", path: "/tmp/cc/pm-make", healthy: true, warnings: [] }],
      favorite: false,
      categoryId: null,
      note: "",
      warnings: []
    };
    expect(record.sources).toHaveLength(1);
  });
});
```

- [ ] **Step 3: Run the test and confirm the contract is missing**

Run: `npm install && npm test -- tests/server/types.test.ts`

Expected: FAIL because `src/shared/types.ts` does not exist.

- [ ] **Step 4: Define strict shared contracts**

Define `SourceKind`, `SkillSource`, `SkillPrompt`, `SkillRecord`, `Category`, `UserSkillState`, `UserData`, `ScanRootResult`, `ScanSnapshot`, `InventoryResponse`, and mutation request/response types. Use `null` for uncategorized Skills and ISO strings for persisted timestamps.

- [ ] **Step 5: Run the contract test and commit**

Run: `npm test -- tests/server/types.test.ts`

Expected: PASS.

Commit: `git add package.json package-lock.json tsconfig*.json vite.config.ts index.html src/shared/types.ts tests/server/types.test.ts && git commit -m "chore: scaffold skill manager"`

### Task 2: Parse Skill Metadata With Deterministic Fallbacks

**Files:**
- Create: `src/server/metadata.ts`
- Create: `tests/fixtures/metadata/healthy/SKILL.md`
- Create: `tests/fixtures/metadata/healthy/agents/openai.yaml`
- Create: `tests/fixtures/metadata/fallback/SKILL.md`
- Test: `tests/server/metadata.test.ts`

- [ ] **Step 1: Write parser tests first**

```ts
import { describe, expect, it } from "vitest";
import { parseSkillDirectory } from "../../src/server/metadata.js";

describe("parseSkillDirectory", () => {
  it("prefers UI metadata and authored prompts", async () => {
    const result = await parseSkillDirectory("tests/fixtures/metadata/healthy");
    expect(result.title).toBe("产品构思定型");
    expect(result.description).toBe("把粗略想法整理成清晰产品方案");
    expect(result.prompt).toEqual({ text: "帮我梳理这个产品想法", generated: false });
  });

  it("uses deterministic safe fallbacks", async () => {
    const result = await parseSkillDirectory("tests/fixtures/metadata/fallback");
    expect(result.title).toBe("fallback-skill");
    expect(result.prompt.generated).toBe(true);
    expect(result.prompt.text).toContain("fallback-skill");
  });
});
```

- [ ] **Step 2: Verify parser tests fail**

Run: `npm test -- tests/server/metadata.test.ts`

Expected: FAIL because `parseSkillDirectory` is missing.

- [ ] **Step 3: Implement structured YAML parsing**

Use `YAML.parse` for both frontmatter and `agents/openai.yaml`. Export `parseSkillDirectory(directory): Promise<ParsedSkill>`. Normalize multiline descriptions to one line, accept `interface.default_prompt` as a string or list, and create the fallback prompt with a pure function:

```ts
export function suggestedPrompt(title: string, description: string): string {
  const purpose = description.replace(/\s+/g, " ").trim();
  return purpose ? `请使用 ${title} 帮我完成这项任务：${purpose}` : `请使用 ${title} 帮我完成这项任务。`;
}
```

Return warnings rather than throwing for missing names, invalid optional UI metadata, or absent prompts. Throw only when `SKILL.md` cannot be read at all so the scanner can classify the source error.

- [ ] **Step 4: Run tests and commit**

Run: `npm test -- tests/server/metadata.test.ts`

Expected: PASS for authored metadata, fallbacks, and malformed optional metadata.

Commit: `git add src/server/metadata.ts tests/fixtures/metadata tests/server/metadata.test.ts && git commit -m "feat: parse skill metadata"`

### Task 3: Discover Sources And Merge Duplicate Skills

**Files:**
- Create: `src/server/config.ts`
- Create: `src/server/scanner.ts`
- Create: `tests/fixtures/scan/*`
- Test: `tests/server/scanner.test.ts`

- [ ] **Step 1: Write discovery and de-duplication tests**

```ts
import { describe, expect, it } from "vitest";
import { scanRoots } from "../../src/server/scanner.js";

describe("scanRoots", () => {
  it("merges same-name skills but keeps every source", async () => {
    const snapshot = await scanRoots([
      { kind: "codex", path: "tests/fixtures/scan/codex" },
      { kind: "cc-switch", path: "tests/fixtures/scan/cc-switch" }
    ]);
    const shared = snapshot.skills.find((skill) => skill.id === "shared-skill");
    expect(shared?.sources).toHaveLength(2);
    expect(snapshot.skills.filter((skill) => skill.id === "shared-skill")).toHaveLength(1);
  });

  it("keeps scanning after one malformed skill", async () => {
    const snapshot = await scanRoots([{ kind: "codex", path: "tests/fixtures/scan/mixed" }]);
    expect(snapshot.skills.some((skill) => skill.id === "healthy-skill")).toBe(true);
    expect(snapshot.rootResults[0].warnings.length).toBeGreaterThan(0);
  });
});
```

Add configuration tests that load an application-support `config.json`, disable one default root, add one absolute custom root, and reject relative or malformed root entries.

- [ ] **Step 2: Run and verify failure**

Run: `npm test -- tests/server/scanner.test.ts`

Expected: FAIL because discovery and merging are not implemented.

- [ ] **Step 3: Implement safe root traversal and classification**

Define default roots using `os.homedir()`. Merge them with a versioned `config.json` from the manager application-support directory; configuration can enable/disable defaults and add absolute local roots. For normal Skill roots, discover directories containing `SKILL.md`. For plugin cache, recognize the hierarchy `marketplace/plugin/version/skills/skill/SKILL.md` and attach plugin/version metadata. Resolve every candidate path and reject candidates escaping the configured root. Do not follow external symlink targets.

Normalize identity with lowercase Unicode normalization and whitespace/underscore-to-hyphen conversion. Merge valid same-name records and keep unhealthy nameless records source-qualified. Prefer display data with complete `openai.yaml` metadata; retain conflicts as warnings.

- [ ] **Step 4: Run scanner tests and commit**

Run: `npm test -- tests/server/scanner.test.ts`

Expected: PASS, including duplicate, malformed, missing-root, and escaped-symlink fixtures.

Commit: `git add src/server/config.ts src/server/scanner.ts tests/fixtures/scan tests/server/scanner.test.ts && git commit -m "feat: scan and merge installed skills"`

### Task 4: Persist Categories, Favorites, Notes, And Retention

**Files:**
- Create: `src/server/store.ts`
- Test: `tests/server/store.test.ts`

- [ ] **Step 1: Write persistence tests with a temporary directory**

```ts
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { UserStore } from "../../src/server/store.js";

describe("UserStore", () => {
  it("persists edits and moves skills to uncategorized when deleting a category", async () => {
    const dir = await mkdtemp(join(tmpdir(), "skill-manager-"));
    const store = new UserStore(join(dir, "user-data.json"));
    const category = await store.createCategory("产品与研究");
    await store.updateSkill("pm-make", { categoryId: category.id, favorite: true, note: "PRD 前使用" });
    await store.deleteCategory(category.id);
    const data = await store.load();
    expect(data.skills["pm-make"]).toMatchObject({ categoryId: null, favorite: true, note: "PRD 前使用" });
  });
});
```

- [ ] **Step 2: Verify tests fail**

Run: `npm test -- tests/server/store.test.ts`

Expected: FAIL because `UserStore` is missing.

- [ ] **Step 3: Implement versioned atomic JSON persistence**

Implement `load`, `createCategory`, `renameCategory`, `reorderCategories`, `deleteCategory`, `updateSkill`, and `reconcileSeenSkills`. Save to a sibling temporary file, `fsync` it, then rename it over the target. Validate category names as trimmed, non-empty, and unique case-insensitively. Retain missing Skill state for 30 days based on an injected clock used by tests.

- [ ] **Step 4: Run tests and commit**

Run: `npm test -- tests/server/store.test.ts`

Expected: PASS for reload, invalid category, deletion, atomic replacement, and 30-day retention cases.

Commit: `git add src/server/store.ts tests/server/store.test.ts && git commit -m "feat: persist skill organization"`

### Task 5: Expose A Loopback-Only API

**Files:**
- Create: `src/server/app.ts`
- Create: `src/server/index.ts`
- Create: `tests/helpers/server-fakes.ts`
- Test: `tests/server/api.test.ts`

- [ ] **Step 1: Write API security and behavior tests**

```ts
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createTestDependencies } from "../helpers/server-fakes.js";

describe("manager API", () => {
  it("rejects mutations without the application token", async () => {
    const app = createApp(createTestDependencies({ token: "secret" }));
    await request(app).patch("/api/skills/pm-make").send({ favorite: true }).expect(403);
  });

  it("updates one skill with a valid token", async () => {
    const app = createApp(createTestDependencies({ token: "secret" }));
    const response = await request(app)
      .patch("/api/skills/pm-make")
      .set("x-skill-manager-token", "secret")
      .send({ favorite: true });
    expect(response.status).toBe(200);
    expect(response.body.skill.favorite).toBe(true);
  });
});
```

`createTestDependencies` returns a complete `AppDependencies` object: a fixed inventory getter, a successful scan function, an in-memory `UserStore` implementation, and the supplied token. Its update method merges the patch into the fixture Skill so the second assertion observes real mutation behavior.

- [ ] **Step 2: Run and verify failure**

Run: `npm test -- tests/server/api.test.ts`

Expected: FAIL because the application factory and dependency seam do not exist.

- [ ] **Step 3: Implement narrow routes and local-request checks**

Create routes:

- `GET /api/health`
- `GET /api/inventory`
- `POST /api/scan`
- `PATCH /api/skills/:id`
- `POST /api/categories`
- `PATCH /api/categories/:id`
- `PUT /api/categories/order`
- `DELETE /api/categories/:id`

Reject non-loopback socket addresses, invalid Host headers, unsupported Origin headers, and missing/invalid mutation tokens. Embed the token in the locally served bootstrap document, never in a query parameter. Validate request bodies with explicit type guards and return plain Chinese error messages.

- [ ] **Step 4: Serve the built client and handle fixed-port conflicts**

`src/server/index.ts` loads configuration, starts Express on `127.0.0.1`, serves `dist/client`, and exits with a clear port-conflict message. It writes no Skill source files and logs only counts and root labels, not personal notes.

- [ ] **Step 5: Run tests and commit**

Run: `npm test -- tests/server/api.test.ts`

Expected: PASS for inventory, scan, mutations, validation, local checks, and retained-snapshot failures.

Commit: `git add src/server/app.ts src/server/index.ts tests/server/api.test.ts tests/helpers/server-fakes.ts && git commit -m "feat: add local skill manager API"`

### Task 6: Build Searchable Grid And List Views

**Files:**
- Create: `src/client/main.tsx`
- Create: `src/client/App.tsx`
- Create: `src/client/api.ts`
- Create: `src/client/inventory.ts`
- Create: `src/client/components/Sidebar.tsx`
- Create: `src/client/components/Toolbar.tsx`
- Create: `src/client/components/SkillGrid.tsx`
- Create: `src/client/components/SkillList.tsx`
- Create: `src/client/styles.css`
- Create: `tests/helpers/client-fakes.ts`
- Test: `tests/client/inventory.test.ts`
- Test: `tests/client/app.test.tsx`

- [ ] **Step 1: Write pure search/filter tests**

```ts
import { describe, expect, it } from "vitest";
import { filterSkills } from "../../src/client/inventory.js";
import { skillFixture } from "../helpers/client-fakes.js";

it("searches title, description, prompt, note, category, and source", () => {
  const result = filterSkills([skillFixture({ note: "PRD 前使用" })], {
    query: "PRD",
    categoryId: "all",
    favoritesOnly: false,
    sources: [],
    health: []
  });
  expect(result.map((skill) => skill.id)).toEqual(["pm-make"]);
});
```

- [ ] **Step 2: Write the failing UI rendering test**

Render `App` with a fake API and assert that the left category counts, search input, grid/list icon buttons with tooltips, source chips, and Skill title/description/prompt preview are visible. Assert that switching to list mode does not remove any inventory item.

- [ ] **Step 3: Run and verify failures**

Run: `npm test -- tests/client/inventory.test.ts tests/client/app.test.tsx`

Expected: FAIL because the client application is absent.

- [ ] **Step 4: Implement the inventory client**

Use a three-column CSS grid with a 180px navigation rail, flexible inventory, and 300px detail panel. Use Lucide icons for search, grid, list, refresh, filter, star, copy, and category actions; every icon-only control has an accessible label and tooltip. Keep card radius at 7px, avoid nested cards, and use a restrained neutral palette with blue selection, amber favorite, and red warnings.

Persist layout and filters in `localStorage`. Keep search and filtering pure in `inventory.ts`. The initial screen is the actual manager, not an introduction or landing page.

`tests/helpers/client-fakes.ts` exports a complete `SkillRecord` factory and a `createFakeApi` implementation whose methods update an in-memory inventory and record calls. It uses the shared contracts, so UI tests cannot silently drift from the server response shape.

- [ ] **Step 5: Run tests and commit**

Run: `npm test -- tests/client/inventory.test.ts tests/client/app.test.tsx`

Expected: PASS in grid and list modes.

Commit: `git add src/client tests/client tests/helpers/client-fakes.ts && git commit -m "feat: add searchable skill inventory"`

### Task 7: Add Detail Editing And Category Management

**Files:**
- Create: `src/client/components/DetailPanel.tsx`
- Create: `src/client/components/CategoryDialog.tsx`
- Modify: `src/client/App.tsx`
- Modify: `src/client/api.ts`
- Modify: `src/client/styles.css`
- Test: `tests/client/editing.test.tsx`

- [ ] **Step 1: Write interaction tests**

Test these complete behaviors with a fake API:

```ts
it("saves category, favorite, and note without editing source metadata", async () => {
  const api = createFakeApi();
  render(<App api={api} />);
  await userEvent.click(await screen.findByText("PM-Make"));
  await userEvent.click(screen.getByLabelText("收藏 PM-Make"));
  await userEvent.selectOptions(screen.getByLabelText("分类"), "product");
  await userEvent.clear(screen.getByLabelText("我的备注"));
  await userEvent.type(screen.getByLabelText("我的备注"), "PRD 前使用");
  await userEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(api.updateSkill).toHaveBeenCalledWith("pm-make", {
    favorite: true,
    categoryId: "product",
    note: "PRD 前使用"
  });
});
```

Also test category create/rename/reorder/delete, delete confirmation, note preservation, prompt copy, generated-prompt badge, save failure, and narrow-width drawer behavior.

- [ ] **Step 2: Run and verify failure**

Run: `npm test -- tests/client/editing.test.tsx`

Expected: FAIL because detail editing is absent.

- [ ] **Step 3: Implement details and categories**

The desktop detail panel opens when an item is selected. Below 950px it becomes a full-height drawer with an icon close button. Category deletion states exactly how many Skills move to `未分类`. Notes use an explicit Save action with dirty state and failed-save retry. Favorite changes save immediately and roll back on failure. Copy shows a short non-blocking confirmation.

- [ ] **Step 4: Run tests and commit**

Run: `npm test -- tests/client/editing.test.tsx tests/client/app.test.tsx`

Expected: PASS for editing, failure recovery, and responsive behavior.

Commit: `git add src/client tests/client && git commit -m "feat: manage skill categories and notes"`

### Task 8: Install The Per-User Background Service

**Files:**
- Create: `scripts/install-service.sh`
- Create: `scripts/uninstall-service.sh`
- Create: `tests/scripts/service-scripts.test.ts`
- Create: `docs/skill-manager-task-message.md`

- [ ] **Step 1: Write setup-script contract tests**

Read the scripts as text and assert they:

- use `set -euo pipefail`;
- bind the launch command to `127.0.0.1` and the configured fixed port;
- create files only under the repository, `~/Library/Application Support/Codex Skill Manager`, and `~/Library/LaunchAgents`;
- use `launchctl bootstrap gui/$UID` and `bootout gui/$UID`;
- do not remove Skill roots or user data during normal uninstall;
- verify `/api/health` after installation.

- [ ] **Step 2: Run and verify failure**

Run: `npm test -- tests/scripts/service-scripts.test.ts`

Expected: FAIL because the scripts are absent.

- [ ] **Step 3: Implement idempotent setup and removal**

`install-service.sh` runs the production build, creates or preserves the application token with mode `0600`, writes `com.openai.codex-skill-manager.plist`, bootstraps it, and polls the health endpoint. It refuses to overwrite an unrelated plist. `uninstall-service.sh` unloads the manager agent and removes its plist but preserves user data unless called with an explicit `--purge-data` flag.

Write `docs/skill-manager-task-message.md` with the task title, fixed local URL, one-sentence purpose, and recovery command. Do not claim that Codex automatically opens the link.

- [ ] **Step 4: Run tests and commit**

Run: `npm test -- tests/scripts/service-scripts.test.ts`

Expected: PASS.

Commit: `git add scripts tests/scripts docs/skill-manager-task-message.md && git commit -m "feat: install local manager service"`

### Task 9: Verify End-To-End Behavior And Source Immutability

**Files:**
- Create: `playwright.config.ts`
- Create: `tests/e2e/manager.spec.ts`
- Create: `scripts/smoke-scan.ts`
- Modify: `package.json`

- [ ] **Step 1: Write browser workflows**

Use a temporary fixture root and temporary data path. Test loading inventory, searching, changing source filters, switching grid/list, editing category/favorite/note, deleting a category, copying a prompt, re-scanning, and retaining edits after reload. Capture desktop `1440x900` and narrow `820x900` screenshots and assert the main panes have non-zero dimensions with no horizontal document overflow.

- [ ] **Step 2: Run and verify the browser test exposes missing integration**

Run: `npm run build && npm run test:e2e`

Expected: FAIL until the production server accepts fixture-root and data-path overrides used only by tests.

- [ ] **Step 3: Add explicit test-only configuration overrides**

Allow `SKILL_MANAGER_ROOTS`, `SKILL_MANAGER_DATA_DIR`, and `SKILL_MANAGER_PORT` only at process startup. Parse roots as JSON and reject invalid or non-absolute paths. Production defaults remain the four approved roots and the stable port.

- [ ] **Step 4: Implement the read-only machine smoke scan**

Before scanning, hash every discovered `SKILL.md` and `agents/openai.yaml`; run the real scanner; hash them again; fail if any hash or file count changes. Print only aggregate source counts, duplicate count, warning count, and unchanged-file confirmation.

- [ ] **Step 5: Run complete verification**

Run: `npm run check`

Expected: all unit, integration, client, build, and Playwright checks PASS.

Run: `npx tsx scripts/smoke-scan.ts`

Expected: all available default roots are reported, representative records parse, and output ends with `Skill source files unchanged`.

- [ ] **Step 6: Inspect screenshots and commit**

Open the two Playwright screenshots and verify the Skill inventory is nonblank, panes align, text does not overlap, the narrow detail drawer fits the viewport, and grid/list controls do not shift layout.

Commit: `git add playwright.config.ts tests/e2e scripts/smoke-scan.ts package.json package-lock.json && git commit -m "test: verify skill manager workflows"`

### Task 10: Install Locally And Create The Codex Entry

**Files:**
- Modify: `docs/skill-manager-task-message.md` only if the verified port or recovery command changed.

- [ ] **Step 1: Run the installer with explicit user approval**

Run: `./scripts/install-service.sh`

Expected: build succeeds, LaunchAgent is loaded, and `http://127.0.0.1:43127/api/health` returns a healthy response.

- [ ] **Step 2: Open the installed manager and run a live workflow**

Open the stable local URL in Codex's in-app browser. Search for a known installed Skill, switch views, add a temporary note, reload, and confirm it persists. Remove the temporary note before handoff.

- [ ] **Step 3: Create and pin the Codex task**

Create a user-owned Codex task titled `Skill 管理器`, send the exact verified content from `docs/skill-manager-task-message.md`, and pin it using supported Codex task tools. Do not write undocumented Codex databases when task tools are unavailable; report that remaining manual product action plainly.

- [ ] **Step 4: Final verification and commit**

Run: `npm run check && npx tsx scripts/smoke-scan.ts && git status --short`

Expected: checks PASS, Skill files remain unchanged, and the worktree contains no unintended generated files.

Commit any verified documentation correction only: `git add docs/skill-manager-task-message.md && git commit -m "docs: finalize skill manager entry"`.
