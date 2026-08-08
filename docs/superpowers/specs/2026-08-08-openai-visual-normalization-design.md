# OpenAI-Inspired Visual Normalization Design

Date: 2026-08-08

## Goal

Normalize the complete Skill Manager interface around the imported OpenAI-inspired design system. The result should be a compact, calm desktop workspace that improves information hierarchy and scanning speed for a single long-term, high-frequency user.

This is a visual and information-organization change only. Existing interactions, state transitions, data contracts, filtering semantics, and persistence behavior must remain unchanged.

## Confirmed Direction

- Use one unified high-fidelity direction: a compact, layered workspace.
- Follow the imported design system strictly for color, typography, spacing, radii, control geometry, and motion.
- Optimize first for common Codex desktop window sizes. Narrow layouts must remain usable without introducing a different interaction model.
- Cover the entire interface: application shell, sidebar, toolbar, grid, list, detail panel, tag dialog, empty states, loading states, warnings, and hover/focus/selected states.
- Prioritize information hierarchy and scanning efficiency over decorative expression.
- Produce and review an OpenDesign visual artifact before applying the same system to production code.

## Non-Goals

- No new interactions, controls, shortcuts, filters, or display modes.
- No changes to search, source/status filtering, tag single- or multi-selection, favorites, detail editing, tag CRUD, rescan, save, or close behavior.
- No server, Store, API, Skill discovery, symlink, file-system, or persistence changes.
- No content rewriting, label renaming, tag recategorization, or changes to visible inventory data.
- No mobile-specific navigation or alternate mobile information architecture.
- No ornamental illustration, gradient, oversized heading, decorative card section, or marketing-page treatment.

## Design System Source

The source package is `Design-System-Inspired-by-OpenAI-Design-System.zip`. Its compact token set is the implementation baseline.

### Core Tokens

| Role | Token | Value |
| --- | --- | --- |
| Primary | `colorPrimary` | `#10a37f` |
| Primary hover | `colorPrimaryHover` | `#2eb08c` |
| Primary active | `colorPrimaryActive` | `#067d64` |
| Primary soft surface | `colorPrimaryBg` | `#cce3da` |
| Main text | `colorText` | `#2a2a2a` |
| Strong text | display ink | `#0d0d0d` |
| Secondary text | `colorTextSecondary` | `#626262` |
| Tertiary text | `colorTextTertiary` | `#929292` |
| Page/container | `colorBgContainer` | `#ffffff` |
| Workspace surface | `colorBgLayout` | `#f5f5f5` |
| Secondary fill | `colorFillSecondary` | `#f0f0f0` |
| Border | `colorBorder` | `#dbdbdb` |
| Subtle divider | `colorBorderSecondary` | `#f0f0f0` |
| Base font | `fontSize` | `14px` |
| Small font | `fontSizeSM` | `12px` |
| Strong weight | `fontWeightStrong` | `600` |
| Small radius | `borderRadiusSM` | `5px` |
| Standard radius | `borderRadius` | `8px` |
| Compact control | `controlHeight` | `28px` |
| Standard spacing grid | baseline | `8px` |
| Fast motion | `motionDurationFast` | `100ms` |
| Standard motion | `motionDurationMid` | `200ms` |

The type stack is Inter with system fallbacks. The application must not fetch a remote font; it uses locally available Inter when present and otherwise falls back to the specified system stack.

## Visual Principles

### Hierarchy Before Decoration

Every surface uses contrast, type weight, spacing, and alignment to express hierarchy. Borders appear only where they establish a real region or control boundary. Page sections must not look like nested cards.

### Group By Proximity

Content belonging to the same information group uses 4-8px internal spacing. Separate groups use 12-16px spacing. Major regions use 16-24px padding. This pattern must remain consistent across cards, list rows, the detail panel, and dialogs.

### Stable Geometry

Controls, cards, rows, icon buttons, badges, and fixed panel regions use explicit dimensions or constrained tracks. Hover, focus, selected, loading, and long-content states must not resize surrounding layout.

### Restrained Accent

Teal identifies the primary action, current selection, keyboard focus, or active state. It must not tint large background areas or every icon. Neutral gray carries structure and metadata.

## Application Shell

