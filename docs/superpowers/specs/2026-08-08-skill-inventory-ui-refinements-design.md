# Skill Inventory UI Refinements Design

Date: 2026-08-08

## Goal

Refine the multi-tag Skill inventory so its facet numbers remain predictable, the desktop sidebar has a dedicated tag scroll area, grid cards stay the same size, and source filtering communicates stable inventory totals without replacing accessible native controls.

## Confirmed Decisions

- Tag counts always represent the complete inventory and never change because of query, source, health, scope, or tag filters.
- The source dropdown shows complete-inventory counts for every option.
- A Skill with multiple source kinds contributes once to every associated source kind. The `all` source count remains the number of unique Skills.
- Desktop uses the selected sidebar layout: library collections and health controls stay fixed while only the tag area scrolls vertically.
- The tag area supports list and chip display modes.
- List mode keeps primary single-select plus auxiliary multi-select AND filtering.
- Chip mode supports only primary single-select. Chips fill the current row before wrapping to another row.
- Switching from list mode to chip mode clears tag selection only when more than one tag is selected. Zero or one selected tag is preserved.
- The tag display mode is persisted with client preferences. Existing users default to list mode after preference migration.
- Grid cards use one stable height at every given layout mode. Long content is truncated inside reserved content regions and cannot resize one card.
- Native source and health selects remain in use. Their right padding is increased so the native disclosure icon is not crowded against the border.

## Inventory Counts

`deriveInventoryCounts` remains the single count primitive. The App derives one `catalogCounts` value from the complete `inventory.skills` collection with no active filters and passes it to both Sidebar and Toolbar.

Filtered result composition remains unchanged:

- query searches title, description, prompt, source labels, notes, and tag names;
- source is single-select;
- health can represent all, healthy, or warning;
- list-mode tag combinations use AND semantics;
- scope represents all, favorites, or untagged.

Displayed facet totals no longer describe the current result set. This is intentional: they describe catalog membership and remain stable while the user explores filters.

The source option labels are:

- `全部来源（N）`
- `Codex（N）`
- `Agents（N）`
- `CC Switch（N）`
- `插件（N）`
- `自定义（N）`

The accessible name of the select stays `工具栏来源筛选`; only option text changes.

## Tag Display Modes

Client preferences add `tagDisplay: "list" | "chips"`. The current preference version is migrated without losing query, source, health, scope, selected tags, or inventory view mode. Missing or invalid values resolve to `list`.

The tag section header contains a compact two-icon segmented control:

- list icon: `列表样式`;
- tags icon: `标签样式`.

Both buttons expose `aria-label`, `title`, and `aria-pressed`.

### List Mode

Each tag uses the existing primary button plus auxiliary checkbox. Primary buttons implement fast single-selection; checkboxes add or remove tags from the AND combination.

### Chip Mode

Each tag renders as one button containing the tag name and stable count. There are no auxiliary checkboxes. Selecting a chip replaces the prior tag selection; selecting the active chip clears it.

When the display mode changes from list to chips:

- zero selected tags stay empty;
- one selected tag is retained;
- two or more selected tags are cleared before the chip mode is published and persisted.

Returning to list mode retains the current zero-or-one selection.

## Desktop Sidebar Layout

The desktop application shell remains a three-region layout. The sidebar is constrained to the viewport below the application header and no longer scrolls as one surface.

Inside the sidebar:

1. the Skill library title is fixed;
2. collection navigation is fixed;
3. the tag section receives all remaining height and uses `overflow-y: auto`;
4. health controls are fixed at the bottom.

The tag header and display-mode control remain visible at the top of the tag section. Only tag rows or chips scroll. Overscroll is contained so wheel and trackpad movement at the tag boundary does not scroll the inventory pane.

At widths below the existing mobile breakpoint, the sidebar keeps its horizontal navigation behavior and does not introduce a nested vertical tag scroller. The tag section becomes one viewport-bounded segment within that horizontal strip. In chip mode, chips wrap inside that bounded segment instead of expanding the outer strip into one unbroken tag row.

## Card Geometry

The grid establishes a shared card row height through one CSS custom property. Every grid item and `.skill-card` fills that height.

The card reserves stable regions for:

- source badges and state icons;
- up to three visible tag badges plus `+N`;
- one truncated title line;
- one truncated description line;
- a fixed maximum prompt preview.

Dynamic selection, warning icons, tag names, `+N`, generated prompts, and long descriptions cannot change card dimensions. The same stable card height applies when the grid collapses to one column on mobile. List rows keep their existing list-specific geometry.

## Toolbar Geometry

Source and health controls continue to use native `select` elements. Their right padding is increased while preserving the existing height, border radius, type scale, focus ring, and responsive grid placement. Option counts are text, so no custom menu or custom focus management is introduced.

## Error Handling And State Safety

- Invalid persisted tag display values fall back to list mode.
- A deleted tag continues to be removed from selected preferences before render.
- Switching display modes uses the same serialized preference update path as other client filters.
- No server API, Store, Skill file, directory, symlink, or source metadata behavior changes.
- Rescan, tag CRUD, favorites, detail editing, and readonly inventory validation remain unchanged.

## Testing

### Unit And Component Tests

- catalog tag totals stay unchanged across query, source, health, scope, and tag selection;
- source counts are deduplicated per source kind and remain complete-inventory totals;
- source option text includes counts and keeps the select accessible name;
- preference migration defaults to list mode and round-trips chip mode;
- list mode keeps auxiliary AND selection;
- chip mode exposes no auxiliary checkboxes and replaces the selected tag;
- switching to chips clears multi-selection but retains zero-or-one selection;
- display-mode controls expose pressed state and accessible labels.

### Browser And Responsive Tests

- desktop tag scrolling does not move collection navigation, health controls, or the inventory pane;
- the tag section has real overflow when the catalog exceeds its height;
- every visible grid card has the same width and height at desktop, narrow, and 390-pixel viewports;
- source and health select content has the required right inset;
- source option counts match the live fixture catalog and remain unchanged after filters change;
- chip layout fills rows and wraps without horizontal overflow;
- screenshots remain nonblank and source file and symlink snapshots remain unchanged.

## Out Of Scope

- replacing native selects with custom menus;
- changing tag classification, Store migration, or server inventory behavior;
- changing list-row density;
- reordering tags automatically by count;
- adding new tags or changing the 29-tag catalog.
