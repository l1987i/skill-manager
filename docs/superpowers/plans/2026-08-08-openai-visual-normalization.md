# OpenAI-Inspired Visual Normalization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver and approve an OpenDesign high-fidelity visual reference, then normalize the existing Skill Manager UI to the imported compact OpenAI-inspired design system without changing behavior.

**Architecture:** Treat the supplied design-system package as the token source of truth and expose it through a project-local OpenDesign system. Build four static, realistic visual states for approval before touching production presentation. After approval, implement the same visual contract primarily in `src/client/styles.css`, adding focused CSS/browser assertions while leaving React handlers, state, props, server code, and persistence unchanged.

**Tech Stack:** OpenDesign HTML viewer, semantic HTML/CSS, React 19, TypeScript, Vitest, Testing Library, Playwright, Lucide React, Vite.

---

## File Responsibility Map

- `opendesign/index.html`: stock OpenDesign viewer downloaded by the setup skill.
- `opendesign/manifest.json`: fully rebuilt discovery index for every mockup and design-system file.
- `opendesign/design-systems/openai-inspired/SKILL.md`: portable agent-facing rules for this product design system.
- `opendesign/design-systems/openai-inspired/README.md`: source provenance and human-facing usage index.
- `opendesign/design-systems/openai-inspired/tokens/colors_and_type.css`: canonical raw and semantic design tokens.
- `opendesign/mockups/skill-manager-openai-normalization/shared.css`: common high-fidelity mockup styling.
- `opendesign/mockups/skill-manager-openai-normalization/grid.html`: primary compact grid workspace.
- `opendesign/mockups/skill-manager-openai-normalization/list.html`: compact list state.
- `opendesign/mockups/skill-manager-openai-normalization/detail.html`: grid with the fixed detail panel open.
- `opendesign/mockups/skill-manager-openai-normalization/tag-dialog.html`: tag-management dialog state.
- `src/client/styles.css`: production visual tokens, layout, components, states, and responsive styling.
- `tests/client/tag-components.test.tsx`: static token and sidebar/toolbar CSS contract assertions.
- `tests/client/tag-editors.test.tsx`: static detail-panel and tag-dialog CSS contract assertions.
- `tests/e2e/manager.spec.ts`: real-browser geometry, computed-style, scroll, non-overlap, and screenshot checks.

No server file, shared type, inventory logic, component handler, or persistence file belongs in this change.

### Task 1: Set Up OpenDesign And Import The Supplied System

**Files:**
- Create: `opendesign/index.html`
- Create: `opendesign/manifest.json`
- Create: `opendesign/design-systems/openai-inspired/SKILL.md`
- Create: `opendesign/design-systems/openai-inspired/README.md`
- Create: `opendesign/design-systems/openai-inspired/tokens/colors_and_type.css`

- [ ] **Step 1: Initialize the OpenDesign viewer and folders**

Use the `opendesign:setup-opendesign` skill. It must download the stock viewer to `opendesign/index.html`, create `mockups/` and `design-systems/`, and create the initial manifest. Verify the viewer instead of replacing it with custom markup:

```bash
test -s opendesign/index.html
test -d opendesign/mockups
test -d opendesign/design-systems
```

Expected: all commands exit `0`.

- [ ] **Step 2: Write the canonical compact token file**

Create `tokens/colors_and_type.css` from the supplied `tokens.compact.json`. The file must contain these raw and semantic foundations exactly, followed by the spacing, radius, control, shadow, and motion variables used by the mockup and production CSS:

