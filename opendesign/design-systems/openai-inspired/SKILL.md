---
name: openai-inspired-product-system
description: Apply the compact OpenAI-inspired product design system to the Skill Manager desktop workspace without changing its interactions.
---

# OpenAI-Inspired Product System

Use this system for the compact desktop Skill Manager workspace. Preserve the product's information architecture, behavior, keyboard flow, and interaction states; this system changes visual presentation only.

## Foundations

- Build on an 8px baseline. Use the 4px token only for fine internal alignment and the 12px token only where the compact rhythm needs an intermediate step.
- Use 5px radii for compact rows, chips, and icon controls, and 8px radii for text inputs, native selects, cards, dialogs, and elevated surfaces. Do not introduce larger decorative radii.
- Keep controls at stable 28px or 32px heights. Reserve fixed tracks, widths, and minimum sizes so labels, loading states, hover states, and icons do not shift surrounding geometry.
- Keep surfaces near-monochrome: white primary surfaces, light gray workspace areas, restrained fills, and subtle borders.
- Use teal only for primary actions, selected states, and visible keyboard focus. Do not use teal as ambient decoration.
- Do not use gradients. Do not nest cards. Prefer unframed regions and dividers over stacks of containers.

## Typography

Use local `Inter` when available, followed by the system fallback stack in `tokens/colors_and_type.css`; do not add a remote font dependency. Use 12px for supporting labels, 14px for normal product text, and 18px for the strongest workspace heading. Strong text uses weight 600. Default line-height is 1.5714.

## Motion

Use 100ms for immediate hover or press feedback and 200ms for standard state transitions, with `cubic-bezier(0.645, 0.045, 0.355, 1)`. Animate opacity, color, or transform only when the motion clarifies state. Never let animation change layout geometry. Disable nonessential motion under `prefers-reduced-motion: reduce`.

## Accessibility

Keep semantic HTML, accessible names, focus order, and keyboard behavior intact. Provide a clearly visible focus indicator using the primary teal plus sufficient offset against both white and gray surfaces. Do not communicate status by color alone. Preserve readable contrast for text, controls, borders, errors, and warnings, and keep disabled states distinguishable without hiding their labels.

## Guardrails

This system must not alter interactions, product rules, content hierarchy, or responsive behavior. Apply the canonical tokens before adding component-specific values, and keep the existing geometry stable unless a separately approved requirement changes it.