- Keep the existing header and three-region desktop layout.
- Use white for content containers and `#f5f5f5` for the application workspace/background.
- Use one-pixel subtle dividers between true application regions. Avoid borders around whole page sections that already have background separation.
- Keep the header visually quiet: compact brand/title grouping on the left and existing actions on the right.
- Use a consistent 16px horizontal inset for compact desktop surfaces; allow 20-24px only for large content regions where width permits.
- The existing panel widths and resize behavior remain unchanged unless a CSS-only min/max constraint is required to prevent overflow.

## Sidebar And Tags

- Preserve the existing independent tag scroll behavior and fixed collection/status regions.
- Use `#f5f5f5` or white surface separation rather than a heavy container outline.
- Section labels use 12px, weight 600, secondary text color, and a compact 8px bottom gap.
- Navigation rows and tag rows use a stable 28-32px target with 5-8px radius.
- Default rows are neutral. Hover uses `#f0f0f0`; selected state uses a soft primary surface with dark teal text and a restrained teal indicator.
- Tag chips retain filled backgrounds so each tag remains individually legible. Neutral chips use gray fill; selected chips use the primary soft surface.
- Stable counts remain visually secondary and aligned so different digit lengths do not disturb tag-name scanning.
- Existing list/chip switching and single-/multi-select semantics stay exactly as implemented.

## Toolbar

- Treat the toolbar as one compact operational band, approximately 48px high when the available width allows.
- Search is the dominant control and takes the flexible track.
- Source and status selects, tag controls, and view controls remain secondary and keep their existing ordering and behavior.
- Text inputs and native selects use a 28-32px visual height, 8px radius, white fill, `#dbdbdb` border, and 14px text.
- Native select disclosure icons retain the previously corrected right inset.
- View-mode and other icon controls use stable square hit areas, Lucide icons already present in the project, and visible tooltips/accessibility labels.
- Focus uses a teal outline/ring with sufficient contrast and no layout shift.

## Grid Cards

- Keep all cards equal in height within a layout mode. Content cannot grow the card.
- Use a white card surface, 8px radius, subtle `#e5e5e5`/`#dbdbdb` boundary, and no decorative shadow at rest.
- Hover may strengthen the border and add only a very soft elevation. The card must not translate, scale, or reflow.
- Selected state uses a teal border or inset focus treatment without changing dimensions.
- Use 14-16px internal padding on an 8px spacing grid.

Card information groups, top to bottom:

1. Title/action group: title on the left, existing state/favorite affordances on the right.
2. Description group: 14px text, two-line clamp, comfortable line height, and the existing full-content tooltip behavior when truncated.
3. Prompt group: a quiet tinted/gray surface that clearly separates the usage prompt from descriptive copy without creating a nested decorative card.
4. Tag group: tags remain at the card bottom, use filled chips, and preserve existing overflow/count behavior.

Source badges remain absent from cards. Source information remains available through current filters and detail content. Long titles, descriptions, prompts, tags, and warning states must not alter the shared card height.

## List Rows

- Keep the existing list interaction and column/content order.
- Use a white continuous list surface with subtle row separators rather than individual floating cards.
- Align repeated metadata into stable columns or tracks so users can scan vertically.
- Use compact row padding and the same title, secondary text, prompt, and tag hierarchy as grid cards.
- Hover and selected treatments match the grid vocabulary but do not change row height.

## Detail Panel

- Preserve the current fixed header, independently scrolling body, and fixed action footer.
- Remove any remaining decorative outline around the panel's inner content; the panel boundary itself provides the region separation.
- Header contains the title group and close control on one stable row. It remains visible while body content scrolls.
- Body uses clear information groups. Labels and their values stay close; unrelated groups use 16-24px separation.
- Inputs, textareas, metadata, and prompt content use the same compact control and typography tokens as the main view.
- Tags render as filled removable chips. The existing add button/menu continues to expose only unselected tags and keeps its current interaction.
- Footer keeps favorite on the far left and the existing close/save actions on the right. Footer controls remain fixed and stable.
- The close action continues to close immediately; save behavior remains unchanged.

## Tag Dialog

