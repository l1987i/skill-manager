# Skill Usage Ranking Design

Date: 2026-08-13

## Goal

Add a `使用排名` collection to the local Skill Manager so the user can compare how often currently installed Skills were actually used by Codex during the trailing 90 days and identify Skills with no observed use.

## Confirmed Decisions

- Only Codex session history is counted. Claude, CC Switch, Agents, and other client histories are excluded.
- The reporting window is the trailing 90 days, calculated at request time.
- One Skill contributes at most one use per Codex task, even if its instructions are loaded repeatedly in that task.
- A use requires tool-call evidence that directly targets that Skill's `SKILL.md`. Skill catalog injection, ordinary chat text, `$skill-name` mentions, generated prompts, search results, and inventory scanning are not uses.
- `使用排名` is a dedicated table view rather than the normal grid or list view.
- The table includes a compact horizontal bar column. Its numeric value is identical to the trailing-90-day use count.
- This feature is read-only. Deleting or uninstalling Skills remains out of scope.

## User Experience

The sidebar collection navigation adds `使用排名` immediately below `收藏`. Selecting it keeps the existing query, source, health, and tag filters active, but replaces the grid/list result renderer with a ranking table. The normal grid/list preference is preserved and resumes when the user returns to another collection.

The ranking table contains:

1. `Skill`: title, with the canonical name available as secondary text when needed for disambiguation;
2. `来源`: the existing source badges;
3. `近 90 天使用次数`: the exact integer count;
4. `调用量`: a compact horizontal comparison bar.

Rows are ordered by use count descending. Ties are ordered by most recent use descending, with Skills that have never been used after Skills with a recorded date, then by title using the existing locale-aware name ordering.

The count cell displays `N 次`. A zero-count Skill displays `0 次`; the bar cell shows an empty track and the text `未使用`. A nonzero bar exposes the same exact count in its accessible name and tooltip.

The longest visible bar represents the highest count in the current filtered result set. Other bars use `count / visibleMaximum` of the track width. The renderer clamps widths to the zero-to-100-percent range. All zero-count result sets render empty tracks without division by zero.

Selecting a row opens the existing Skill detail panel. Ranking does not add a destructive control.

## Responsive Behavior

Desktop uses the full four-column table. The count column remains numeric and right aligned; the bar track has a stable width so row content cannot resize it.

At the existing narrow breakpoint, the source column may be visually collapsed into the Skill cell, while the exact count and bar remain visible. The table must fit the viewport without horizontal scrolling, text overlap, or clipped counts. The bar track retains a stable responsive constraint rather than scaling its text or row height with viewport width.

## Usage Evidence

The server reads Codex JSONL task records under `~/.codex/sessions`. Each JSONL file represents one task for deduplication purposes. It streams records line by line and never loads the full history corpus into memory.

Only response items representing tool calls are inspected. A record is usage evidence when a tool-call argument directly contains one of the following:

- the normalized absolute path of a current Skill source `SKILL.md`;
- a normalized `.../skills/<known-skill-alias>/SKILL.md` path whose alias resolves unambiguously to a current inventory Skill.

Tool output, assistant messages, user messages, session instructions, memory citations, environment descriptions, and arbitrary occurrences of a Skill name are ignored. Directory-wide inventory commands that target only a Skill root are ignored because they do not directly target a specific `SKILL.md`.

The detector supports the current Codex custom-tool-call record shape and isolates record-shape parsing from path matching so a future native Skill-call representation can be added without changing counting or UI contracts. Malformed JSONL lines are skipped and reported as a non-fatal usage warning.

### Skill Identity

Exact current source paths are the strongest match. Historical versioned plugin paths are matched through the directory immediately containing `SKILL.md`, then resolved against current Skill IDs, canonical names, and current source-directory aliases using case-insensitive normalized comparison.

An alias that maps to more than one current Skill is not counted. This prevents a guessed attribution. A merged multi-source Skill receives one task-level use even if two of its source copies are loaded in the same task.

Deleted historical Skills do not appear because the ranking is based on the current inventory. A current Skill with no matched evidence receives a confirmed count of zero only after the usage scan succeeds.

## Time Window And Counting

The server evaluates a rolling interval from `now - 90 days` through `now`. Task eligibility uses the session timestamp from `session_meta`; a valid timestamp in the JSONL filename is a fallback when session metadata is unavailable. Files whose task time cannot be established are skipped with a warning rather than assigned to the window.

For every eligible task, the detector builds a set of matched current Skill IDs. Each ID in that set increments its Skill count once and may update `lastUsedAt` from the task timestamp. Repeated loads, retries, or multiple source paths in the same task do not add uses.

The 90-day boundary is recalculated for every usage response, so cached entries can age out without requiring their source file to change.

## Server Boundary And Cache

Usage analysis is separate from inventory scanning and user metadata storage. It does not modify `user-data.json`, Skill files, source roots, tags, favorites, or notes.