```css
:root {
  --od-color-primary: #10a37f;
  --od-color-primary-hover: #2eb08c;
  --od-color-primary-active: #067d64;
  --od-color-primary-soft: #cce3da;
  --od-color-primary-text: #003029;
  --od-color-ink: #0d0d0d;
  --od-color-text: #2a2a2a;
  --od-color-text-secondary: #626262;
  --od-color-text-tertiary: #929292;
  --od-color-page: #ffffff;
  --od-color-layout: #f5f5f5;
  --od-color-fill: #f0f0f0;
  --od-color-fill-subtle: #fafafa;
  --od-color-border: #dbdbdb;
  --od-color-border-subtle: #f0f0f0;
  --od-color-error: #ff4d4f;
  --od-color-error-soft: #fff2f0;
  --od-color-warning: #d48806;
  --od-font-sans: Inter, system-ui, -apple-system, "Segoe UI", "Helvetica Neue", Arial, sans-serif;
  --od-font-mono: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  --od-font-size-sm: 12px;
  --od-font-size-body: 14px;
  --od-font-size-title: 18px;
  --od-font-weight-strong: 600;
  --od-line-height-body: 1.5714;
  --od-space-1: 4px;
  --od-space-2: 8px;
  --od-space-3: 12px;
  --od-space-4: 16px;
  --od-space-6: 24px;
  --od-radius-sm: 5px;
  --od-radius-md: 8px;
  --od-control-height: 28px;
  --od-control-height-lg: 32px;
  --od-shadow-elevated: 0 8px 24px rgb(13 13 13 / 10%);
  --od-motion-fast: 100ms;
  --od-motion-mid: 200ms;
  --od-ease-standard: cubic-bezier(0.645, 0.045, 0.355, 1);
  --surface-primary: var(--od-color-page);
  --surface-workspace: var(--od-color-layout);
  --surface-muted: var(--od-color-fill);
  --text-primary: var(--od-color-text);
  --text-secondary: var(--od-color-text-secondary);
  --border-subtle: var(--od-color-border-subtle);
  --action-primary: var(--od-color-primary);
}
```

- [ ] **Step 3: Write the portable system instructions and provenance**

Create `SKILL.md` with the product rules: compact desktop workspace, 8px spacing baseline, 5/8px radii, 28/32px controls, near-monochrome surfaces, teal only for primary/selected/focus states, no gradients, no nested cards, stable geometry, and no interaction changes.

Create `README.md` listing the consulted package files:

```markdown
# OpenAI-Inspired Product System

Compact product-surface rules for the Skill Manager.

## Sources

- `Design-System-Inspired-by-OpenAI-Design-System.zip/DESIGN.md`
- `Design-System-Inspired-by-OpenAI-Design-System.zip/DESIGN-HANDOFF.md`
- `Design-System-Inspired-by-OpenAI-Design-System.zip/system/tokens.compact.json`
- `Design-System-Inspired-by-OpenAI-Design-System.zip/system/variables.css`
- Existing Skill Manager React components and CSS

## Index

- `SKILL.md`: visual and usage rules
- `tokens/colors_and_type.css`: canonical token contract
```

- [ ] **Step 4: Verify required discovery markers**

```bash
test -s opendesign/design-systems/openai-inspired/SKILL.md
test -s opendesign/design-systems/openai-inspired/README.md
test -s opendesign/design-systems/openai-inspired/tokens/colors_and_type.css
rg --fixed-strings -- '--od-color-primary: #10a37f' opendesign/design-systems/openai-inspired/tokens/colors_and_type.css
```

Expected: required files exist and the primary token is found.

- [ ] **Step 5: Commit the imported system**

```bash
git add opendesign/index.html opendesign/manifest.json opendesign/design-systems/openai-inspired
git commit -m "design: import OpenAI-inspired product system"
```

### Task 2: Build The High-Fidelity OpenDesign Reference

**Files:**
- Create: `opendesign/mockups/skill-manager-openai-normalization/shared.css`
- Create: `opendesign/mockups/skill-manager-openai-normalization/grid.html`
- Create: `opendesign/mockups/skill-manager-openai-normalization/list.html`
- Create: `opendesign/mockups/skill-manager-openai-normalization/detail.html`
- Create: `opendesign/mockups/skill-manager-openai-normalization/tag-dialog.html`

- [ ] **Step 1: Build the shared visual contract**

Import the canonical tokens with a path relative to the mockup folder and define the stable shell geometry:

```css
@import url("../../design-systems/openai-inspired/tokens/colors_and_type.css");

* { box-sizing: border-box; }
html, body { min-height: 100%; }
body {
  min-width: 320px;
  margin: 0;
  color: var(--text-primary);
  background: var(--surface-workspace);
  font: var(--od-font-size-body)/var(--od-line-height-body) var(--od-font-sans);
  letter-spacing: 0;
}
.app-header { height: 52px; background: var(--surface-primary); border-bottom: 1px solid var(--border-subtle); }
.app-shell { display: grid; grid-template-columns: 216px minmax(0, 1fr); min-height: calc(100vh - 52px); }
.app-shell.has-detail { grid-template-columns: 216px minmax(0, 1fr) 320px; }
.sidebar { min-width: 0; border-right: 1px solid var(--border-subtle); background: var(--surface-primary); }
.inventory-pane { min-width: 0; padding: 0 16px 24px; }
.toolbar { min-height: 48px; }
.skill-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 272px), 1fr)); grid-auto-rows: 216px; gap: 12px; }
.skill-card { display: flex; flex-direction: column; height: 100%; padding: 16px; border: 1px solid var(--od-color-border); border-radius: var(--od-radius-md); background: var(--surface-primary); }
.detail-panel { display: grid; grid-template-rows: 52px minmax(0, 1fr) 56px; height: calc(100vh - 52px); background: var(--surface-primary); }
```

Complete the file with all card, list, sidebar, toolbar, detail, dialog, state, focus, hover, selected, tooltip, scrollbar, and responsive rules specified in the approved design. Do not add gradients, large shadows, colored region backgrounds, or new controls.

- [ ] **Step 2: Create the grid reference page**

Use semantic markup matching the existing product structure: `header`, `nav aria-label="技能库"`, `main aria-label="技能清单"`, existing search/source/status/view controls, and realistic Skill titles/descriptions/prompts/tags from the current inventory. Show at least six equal-height cards, including one selected card, one favorite, one warning, long text truncation, and tag overflow.

The visual order inside each card must be:

```html
<article class="skill-card is-selected">
  <div class="skill-title-row">
    <h2>PM-Make</h2>
    <span class="state-icons favorite-icon" aria-label="已收藏">★</span>
  </div>
  <p class="skill-description">快速帮助产品经理把粗略产品想法定型成清晰、可严谨表述的产品构思。</p>
  <p class="prompt-preview">帮我把这个产品想法整理成可评审的方案，并明确目标用户、场景和成功标准。</p>
  <div class="skill-tags"><span class="tag">产品设计</span><span class="tag">需求分析</span></div>
</article>
```

Use Lucide-compatible icons already represented by the product; do not draw custom SVG assets.

- [ ] **Step 3: Create list, detail, and tag-dialog reference pages**

`list.html` uses the same shell and controls but renders one continuous list with aligned source, title, description, tags, prompt, and state tracks.

`detail.html` opens the right detail region with a fixed 52px header, scrollable grouped body, removable filled tag chips, and fixed footer containing favorite on the left and close/save on the right.

`tag-dialog.html` shows the existing tag-management dialog over the grid state with a restrained overlay, stable header/content/footer, editable tag rows, and localized destructive color only on delete actions.

All pages must reuse `shared.css`; duplicated inline visual rules are forbidden.

- [ ] **Step 4: Check static artifact integrity**

```bash
for file in grid.html list.html detail.html tag-dialog.html; do test -s "opendesign/mockups/skill-manager-openai-normalization/$file"; done
rg -n "shared.css" opendesign/mockups/skill-manager-openai-normalization/*.html
rg -n "PM-Make|产品设计|技能管理器" opendesign/mockups/skill-manager-openai-normalization/*.html
```

Expected: four nonempty pages, every page loads shared CSS, and realistic current-domain content is present.

- [ ] **Step 5: Commit the visual reference**

```bash
git add opendesign/mockups/skill-manager-openai-normalization
git commit -m "design: add Skill Manager visual reference"
```

### Task 3: Rebuild The Manifest, Verify, And Obtain Visual Approval

**Files:**
- Modify: `opendesign/manifest.json`

- [ ] **Step 1: Rebuild the manifest from a full scan**

Write the manifest from scratch with the current ISO timestamp and both discovered groups. The mockup group contains `grid.html`, `list.html`, `detail.html`, and `tag-dialog.html`; the design-system group contains `README.md`, `SKILL.md`, and `tokens/colors_and_type.css`. Paths are relative to `opendesign/`:

```json
{
  "generated": "2026-08-08T15:47:33Z",
  "sections": [
    {
      "id": "mockups",
      "label": "Mockups",
      "groups": [
        {
          "slug": "skill-manager-openai-normalization",
          "files": [
            { "label": "detail.html", "path": "mockups/skill-manager-openai-normalization/detail.html" },
            { "label": "grid.html", "path": "mockups/skill-manager-openai-normalization/grid.html" },
            { "label": "list.html", "path": "mockups/skill-manager-openai-normalization/list.html" },
            { "label": "tag-dialog.html", "path": "mockups/skill-manager-openai-normalization/tag-dialog.html" }
          ]
        }
      ]
    },
    {
      "id": "design-systems",
      "label": "Design Systems",
      "groups": [
        {
          "slug": "openai-inspired",
          "files": [
            { "label": "README.md", "path": "design-systems/openai-inspired/README.md" },
            { "label": "SKILL.md", "path": "design-systems/openai-inspired/SKILL.md" },
            { "label": "colors_and_type.css", "path": "design-systems/openai-inspired/tokens/colors_and_type.css" }
          ]
        }
      ]
    }
  ]
}
```

Immediately before writing the manifest, run `date -u +%Y-%m-%dT%H:%M:%SZ` and replace the sample `generated` value with that exact output. Every other field remains exactly as shown.

- [ ] **Step 2: Validate manifest paths and serve OpenDesign**

```bash
node -e "const fs=require('fs');const m=JSON.parse(fs.readFileSync('opendesign/manifest.json','utf8'));for(const s of m.sections)for(const g of s.groups)for(const f of g.files){if(!fs.existsSync('opendesign/'+f.path))throw new Error(f.path)}"
```

Expected: exit `0` with no missing path.

Use `opendesign:run-opendesign`; the required preview is:

```text
http://localhost:8289/opendesign/
```

- [ ] **Step 3: Run independent OpenDesign verification**

Use the verifier required by `opendesign:opendesign` in a clean context. Verify all four pages at 1440x900 and 390x844 for nonblank output, equal card geometry, legible hierarchy, fixed detail header/footer, internally scrolling content, dialog containment, no overlap, no horizontal overflow, and compliance with the supplied token system.

Expected: no blocking visual or brief-compliance findings. Fix any blocking finding and rerun verification.

- [ ] **Step 4: Commit the rebuilt manifest**

```bash
git add opendesign/manifest.json
git commit -m "design: register OpenDesign visual reference"
```

- [ ] **Step 5: Stop for user visual approval**

Provide the preview URL and ask the user to approve the visual reference. Do not start Task 4 until the user explicitly approves the OpenDesign result.

### Task 4: Add Production Tokens And Normalize The Shell, Sidebar, And Toolbar

**Files:**
- Modify: `src/client/styles.css`
- Modify: `tests/client/tag-components.test.tsx`

- [ ] **Step 1: Write failing production token and control contract tests**

Add these assertions beside the existing `clientStyles` checks:

```ts
it('uses the approved compact OpenAI-inspired production tokens', () => {
  expect(clientStyles).toContain('--color-primary: #10a37f;');
  expect(clientStyles).toContain('--color-text: #2a2a2a;');
  expect(clientStyles).toContain('--color-layout: #f5f5f5;');
  expect(clientStyles).toContain('--color-border: #dbdbdb;');
  expect(clientStyles).toContain('--control-height: 28px;');
  expect(clientStyles).toContain('--radius-standard: 8px;');
  expect(clientStyles).not.toContain('#1769d2');
});

it('keeps compact sidebar and toolbar geometry token-driven', () => {
  expect(clientStyles).toMatch(/\.toolbar\s*\{[^}]*min-height:\s*48px;/su);
  expect(clientStyles).toMatch(/\.search-control\s*\{[^}]*height:\s*var\(--control-height-lg\);/su);
  expect(clientStyles).toMatch(/\.sidebar-section button\s*\{[^}]*min-height:\s*var\(--control-height-lg\);/su);
});
```

- [ ] **Step 2: Run focused tests and verify RED**

```bash
npm test -- tests/client/tag-components.test.tsx
```

Expected: FAIL because production CSS still uses blue accent, Avenir-first typography, 38px controls, and the old raw palette.

- [ ] **Step 3: Add the production token contract**

Replace the current `:root` visual literals with the approved token set:

```css
:root {
  --skill-card-height: 216px;
  --color-primary: #10a37f;
  --color-primary-hover: #2eb08c;
  --color-primary-active: #067d64;
  --color-primary-soft: #cce3da;
  --color-primary-text: #003029;
  --color-ink: #0d0d0d;
  --color-text: #2a2a2a;
  --color-text-secondary: #626262;
  --color-text-tertiary: #929292;
  --color-container: #ffffff;
  --color-layout: #f5f5f5;
  --color-fill: #f0f0f0;
  --color-fill-subtle: #fafafa;
  --color-border: #dbdbdb;
  --color-border-subtle: #f0f0f0;
  --color-error: #d9363d;
  --color-error-soft: #fff2f0;
  --color-warning: #d48806;
  --control-height: 28px;
  --control-height-lg: 32px;
  --radius-small: 5px;
  --radius-standard: 8px;
  --motion-fast: 100ms;
  --motion-mid: 200ms;
  color: var(--color-text);
  background: var(--color-layout);
  font-family: Inter, system-ui, -apple-system, "Segoe UI", "Helvetica Neue", Arial, sans-serif;
  font-synthesis: none;
  text-rendering: optimizeLegibility;
}
```

- [ ] **Step 4: Normalize the shell, sidebar, toolbar, and global states**

Replace raw visual values in the global, header, shell, sidebar, tag navigation, toolbar, controls, alerts, and notice selectors with the tokens above. Required results:

```css
button:focus-visible,
input:focus-visible,
select:focus-visible,
textarea:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.app-header { min-height: 52px; border-color: var(--color-border-subtle); background: var(--color-container); }
.app-shell { min-height: calc(100vh - 52px); }
.sidebar { border-color: var(--color-border-subtle); background: var(--color-container); }
.sidebar-section button { min-height: var(--control-height-lg); border-radius: var(--radius-small); }
.sidebar-section button:hover { background: var(--color-fill); }
.sidebar-section button[aria-current="page"],
.sidebar-section button[aria-pressed="true"] { background: var(--color-primary-soft); color: var(--color-primary-text); }
.tag-toggle-checkbox { accent-color: var(--color-primary); }
.toolbar { top: 52px; min-height: 48px; border-color: var(--color-border-subtle); background: var(--color-layout); }
.search-control { height: var(--control-height-lg); border-color: var(--color-border); border-radius: var(--radius-standard); }
.search-control:focus-within { border-color: var(--color-primary); box-shadow: 0 0 0 1px var(--color-primary); }
```

Keep existing select option text, count labels, view buttons, icons, DOM order, handlers, and responsive behavior. Do not edit React components.

- [ ] **Step 5: Pass focused tests and commit**

```bash
npm test -- tests/client/tag-components.test.tsx tests/client/app.test.tsx
git add src/client/styles.css tests/client/tag-components.test.tsx
git commit -m "style: normalize Skill Manager workspace chrome"
```

Expected: focused tests PASS with all existing interaction expectations unchanged.

### Task 5: Normalize Grid Cards And List Rows

**Files:**
- Modify: `src/client/styles.css`
- Modify: `tests/e2e/manager.spec.ts`

- [ ] **Step 1: Write failing browser visual-contract assertions**

Add a helper that checks the first visible grid card using computed styles:

```ts
const expectOpenAiCardContract = async (page: Page): Promise<void> => {
  const card = page.locator('.skill-card').first();
  await expect(card).toBeVisible();
  const style = await card.evaluate((element) => {
    const computed = getComputedStyle(element);
    return {
      height: element.getBoundingClientRect().height,
      borderRadius: computed.borderRadius,
      backgroundColor: computed.backgroundColor,
      borderColor: computed.borderColor,
    };
  });
  expect(style).toEqual({
    height: 216,
    borderRadius: '8px',
    backgroundColor: 'rgb(255, 255, 255)',
    borderColor: 'rgb(219, 219, 219)',
  });
};
```

Call it in the existing desktop grid workflow after results load. Preserve the current equal-card, long-text, non-overlap, and screenshot assertions.

- [ ] **Step 2: Run the focused browser test and verify RED**

```bash
npm run build && npx playwright test tests/e2e/manager.spec.ts --grep "loads automatic tags"
```

Expected: FAIL because cards are still 224px with 7px radius and the old border color.

- [ ] **Step 3: Implement the approved grid and list hierarchy**

Update only presentation rules. The core geometry must resolve to:

```css
.skill-grid { grid-auto-rows: var(--skill-card-height); gap: 12px; padding-top: 16px; }
.skill-card { height: 100%; padding: 16px; border: 1px solid var(--color-border); border-radius: var(--radius-standard); background: var(--color-container); }
.skill-card:hover { border-color: #c3c3c3; box-shadow: 0 2px 8px rgb(13 13 13 / 6%); }
.skill-card.is-selected,
.skill-row.is-selected { border-color: var(--color-primary); background: var(--color-container); box-shadow: inset 0 0 0 1px var(--color-primary); }
.skill-card h2,
.skill-row h2 { color: var(--color-ink); font-size: 14px; font-weight: 600; }
.skill-card .skill-description { font-size: 14px; line-height: 1.5; -webkit-line-clamp: 2; }
.prompt-preview { color: var(--color-text-secondary); font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace; }
.tag-badge,
.tag-overflow { border-color: transparent; border-radius: var(--radius-small); background: var(--color-fill); color: var(--color-text-secondary); }
.skill-card .skill-tags { margin-top: auto; }
.skill-list { background: var(--color-container); }
.skill-row { min-height: 64px; border-color: var(--color-border-subtle); background: var(--color-container); }
.skill-row:hover { background: var(--color-fill-subtle); }
```

Keep source badges absent from grid cards and present in list rows. Do not change the `SkillGrid`, `SkillList`, or `TagBadges` markup, handlers, accessible names, truncation titles, or ordering.

- [ ] **Step 4: Pass card/list browser checks and commit**

```bash
npm run build
npx playwright test tests/e2e/manager.spec.ts --grep "loads automatic tags|keeps long grid cards|keeps long list rows"
git add src/client/styles.css tests/e2e/manager.spec.ts
git commit -m "style: normalize Skill cards and list rows"
```

Expected: focused Playwright checks PASS; equal geometry, truncation, non-overlap, and screenshots remain valid.

### Task 6: Normalize The Detail Panel And Tag Dialog

**Files:**
- Modify: `src/client/styles.css`
- Modify: `tests/client/tag-editors.test.tsx`
- Modify: `tests/e2e/manager.spec.ts`

- [ ] **Step 1: Write failing static panel/dialog CSS contracts**

Add assertions beside the existing layout tests:

```ts
it('uses fixed compact regions for detail and tag editing surfaces', () => {
  expect(clientStyles).toMatch(/\.detail-panel\s*\{[^}]*grid-template-rows:\s*52px minmax\(0, 1fr\) 56px;/su);
  expect(clientStyles).toMatch(/\.detail-scroll-region\s*\{[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior-y:\s*contain;/su);
  expect(clientStyles).toMatch(/\.detail-tag-chip\s*\{[^}]*background:\s*var\(--color-fill\);/su);
  expect(clientStyles).toMatch(/\.tag-dialog\s*\{[^}]*border-radius:\s*var\(--radius-standard\);/su);
});
```

- [ ] **Step 2: Run editor tests and verify RED**

```bash
npm test -- tests/client/tag-editors.test.tsx
```

Expected: FAIL because current detail rows use content-sized header and footer tracks, dialog radii/colors are raw values, and filled chips do not use the new tokens.

- [ ] **Step 3: Implement grouped panel and dialog presentation**

Apply the approved fixed-region and proximity rules:

```css
.detail-panel { top: 52px; grid-template-rows: 52px minmax(0, 1fr) 56px; height: calc(100vh - 52px); border-color: var(--color-border-subtle); background: var(--color-container); }
.detail-header { min-height: 52px; padding: 0 16px; border-color: var(--color-border-subtle); }
.detail-scroll-region { padding: 0 16px; overflow-y: auto; overscroll-behavior-y: contain; }
.detail-identity { padding: 16px 0; }
.detail-section { padding: 16px 0; border-color: var(--color-border-subtle); }
.detail-form-fields { gap: 16px; }
.detail-tag-chips { gap: 4px; }
.detail-tag-chip { min-height: var(--control-height); border-color: transparent; border-radius: var(--radius-small); background: var(--color-fill); }
.detail-footer { min-height: 56px; padding: 0 16px; border-color: var(--color-border-subtle); background: var(--color-container); }
.detail-footer .form-actions button { min-height: var(--control-height-lg); border-radius: var(--radius-small); }
.detail-footer .form-actions button[type="submit"] { border-color: var(--color-primary); background: var(--color-primary); color: #fff; }
.dialog-backdrop { background: rgb(13 13 13 / 32%); }
.tag-dialog { border: 1px solid var(--color-border); border-radius: var(--radius-standard); background: var(--color-container); box-shadow: 0 8px 24px rgb(13 13 13 / 10%); }
```