- Use a white elevated surface with 8px radius, subtle boundary, and restrained shadow needed to distinguish it from the overlay.
- Keep header, scrollable content, and action region visually grouped with consistent 16px padding.
- Preserve all existing create, rename, delete, confirm, cancel/close, menu, and keyboard behavior.
- Rows and controls use the same compact geometry as the sidebar and detail panel.
- Destructive actions use the design system error color only at the action itself; do not tint the entire row by default.

## States And Feedback

- Empty and loading states remain compact and centered within the relevant content region, not in promotional cards.
- Warning and error states retain existing meaning and copy. Color is supplementary; icons/text continue to carry meaning.
- Disabled controls use tertiary text and low-contrast fill while remaining legible.
- Hover uses 100ms transitions; panel/dialog and larger state transitions use at most 200ms.
- Respect `prefers-reduced-motion` by removing nonessential transitions.

## Responsive Behavior

Desktop is the primary target. Verify at representative widths around 1440px, 1280px, 1024px, and a narrow 390px viewport.

- At wide desktop widths, preserve the three-region composition and balanced content density.
- At medium widths, allow the current grid column reduction and toolbar wrapping behavior without changing control semantics.
- At narrow widths, maintain access to every existing control and all content. Do not introduce an alternate navigation model.
- Fixed-format controls, icon buttons, tags, cards, and panel actions must not overlap, clip labels, or cause horizontal page overflow.
- Detail and dialog bodies scroll internally when their content exceeds the viewport; fixed headers and footers remain visible.

## Accessibility

- Preserve semantic elements, accessible names, labels, `aria-pressed`, tooltip text, and native select behavior.
- Visible focus must be present for every interactive control and must meet contrast requirements.
- Primary text, secondary text, controls, borders, and selected states should meet WCAG AA contrast where applicable.
- Color must not be the only indication of selected, warning, error, or disabled state.
- Text truncation must retain access to the complete value through the existing tooltip/title mechanism.

## OpenDesign Artifact

After this specification is approved:

- import the supplied system into `opendesign/design-systems/openai-inspired/`;
- create the visual artifact in `opendesign/mockups/skill-manager-openai-normalization/`;
- represent the main grid, list, detail panel, tag dialog, and relevant selected/hover/empty states;
- add the artifact to the OpenDesign manifest and serve it through the project viewer;
- use realistic current Skill data rather than placeholder marketing copy.

The OpenDesign artifact is for visual approval. It may reproduce interactions for state preview, but it does not authorize production interaction changes.

## Production Implementation Constraints

- Prefer design tokens and CSS changes over JSX restructuring.
- JSX changes are permitted only when required to produce correct visual grouping or stable layout, and must not alter handlers, state, props contracts, or control semantics.
- Reuse existing components and Lucide icons.
- Do not add a second UI framework or runtime dependency for styling.
- Keep all catalog counts, tag behavior, source filtering, favorites, edit/save flows, and persistence unchanged.

## Acceptance Criteria

### Visual Consistency

- All covered surfaces use the imported compact token system consistently.
- Blue accent styling is replaced by the OpenAI-inspired teal only where accent is semantically appropriate.
- Spacing follows the 8px baseline with 4px half-steps only inside compact groups.
- Controls, chips, cards, rows, panels, and dialogs use consistent radii and typography.
- Information belonging to one group is visibly closer than adjacent groups.

### Scan Efficiency

- In cards and rows, title, description, prompt, tags, state, and actions are distinguishable at a glance.
- Repeated content aligns across cards/rows, and long content does not change geometry.
- The compact layout shows at least as many usable Skill cards as the current baseline at equivalent desktop dimensions.

### Behavioral Preservation

- Existing automated behavior tests pass without interaction expectation changes.
- Search, all filters, list/grid switching, tag display switching, tag selection, favorites, detail opening/editing/closing/saving, tag CRUD, and rescan behave exactly as before.
- No server API, inventory scan, symlink, or persistence snapshots change.

### Browser Verification

- Compare the OpenDesign artifact and production implementation at the same desktop viewport.
- Capture and inspect grid, list, detail panel, and tag dialog screenshots at desktop and narrow viewports.
- Verify nonblank rendering, fixed panel header/footer behavior, internal scroll regions, stable card geometry, no incoherent overlap, and no unexpected horizontal overflow.
- Verify keyboard focus and hover/selected/disabled states visually.
