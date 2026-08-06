# Codex Skill Manager Design

Date: 2026-08-06
Status: Approved in conversation, pending written-spec review

## 1. Goal

Build a local Skill management program for Codex. It inventories Skills installed on the Mac, organizes them into user-defined categories, supports search and list/grid views, and shows each Skill's title, one-line description, and example usage prompt.

The first release is a light manager. It can edit categories, favorites, and notes, but it does not install, disable, uninstall, move, or rewrite Skills.

## 2. Product Entry And Platform Constraint

Codex does not expose a supported extension point for adding an arbitrary fixed navigation row in the sidebar location shown by the user. The selected supported approximation is:

1. Create and pin a Codex task named `Skill 管理器`.
2. Keep a stable local-manager link in that task.
3. Open the manager in Codex's in-app browser.
4. Run a local service bound only to `127.0.0.1` so the link remains available.

Opening the pinned task cannot automatically navigate to the manager. The normal path is two actions: open the pinned task, then open its fixed manager link. Modifying the Codex application bundle is explicitly out of scope because it is unsupported and would be overwritten by application updates.

## 3. Scope

### Included

- Scan installed Skill metadata from configured local sources.
- De-duplicate copies of the same Skill while retaining all source locations.
- Show installation source and metadata health.
- Search title, description, prompt, category, and personal notes.
- Filter by category, favorite state, source, and metadata health.
- Switch between grid and list layouts.
- View title, one-line description, usage prompt, source paths, and metadata status.
- Create, rename, reorder, and delete personal categories.
- Assign one primary category to each Skill.
- Favorite Skills and add personal notes.
- Copy a usage prompt.
- Re-scan without losing user-managed data.

### Not Included In Version 1

- Install, update, disable, uninstall, move, or delete a Skill.
- Edit `SKILL.md`, `agents/openai.yaml`, plugin manifests, or marketplace files.
- Modify the Codex desktop application or add an unsupported native sidebar item.
- Synchronize settings between computers.
- Guarantee that a Skill is registered in a specific already-open Codex conversation.

## 4. Reliable Status Language

The manager can reliably report:

- the source root where a Skill was discovered;
- whether its files and metadata can be parsed;
- whether it is in a Codex Skill directory, an Agents directory, a CC Switch directory, or an installed plugin cache;
- whether multiple on-disk copies were merged into one inventory item.

Codex currently provides no stable local API for asking which Skills are registered in one specific open conversation. The UI therefore uses source-oriented status labels such as `Codex 目录`, `插件安装`, `Agents 目录`, `CC Switch 目录`, and `配置异常`. It does not label a Skill `当前会话可调用` solely because a file exists on disk.

## 5. Information Architecture

The selected layout is a library-style three-pane desktop view.

### Left Navigation

- All Skills
- Favorites
- Uncategorized
- User categories
- Create category
- Source filters
- Metadata-health filters

### Main Inventory

- Search field
- Source and health filter controls
- Grid/list segmented control
- Re-scan action
- Skill cards or rows

Grid cards show source, title, one-line description, a truncated prompt preview, and favorite state. List rows show the same fields at higher density.

### Right Detail Panel

- Title and source/status badges
- Full one-line description
- Favorite toggle
- Category selector
- Personal notes
- Full usage prompt with copy action
- All source paths for de-duplicated copies
- Metadata warnings when present

At narrow widths, the detail panel becomes a drawer so the inventory remains usable.

## 6. System Architecture

### 6.1 Local Service

A small local service binds to `127.0.0.1` on a stable configured port. It serves the web UI and a JSON API. It must never bind to a public network interface.

The service is installed as a per-user macOS background agent so the pinned task's link normally works without a manual start command. Installation and removal of that background agent are separate explicit setup actions.

### 6.2 Skill Scanner

The scanner searches these default roots when they exist:

- `~/.codex/skills`
- `~/.agents/skills`
- `~/.cc-switch/skills`
- `~/.codex/plugins/cache`

Users can disable a root or add another local root later through configuration. The scanner follows only safe in-root paths and does not traverse symlink targets outside the configured roots by default.

### 6.3 Metadata Parser

For each Skill, the parser reads:

1. `SKILL.md` YAML frontmatter for canonical name and description.
2. `agents/openai.yaml` for `display_name`, `short_description`, and `default_prompt` when present.
3. Plugin metadata to identify plugin ownership and installed version when applicable.

Display precedence is:

- Title: `agents/openai.yaml.display_name`, then `SKILL.md.name`, then folder name.
- One-line description: `agents/openai.yaml.short_description`, then normalized `SKILL.md.description`.
- Usage prompt: the first `default_prompt`, then a deterministic suggested prompt derived from title and description.

Fallback prompts are marked `自动生成` so users can distinguish authored metadata from manager-generated guidance.

### 6.4 De-duplication

The primary identity key is the normalized `SKILL.md.name`. If the name is missing, the scanner uses a source-qualified folder identity and marks the record as unhealthy instead of merging it speculatively.

When valid records share the same normalized name:

- show one inventory item;
- retain every source path and source type;
- choose the display metadata from the highest-quality record, preferring explicit `agents/openai.yaml` UI metadata;
- surface version or description conflicts in the detail panel;
- preserve user category, favorite, and notes at the normalized Skill identity level.

