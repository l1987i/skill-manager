# Usage Ranking Table Refinements Design

## Goal

Improve the existing `使用排名` table without changing usage collection, counts, sorting, filtering, detail selection, or any other Skill Manager business behavior.

## Scope

Only `UsageRankingTable` markup, ranking-table CSS, and focused client/browser assertions change. The usage API, analyzer, inventory model, preferences, and existing management workflows remain unchanged.

## Column Layout

Keep the table's fixed-layout behavior, but remove the percentage width from the first column. Give `来源`, `近 90 天使用次数`, and `调用量` stable bounded widths; the `Skill` column consumes all remaining table width and therefore expands as the page grows.

The Skill title may wrap and uses `overflow-wrap: anywhere` only for unusually long unbroken names, maximizing the chance that the full visible title is readable. The supporting description remains a compact single line with ellipsis and a native title tooltip. At the existing narrow breakpoint, `来源` remains hidden and the count and bar columns retain stable widths, leaving the rest to the Skill column without horizontal page scrolling.

## Sticky Header

Make the table header cells sticky during page scrolling. On desktop and tablet, the header sits below the existing sticky 52px application header and 48px toolbar. At the mobile breakpoint, where the toolbar is no longer sticky, the table header sits below the 68px compact application header.

The sticky header uses the existing white container surface, bottom border, and a z-index below the application header and toolbar. The table shell must not become a scroll container that prevents viewport-relative sticky positioning.

## Row States

Keep the selected row on the existing `--color-primary-soft` teal surface. Add a separate hover surface produced by mixing that selected color with the white container surface, so hover is visibly lighter than selection. A selected row remains selected when hovered; selection takes priority over hover.

Focus behavior and `aria-pressed` remain unchanged, so color is not the only selected-state signal.

## Supporting Text

Replace the canonical/internal Skill name under the title with `skill.description`, the installed Skill's one-line introduction. Search, filtering, identity, and row selection continue to use the existing Skill record and IDs.

## Verification

- Component coverage verifies the description is shown and the canonical name is not used as the ranking subtitle.
- CSS contract coverage verifies the flexible first column, stable remaining columns, sticky header offsets, and distinct hover/selected state rules.
- Browser coverage verifies a long Skill title has more usable width, the header remains pinned while scrolling, row colors differ, and desktop plus 390px layouts have no horizontal overflow with count and bar still visible.
- Run the full project check before reinstalling the local service.

## Out Of Scope

- Usage statistics, 90-day calculation, ranking order, or bar values.
- New columns, sorting controls, deletion, uninstall, or cleanup actions.
- Changes to the normal grid/list views or detail panel.