Map the remaining detail and dialog typography, inputs, menus, hover, focus, disabled, error, and destructive states to the same token set. Preserve fixed header/footer behavior, internal scroll, favorite-left/action-right placement, immediate close, save behavior, removable tags, add-tag menu, tag CRUD, and keyboard behavior. Do not edit `DetailPanel.tsx` or `TagDialog.tsx` unless a failing visual assertion proves CSS alone cannot satisfy the approved layout.

- [ ] **Step 4: Add real-browser fixed-region checks**

In the existing detail workflow, record the header/footer positions, scroll `.detail-scroll-region`, and assert the header/footer remain stable within one pixel:

```ts
const headerBefore = await page.locator('.detail-header').boundingBox();
const footerBefore = await page.locator('.detail-footer').boundingBox();
await page.locator('.detail-scroll-region').evaluate((node) => { node.scrollTop = node.scrollHeight; });
const headerAfter = await page.locator('.detail-header').boundingBox();
const footerAfter = await page.locator('.detail-footer').boundingBox();
expect(Math.abs((headerAfter?.y ?? 0) - (headerBefore?.y ?? 0))).toBeLessThanOrEqual(1);
expect(Math.abs((footerAfter?.y ?? 0) - (footerBefore?.y ?? 0))).toBeLessThanOrEqual(1);
```

Keep the existing close/save/tag interaction assertions intact.

- [ ] **Step 5: Pass focused panel tests and commit**

```bash
npm test -- tests/client/tag-editors.test.tsx tests/client/editing.test.tsx
npm run build
npx playwright test tests/e2e/manager.spec.ts --grep "detail|tag"
git add src/client/styles.css tests/client/tag-editors.test.tsx tests/e2e/manager.spec.ts
git commit -m "style: normalize Skill detail and tag dialog"
```

Expected: component and Playwright checks PASS with unchanged interaction behavior.

### Task 7: Verify Responsive Visual Consistency And Behavioral Preservation

**Files:**
- Modify only if verification finds a defect: `src/client/styles.css`
- Modify only if a missing invariant is discovered: `tests/e2e/manager.spec.ts`

- [ ] **Step 1: Run the complete automated suite**

```bash
npm run check
```

Expected: all Vitest, TypeScript, build, and Playwright checks PASS. No existing expectation may be weakened merely to accept a visual regression.

- [ ] **Step 2: Compare production against the approved reference**

Use the in-app browser for the production app and the OpenDesign viewer. Inspect grid, list, detail, and tag dialog at 1440x900, 1280x900, 1024x768, and 390x844. At each relevant viewport verify:

- nonblank rendering and readable text;
- no overlapping controls or content;
- no unexpected horizontal page overflow;
- equal grid-card width and height;
- stable list-row tracks;
- correct two-line description clamp and complete tooltip text;
- fixed detail/dialog header and action regions with internal content scrolling;
- visible hover, focus, selected, warning, disabled, and primary-action states;
- no blue accent remnants and no large teal-tinted surfaces;
- at least the current baseline number of usable cards at equivalent desktop dimensions.

- [ ] **Step 3: Perform a source-of-truth safety check**

```bash
git diff --name-only d2f9920..HEAD
```

Expected: only `opendesign/**`, `src/client/styles.css`, the three named client/e2e test files, this plan, and the approved design spec are present. No `src/server/**`, `src/shared/**`, `src/client/inventory.ts`, or Skill source files appear.

- [ ] **Step 4: Run independent final verification**

Use the OpenDesign verifier requirement in a clean context to compare the approved spec, OpenDesign pages, production screenshots, and changed files. Blocking findings are interaction drift, token inconsistency, unreadable or overlapping content, unstable geometry, missing states, or responsive overflow. Fix blockers, rerun focused tests, then rerun `npm run check`.

- [ ] **Step 5: Commit verification-only fixes if any**

If Step 2 or Step 4 required changes:

```bash
git add src/client/styles.css tests/e2e/manager.spec.ts
git commit -m "fix: close visual normalization gaps"
```

If no files changed, do not create an empty commit.