### 6.5 User Data Store

User-managed fields live outside Skill folders in the manager's application-support directory. Version 1 stores a small versioned JSON document with atomic replace-on-save behavior.

Per-Skill fields:

- identity key;
- primary category ID;
- favorite boolean;
- personal note;
- first-seen and last-seen timestamps;
- missing-since timestamp when no copy is found.

Category fields:

- ID;
- name;
- sort order;
- created and updated timestamps.

Deleting a category requires confirmation and moves its Skills to `Uncategorized`; it never deletes a Skill or its personal note.

Removed Skills retain their user-managed data for 30 days. Reinstalling a Skill with the same identity restores its category, favorite state, and note. Expired records are removed during a later successful save, not during a failed scan.

## 7. Data Flow

### Initial Load

1. Browser loads the local UI.
2. UI requests the latest inventory and user settings.
3. If no successful inventory exists, the service starts a scan and returns a loading state.
4. Scanner discovers files, parser normalizes metadata, and de-duplication builds inventory items.
5. Service merges inventory items with user-managed fields.
6. UI renders categories, filters, counts, cards, and details.

### Re-scan

1. User selects `重新扫描`.
2. Service creates a new inventory snapshot without mutating the current one.
3. A successful complete scan replaces the prior snapshot atomically.
4. A partial scan replaces healthy roots while retaining explicit errors for failed roots.
5. User-managed data is merged by identity and remains unchanged.

### Edit

1. User changes category, favorite state, or note.
2. UI sends a narrow update for one Skill.
3. Service validates the identity and category.
4. Service writes a new data-file version atomically.
5. UI updates only after the service confirms the save.

## 8. Search And Filtering

Search is case-insensitive and covers:

- display title and canonical name;
- one-line description;
- usage prompt;
- personal note;
- category name;
- source label.

Multiple filters combine with AND semantics. Selecting multiple values within one filter group uses OR semantics. Search and filters update counts without changing saved categories or favorites.

The selected layout mode and last-used filters may be stored as UI preferences. They are not Skill metadata.

## 9. Error Handling

- One malformed Skill never stops the full scan.
- A missing name, invalid YAML file, unreadable file, escaped symlink, or conflicting duplicate becomes a visible warning on that item.
- A failed source root appears in a scan summary with the root path and a plain-language cause.
- The last successful inventory remains visible when a new scan fails completely.
- Failed writes leave the prior user-data file intact and show a retryable inline error.
- A busy or unrelated process on the configured port prevents startup; the manager reports the conflict instead of selecting a random port that would break the pinned link.
- The service provides a health endpoint used by setup and smoke tests.

## 10. Local Security And Privacy

- Bind only to `127.0.0.1`.
- Reject non-local host headers and unsupported origins.
- Require an application token for state-changing API calls.
- Read only configured roots.
- Write only to the manager's own application-support directory.
- Never send Skill content, paths, notes, or prompts over the network.
- Escape all parsed metadata before rendering it in HTML.

## 11. Testing Strategy

### Unit Tests

- YAML/frontmatter parsing and fallback behavior
- `openai.yaml` precedence
- deterministic suggested prompts
- identity normalization and duplicate merging
- conflict warnings
- source classification
- search and filter semantics
- 30-day missing-record retention
- atomic user-data updates

### Integration Tests

- scan fixture trees representing all four default sources;
- continue after malformed or unreadable Skills;
- preserve user data across re-scan and duplicate-source changes;
- reject writes with an invalid token, identity, or category;
- retain the last successful snapshot after total scan failure.

### UI Tests

- grid/list switching;
- search and filter combinations;
- open and close the detail drawer/panel;
- edit category, favorite, and note;
- copy authored and generated prompts;
- loading, empty, warning, save-failure, and scan-failure states;
- desktop and narrow in-app-browser widths without overlap.

### Machine Smoke Test

Run a read-only scan against the current Mac, compare discovered source counts, inspect representative Skills from every source, and confirm that no Skill file changed.

## 12. Acceptance Criteria

Version 1 is complete when:

1. The pinned Codex task contains a stable link that opens the manager in the in-app browser.
2. The local service starts automatically for the signed-in user and exposes only a loopback address.
3. The manager scans every existing default source and reports unavailable roots without failing.
4. Duplicate copies appear once with all source locations visible.
5. Every healthy Skill shows a title, one-line description, and authored or clearly marked generated prompt.
6. Search finds matching title, description, prompt, category, source, and note text.
7. Category, favorite, and note edits persist after browser reload and re-scan.
8. Category deletion moves affected Skills to `Uncategorized` without losing notes or favorites.
9. Grid and list layouts both work at the target desktop and narrow widths.
10. Malformed Skills and failed roots produce actionable warnings while healthy Skills remain usable.
11. Automated tests pass and the machine smoke test confirms that Skill source files were not modified.

## 13. Delivery Boundaries

Implementation will produce the local application, setup/removal scripts for the per-user background service, automated tests, and instructions used inside the pinned Codex task. Creating or pinning the actual Codex task may require a supported Codex task-management action at installation time; it will not be emulated by editing undocumented Codex databases.