The server exposes usage data through a new read-only `GET /api/usage` endpoint. Existing inventory and rescan responses remain unchanged. The client requests usage only when `使用排名` is selected, so ordinary library loading and existing inventory business logic are not delayed by history analysis. The response includes:

- window start and end timestamps;
- usage status: `ready` or `unavailable`;
- per-Skill `count` and `lastUsedAt` values when ready;
- non-fatal warnings and a user-safe error message when unavailable.

The first request performs a streaming scan. A separate usage cache in the manager application-support directory stores per-task timestamp, matched Skill IDs, source-file size, and modification time. On later requests, unchanged task files reuse cached task results; new or changed files are reparsed. Entries outside the rolling window may be discarded. Cache writes use the same atomic-file principles as the existing Store.

The cache is derived data. A missing, invalid, stale-schema, or partially written cache is discarded and rebuilt. Cache failure does not corrupt inventory or user metadata.

Because current source paths and aliases can change after a rescan, cache entries retain normalized evidence aliases in addition to resolved IDs, or are invalidated by an inventory-identity fingerprint. The implementation must not keep attributing historical evidence to a different Skill after inventory identity changes.

## Loading And Failure States

The ordinary Skill inventory remains usable while usage analysis runs. The `使用排名` collection shows a bounded loading state until the usage snapshot is available. Leaving and returning to the ranking reuses the current successful client snapshot unless a rescan invalidates it; the retry action explicitly starts a new request.

If the session directory cannot be read, the history scan fails, or no trustworthy time or identity mapping can be produced, the ranking view shows `使用数据暂不可用` with a retry action. Unknown data is never converted into zero counts. Non-fatal malformed files or ambiguous aliases produce a compact warning summary while all trustworthy results remain available.

A successful scan with no evidence is distinct from failure: every current Skill displays `0 次` and `未使用`.

## Client State And Filtering

The collection scope adds `usage-ranking`. It is persisted with the existing preference mechanism. Selecting the ranking scope clears neither query nor facet selections. Returning to `all`, `favorites`, or `untagged` restores the previously selected grid/list renderer.

Filtering runs before bar normalization. Therefore the largest bar always describes the largest value among currently visible rows, while the exact count remains the global trailing-90-day count for that Skill. Search and facet filtering never alter counts.

The sidebar label exposes an accessible name describing the collection, not a misleading item total. The count displayed beside it, if retained for visual consistency, is the number of currently installed Skills represented by the ranking rather than a usage total.

## Privacy And Safety

- Session parsing remains local and read-only.
- The API returns only aggregate counts, last-used timestamps, window metadata, and safe warnings. It never returns prompts, messages, tool arguments, session paths, task IDs, or task contents.
- The feature does not transmit history or usage data over the network.
- Existing loopback, host, origin, token, content-security-policy, and no-store protections remain unchanged.

## Testing

### Usage Analyzer Unit Tests

- counts a direct current `SKILL.md` path in a tool call;
- matches a historical versioned plugin path through an unambiguous alias;
- ignores catalog instructions, messages, `$skill-name` text, tool output, root-only scans, and unrelated files;
- deduplicates repeated evidence within one task;
- merges evidence from multiple source paths into one Skill use per task;
- excludes tasks before the rolling 90-day boundary;
- sorts ties by last use and then title;
- skips malformed lines, ambiguous aliases, and tasks with no trustworthy timestamp without inventing zero evidence;
- distinguishes a successful zero-evidence scan from an unavailable scan;
- reuses unchanged cache entries, reparses changed entries, ages out old entries, and rebuilds invalid cache data.

### API And Component Tests

- the new read-only usage response carries window metadata and per-Skill usage without exposing task contents;
- the sidebar exposes `使用排名` in the confirmed position and pressed/current state;
- selecting it renders the ranking table regardless of the saved grid/list preference;
- rows sort by count, last use, and title in the confirmed order;
- exact counts equal bar accessible values;
- bars normalize against the current filtered maximum and handle all-zero results;
- zero rows show `0 次` and `未使用`;
- query, source, health, and tag filters continue to work without changing counts;
- row selection opens the existing detail panel;
- unavailable usage never renders zero-count claims.

### Browser And Responsive Tests

- the live manager shows real trailing-90-day results at `http://127.0.0.1:43127/`;
- desktop and narrow layouts remain readable without overlap or horizontal scrolling;
- count and bar columns remain visible at the narrow breakpoint;
- the highest visible nonzero row fills the track and lower rows are proportional;
- zero-use Skills are visibly distinct;
- the page remains nonblank and existing inventory, editing, rescan, tag, favorite, and detail workflows remain functional.

## Out Of Scope

- usage from non-Codex clients;
- configurable time windows;
- daily or weekly trend charts;
- per-task drill-down or exposure of task content;
- deletion, uninstall, bulk cleanup, or cleanup recommendations;
- treating prompt copies, names in chat, or inventory discovery as Skill use;
- changing Skill classification, scan-root behavior, or user metadata format.
