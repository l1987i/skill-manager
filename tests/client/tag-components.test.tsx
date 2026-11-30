import { readFileSync } from 'node:fs';

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { Sidebar } from '../../src/client/components/Sidebar.js';
import { SkillGrid } from '../../src/client/components/SkillGrid.js';
import { SkillList } from '../../src/client/components/SkillList.js';
import { TagBadges } from '../../src/client/components/TagBadges.js';
import { Toolbar } from '../../src/client/components/Toolbar.js';
import type { InventoryCounts } from '../../src/client/inventory.js';
import type { SkillRecord, Tag } from '../../src/shared/types.js';

const clientStyles = readFileSync('src/client/styles.css', 'utf8');
const openDesignDetail = readFileSync(
  'opendesign/mockups/skill-manager-openai-normalization/detail.html',
  'utf8',
);
const openDesignStyles = readFileSync(
  'opendesign/mockups/skill-manager-openai-normalization/shared.css',
  'utf8',
);

const cssHexToken = (name: string): string => {
  const value = clientStyles.match(
    new RegExp(`${name}:\\s*(#[0-9a-f]{6});`, 'iu'),
  )?.[1];
  if (!value) {
    throw new Error(`Missing CSS token: ${name}`);
  }
  return value;
};

const contrastRatio = (foreground: string, background: string): number => {
  const luminance = (hex: string): number => {
    const channels = [1, 3, 5].map((offset) =>
      Number.parseInt(hex.slice(offset, offset + 2), 16) / 255,
    );
    const linear = channels.map((channel) =>
      channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4,
    ) as [number, number, number];
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const foregroundLuminance = luminance(foreground);
  const backgroundLuminance = luminance(background);
  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);
  return (lighter + 0.05) / (darker + 0.05);
};

describe('workspace chrome CSS contracts', () => {
  it('uses the approved OpenAI-inspired visual tokens without legacy blue', () => {
    for (const token of [
      '--skill-card-height: 216px;',
      '--color-primary: #10a37f;',
      '--color-primary-hover: #2eb08c;',
      '--color-primary-active: #067d64;',
      '--color-primary-soft: #cce3da;',
      '--color-primary-text: #003029;',
      '--color-ink: #0d0d0d;',
      '--color-text: #2a2a2a;',
      '--color-text-secondary: #626262;',
      '--color-text-tertiary: #929292;',
      '--color-container: #ffffff;',
      '--color-layout: #f5f5f5;',
      '--color-fill: #f0f0f0;',
      '--color-fill-subtle: #fafafa;',
      '--color-border: #dbdbdb;',
      '--color-border-subtle: #f0f0f0;',
      '--color-error: #d9363d;',
      '--color-error-soft: #fff2f0;',
      '--color-warning: #d48806;',
      '--control-height: 28px;',
      '--control-height-lg: 32px;',
      '--radius-small: 5px;',
      '--radius-standard: 8px;',
      '--motion-fast: 100ms;',
      '--motion-mid: 200ms;',
      '--ease-standard: cubic-bezier(0.645, 0.045, 0.355, 1);',
      'font-family: Inter, system-ui, -apple-system, "Segoe UI", "Helvetica Neue", Arial, sans-serif;',
    ]) {
      expect(clientStyles).toContain(token);
    }
    expect(clientStyles).not.toContain('#1769d2');
    expect(clientStyles).not.toContain('--radius-compact');
    expect(clientStyles).not.toContain('--motion-standard');
  });

  it('uses the normalized header and sidebar dimensions', () => {
    expect(clientStyles).toMatch(
      /\.app-header\s*\{[^}]*min-height:\s*52px;/u,
    );
    expect(clientStyles).toMatch(
      /\.app-shell\s*\{[^}]*min-height:\s*calc\(100vh - 52px\);/u,
    );
    expect(clientStyles).toMatch(
      /\.sidebar-section button\s*\{[^}]*min-height:\s*var\(--control-height-lg\);/u,
    );
  });

  it('keeps selected tag counts in the secondary text color', () => {
    expect(clientStyles).toMatch(
      /\.sidebar-section\.tag-nav \.tag-filter-chip\[aria-pressed="true"\] > span:last-child\s*\{[^}]*color:\s*var\(--color-text-secondary\);/u,
    );
  });

  it('uses the normalized sticky toolbar and dominant search control', () => {
    expect(clientStyles).toMatch(
      /\.toolbar\s*\{[^}]*top:\s*52px;[^}]*min-height:\s*48px;/u,
    );
    expect(clientStyles).toMatch(
      /\.search-control\s*\{[^}]*height:\s*var\(--control-height-lg\);/u,
    );
  });

  it('keeps focus rings and warning icons above 3:1 contrast', () => {
    expect(clientStyles).toMatch(
      /button:focus-visible,[\s\S]*?textarea:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--color-primary-active\);/u,
    );
    expect(clientStyles).toMatch(
      /\.warning-icon\s*\{[^}]*color:\s*var\(--color-warning-text\);/u,
    );
    expect(
      contrastRatio(
        cssHexToken('--color-primary-active'),
        cssHexToken('--color-layout'),
      ),
    ).toBeGreaterThanOrEqual(3);
    expect(
      contrastRatio(cssHexToken('--color-warning-text'), '#ffffff'),
    ).toBeGreaterThanOrEqual(3);
  });

  it('keeps OpenDesign sample paths portable', () => {
    expect(openDesignDetail).not.toContain('/Users/chandashi/');
    expect(openDesignDetail).toContain('~/.cc-switch/skills/PM-Make/SKILL.md');
  });

  it('uses the accessible focus token in the OpenDesign reference', () => {
    expect(openDesignStyles).toMatch(
      /\.is-focus-preview\s*\{[^}]*outline:\s*2px solid var\(--od-color-primary-active\);/u,
    );
  });

  it('uses error and warning semantics without tinted alert surfaces', () => {
    expect(clientStyles).toMatch(
      /\[role="alert"\]\s*\{[^}]*border-left:\s*3px solid var\(--color-error\);[^}]*background:\s*var\(--color-container\);/u,
    );
    expect(clientStyles).toMatch(
      /\.health-badge\.warning\s*\{[^}]*border-color:\s*var\(--color-warning\);/u,
    );
    expect(clientStyles).toMatch(
      /\.scan-notice-details\s*\{[^}]*border-left:\s*3px solid var\(--color-warning\);[^}]*background:\s*var\(--color-container\);/u,
    );
  });
});

const makeTag = (id: string, name: string): Tag => ({
  id,
  name,
  ruleKey: null,
  createdAt: '2026-08-07T00:00:00.000Z',
  updatedAt: '2026-08-07T00:00:00.000Z',
});

const tags = [
  makeTag('product', '产品'),
  makeTag('__proto__', '原型安全'),
];

const displayTags = [
  makeTag('one', '标签一'),
  makeTag('two', '标签二'),
  makeTag('three', '标签三'),
  makeTag('four', '标签四'),
];

const tagCounts = Object.create(null) as Record<string, number>;
tagCounts.product = 5;
tagCounts.__proto__ = 1;

const makeSkill = (overrides: Partial<SkillRecord> = {}): SkillRecord => ({
  id: 'skill-one',
  canonicalName: 'skill-one',
  title: 'Skill One',
  description: 'A useful skill.',
  prompt: { text: 'Use this skill.', generated: false },
  sources: [
    {
      kind: 'codex',
      root: '/codex',
      path: '/codex/skill-one/SKILL.md',
      healthy: true,
      warnings: [],
    },
  ],
  favorite: false,
  tagIds: [],
  note: '',
  warnings: [],
  ...overrides,
});

const counts: InventoryCounts = {
  all: 8,
  favorites: 3,
  untagged: 2,
  tags: tagCounts,
  sources: { codex: 2, agents: 1, 'cc-switch': 1, plugin: 2, workbuddy: 0, claude: 0, custom: 2 },
  healthy: 6,
  warning: 2,
};

const sidebarProps = {
  tags,
  counts,
  scope: 'favorites' as const,
  onScopeChange: vi.fn(),
  selectedTagIds: ['product'] as readonly string[],
  onTagPrimary: vi.fn(),
  onTagToggle: vi.fn(),
  tagDisplay: 'list' as const,
  onTagDisplayChange: vi.fn(),
  health: ['warning'] as const,
  onHealthToggle: vi.fn(),
};

describe('Sidebar', () => {
  it('orders scope, tag, and health controls without a source group', () => {
    render(<Sidebar {...sidebarProps} />);

    const nav = screen.getByRole('navigation', { name: '技能库' });
    const labels = within(nav)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'));

    expect(labels).toEqual([
      '全部技能，8 项',
      '收藏，3 项',
      '使用排名，8 项',
      '无标签，2 项',
      '列表样式',
      '标签样式',
      '产品，5 项',
      '原型安全，1 项',
      '正常，6 项',
      '有警告，2 项',
    ]);
    expect(screen.getByRole('heading', { name: '标签' })).toBeInTheDocument();
    expect(document.querySelector('.tag-section-header')).toBeInTheDocument();
    expect(document.querySelector('.tag-scroll-region')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: '来源筛选' })).not.toBeInTheDocument();
  });

  it('reports display changes with accurate pressed states and titles', () => {
    const onTagDisplayChange = vi.fn();
    const { container } = render(
      <Sidebar
        {...sidebarProps}
        onTagDisplayChange={onTagDisplayChange}
      />,
    );

    const displayControls = screen.getByRole('group', { name: '显示方式' });
    const listButton = within(displayControls).getByRole('button', {
      name: '列表样式',
    });
    const chipButton = within(displayControls).getByRole('button', {
      name: '标签样式',
    });
    expect(listButton).toHaveAttribute('title', '列表样式');
    expect(listButton).toHaveAttribute('aria-pressed', 'true');
    expect(chipButton).toHaveAttribute('title', '标签样式');
    expect(chipButton).toHaveAttribute('aria-pressed', 'false');

    const nav = container.querySelector('nav')!;
    nav.scrollLeft = 21;
    fireEvent.click(chipButton);

    expect(nav.scrollLeft).toBe(0);
    expect(onTagDisplayChange).toHaveBeenCalledWith('chips');
  });

  it('exposes scope selection and reports scope changes', () => {
    const onScopeChange = vi.fn();
    render(<Sidebar {...sidebarProps} onScopeChange={onScopeChange} />);

    expect(screen.getByRole('button', { name: '收藏，3 项' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    fireEvent.click(screen.getByRole('button', { name: '无标签，2 项' }));

    expect(onScopeChange).toHaveBeenCalledWith('untagged');
  });

  it('reports primary tag selection and exposes selected state', () => {
    const onTagPrimary = vi.fn();
    render(<Sidebar {...sidebarProps} onTagPrimary={onTagPrimary} />);

    const selectedTag = screen.getByRole('button', { name: '产品，5 项' });
    expect(selectedTag).toHaveAttribute('aria-pressed', 'true');
    expect(selectedTag).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('button', { name: '原型安全，1 项' }));

    expect(onTagPrimary).toHaveBeenCalledWith('__proto__');
  });

  it('uses independent checkbox targets with dynamic labels', () => {
    const onTagPrimary = vi.fn();
    const onTagToggle = vi.fn();
    render(
      <Sidebar
        {...sidebarProps}
        onTagPrimary={onTagPrimary}
        onTagToggle={onTagToggle}
      />,
    );

    const remove = screen.getByRole('checkbox', {
      name: '移出组合筛选 产品',
    });
    const add = screen.getByRole('checkbox', {
      name: '加入组合筛选 原型安全',
    });
    expect(remove).toBeChecked();
    expect(add).not.toBeChecked();

    const removeTarget = remove.closest('label');
    const addTarget = add.closest('label');
    expect(removeTarget).toHaveClass('tag-toggle-target');
    expect(addTarget).toHaveClass('tag-toggle-target');
    expect(removeTarget).toContainElement(remove);
    expect(addTarget).toContainElement(add);

    fireEvent.click(removeTarget!);
    fireEvent.click(addTarget!);

    expect(onTagToggle).toHaveBeenNthCalledWith(1, 'product');
    expect(onTagToggle).toHaveBeenNthCalledWith(2, '__proto__');
    expect(onTagPrimary).not.toHaveBeenCalled();
  });

  it('keeps every selected tag visibly pressed during combination filtering', () => {
    render(
      <Sidebar
        {...sidebarProps}
        selectedTagIds={['product', '__proto__']}
      />,
    );

    for (const name of ['产品，5 项', '原型安全，1 项']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    }
  });

  it('renders chip buttons without combination checkboxes', () => {
    const onTagPrimary = vi.fn();
    const onTagToggle = vi.fn();
    const { container } = render(
      <Sidebar
        {...sidebarProps}
        tagDisplay="chips"
        onTagPrimary={onTagPrimary}
        onTagToggle={onTagToggle}
      />,
    );

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    const scrollRegion = container.querySelector('.tag-scroll-region');
    const chipList = scrollRegion?.querySelector('.tag-chip-list');
    expect(chipList).toBeInTheDocument();
    expect(chipList?.querySelectorAll('.tag-filter-chip')).toHaveLength(2);
    expect(scrollRegion?.querySelectorAll('.tag-filter-chip')).toHaveLength(2);
    const selectedChip = screen.getByRole('button', { name: '产品，5 项' });
    const otherChip = screen.getByRole('button', { name: '原型安全，1 项' });
    expect(selectedChip).toHaveAttribute('aria-pressed', 'true');
    expect(selectedChip).not.toHaveAttribute('aria-current');
    expect(otherChip).toHaveAttribute('aria-pressed', 'false');
    expect(otherChip).not.toHaveAttribute('aria-current');

    fireEvent.click(otherChip);

    expect(onTagPrimary).toHaveBeenCalledWith('__proto__');
    expect(onTagToggle).not.toHaveBeenCalled();
  });

  it('exposes the tag display mode as an explicit layout class', () => {
    const { container, rerender } = render(<Sidebar {...sidebarProps} />);

    expect(container.querySelector('.sidebar')).toHaveClass('tag-display-list');
    expect(container.querySelector('.tag-nav')).toHaveClass('is-list');

    rerender(<Sidebar {...sidebarProps} tagDisplay="chips" />);

    expect(container.querySelector('.sidebar')).toHaveClass('tag-display-chips');
    expect(container.querySelector('.tag-nav')).toHaveClass('is-chips');
  });
});

describe('responsive tag layout contracts', () => {
  it('keeps the ranking Skill column fluid with sticky and distinct row states', () => {
    expect(clientStyles).not.toMatch(
      /\.usage-table th:nth-child\(1\)\s*\{[^}]*width:/u,
    );
    expect(clientStyles).toMatch(
      /\.usage-table th:nth-child\(2\)\s*\{[^}]*width:\s*120px;/u,
    );
    expect(clientStyles).toMatch(
      /\.usage-table th:nth-child\(3\)\s*\{[^}]*width:\s*152px;/u,
    );
    expect(clientStyles).toMatch(
      /\.usage-table th:nth-child\(4\)\s*\{[^}]*width:\s*300px;/u,
    );
    expect(clientStyles).toMatch(
      /\.usage-table thead th\s*\{[^}]*position:\s*sticky;[^}]*top:\s*100px;[^}]*z-index:\s*10;/u,
    );
    expect(clientStyles).toMatch(
      /\.usage-table tbody tr:not\(\.is-selected\):hover\s*\{[^}]*background:\s*var\(--usage-row-hover\);/u,
    );
    expect(clientStyles).toMatch(
      /\.usage-table tbody tr\.is-selected,\s*\.usage-table tbody tr\.is-selected:hover\s*\{[^}]*background:\s*var\(--color-primary-soft\);/u,
    );
    expect(clientStyles).toMatch(
      /@media \(max-width: 640px\)\s*\{[\s\S]*?\.usage-table thead th\s*\{[^}]*top:\s*68px;/u,
    );
    expect(clientStyles).toMatch(
      /@media \(max-width: 899px\)\s*\{[\s\S]*?\.usage-table th:nth-child\(2\)\s*\{[^}]*width:\s*96px;[\s\S]*?\.usage-table th:nth-child\(4\)\s*\{[^}]*width:\s*180px;/u,
    );
  });

  it('gives only the desktop tag region ownership of vertical scrolling', () => {
    expect(clientStyles).toMatch(
      /@media \(min-width: 900px\)\s*\{[\s\S]*?\.sidebar\s*\{[^}]*height:\s*calc\(100vh - 52px\);[^}]*overflow:\s*hidden;/u,
    );
    expect(clientStyles).toMatch(
      /@media \(min-width: 900px\)\s*\{[\s\S]*?\.sidebar nav\s*\{[^}]*display:\s*grid;[^}]*grid-template-rows:\s*auto minmax\(0, 1fr\) auto;[^}]*min-height:\s*0;/u,
    );
    expect(clientStyles).toMatch(
      /@media \(min-width: 900px\)\s*\{[\s\S]*?\.tag-nav\s*\{[^}]*grid-template-rows:\s*auto minmax\(0, 1fr\);[^}]*min-height:\s*0;[^}]*overflow:\s*hidden;/u,
    );
    expect(clientStyles).toMatch(
      /@media \(min-width: 900px\)\s*\{[\s\S]*?\.tag-scroll-region\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior-y:\s*contain;/u,
    );
  });

  it('keeps the tag header and display controls compact above the scroll region', () => {
    expect(clientStyles).toMatch(
      /\.tag-section-header\s*\{[^}]*display:\s*flex;[^}]*flex:\s*0 0 auto;/u,
    );
    expect(clientStyles).toMatch(
      /\.tag-display-controls\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(2, 26px\);[^}]*width:\s*52px;/u,
    );
    expect(clientStyles).toMatch(
      /\.sidebar-section \.tag-display-controls button\s*\{[^}]*width:\s*27px;[^}]*min-width:\s*27px;[^}]*height:\s*26px;[^}]*min-height:\s*26px;/u,
    );
  });

  it('wraps compact tag chips without inheriting full-width sidebar buttons', () => {
    expect(clientStyles).toMatch(
      /\.tag-chip-list\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*wrap;/u,
    );
    expect(clientStyles).toMatch(
      /\.sidebar-section \.tag-filter-chip\s*\{[^}]*width:\s*auto;[^}]*max-width:\s*100%;[^}]*min-width:\s*0;/u,
    );
  });

  it('renders tag chips with filled default and selected states', () => {
    expect(clientStyles).toMatch(
      /\.sidebar-section\.tag-nav \.tag-filter-chip\s*\{[^}]*border:\s*1px solid var\(--color-border-subtle\);[^}]*background:\s*var\(--color-fill\);/u,
    );
    expect(clientStyles).toMatch(
      /\.sidebar-section\.tag-nav \.tag-filter-chip\[aria-pressed="true"\]\s*\{[^}]*border-color:\s*var\(--color-primary\);[^}]*background:\s*var\(--color-primary-soft\);/u,
    );
  });

  it('removes nested vertical scrolling and bounds chip mode below 900px', () => {
    expect(clientStyles).toMatch(
      /@media \(max-width: 899px\)\s*\{[\s\S]*?\.sidebar\s*\{[^}]*height:\s*auto;[^}]*overflow:\s*hidden;/u,
    );
    expect(clientStyles).toMatch(
      /@media \(max-width: 899px\)\s*\{[\s\S]*?\.sidebar nav\s*\{[^}]*display:\s*flex;[^}]*height:\s*auto;/u,
    );
    expect(clientStyles).toMatch(
      /@media \(max-width: 899px\)\s*\{[\s\S]*?\.tag-nav\s*\{[^}]*min-height:\s*auto;[^}]*overflow:\s*visible;/u,
    );
    expect(clientStyles).toMatch(
      /@media \(max-width: 899px\)\s*\{[\s\S]*?\.tag-scroll-region\s*\{[^}]*min-height:\s*auto;[^}]*overflow-y:\s*visible;[^}]*overscroll-behavior-y:\s*auto;/u,
    );
    expect(clientStyles).toMatch(
      /@media \(max-width: 899px\)\s*\{[\s\S]*?\.tag-nav\.is-chips\s*\{[^}]*width:\s*calc\(100vw - 24px\);[^}]*max-width:\s*calc\(100vw - 24px\);/u,
    );
    expect(clientStyles).not.toMatch(/:has\(\.tag-chip-list\)/u);
    expect(clientStyles).toMatch(
      /@media \(max-width: 899px\)\s*\{[\s\S]*?\.tag-chip-list\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;[^}]*overflow-x:\s*hidden;[^}]*flex-wrap:\s*wrap;/u,
    );
  });

  it('uses one fixed card height for every responsive grid', () => {
    expect(clientStyles).toMatch(/--skill-card-height:\s*216px;/u);
    expect(clientStyles).toMatch(
      /\.skill-grid\s*\{[^}]*grid-auto-rows:\s*var\(--skill-card-height\);/u,
    );
    expect(clientStyles).toMatch(
      /\.skill-grid > li\s*\{[^}]*height:\s*100%;/u,
    );
    expect(clientStyles).toMatch(
      /\.skill-card\s*\{[^}]*height:\s*100%;[^}]*overflow:\s*hidden;/u,
    );
    expect(clientStyles).toMatch(
      /\.skill-card\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;/u,
    );
    expect(clientStyles).toMatch(
      /\.skill-card > \.skill-state-icons\s*\{[^}]*position:\s*absolute;[^}]*top:\s*14px;[^}]*right:\s*14px;/u,
    );
    expect(clientStyles).toMatch(
      /\.skill-card \.skill-tags\s*\{[^}]*margin-top:\s*auto;/u,
    );
  });

  it('shows larger two-line descriptions only in grid cards', () => {
    expect(clientStyles).toMatch(
      /\.skill-card \.skill-description\s*\{[^}]*display:\s*-webkit-box;[^}]*font-size:\s*14px;[^}]*white-space:\s*normal;[^}]*-webkit-box-orient:\s*vertical;[^}]*-webkit-line-clamp:\s*2;/u,
    );
    expect(clientStyles).not.toMatch(
      /\.skill-row \.skill-description\s*\{[^}]*-webkit-line-clamp:\s*2;/u,
    );
  });

  it('reserves enough native select space for its arrow and counts', () => {
    expect(clientStyles).toMatch(
      /\.toolbar select\s*\{[^}]*max-width:\s*160px;[^}]*padding:\s*0 38px 0 10px;/u,
    );
    expect(clientStyles).toMatch(
      /\.toolbar-select\s*\{[^}]*min-width:\s*112px;[^}]*max-width:\s*160px;/u,
    );
    expect(clientStyles).toMatch(
      /@media \(max-width: 640px\)\s*\{[\s\S]*?\.toolbar select\s*\{[^}]*max-width:\s*none;/u,
    );
    expect(clientStyles).toMatch(
      /@media \(max-width: 640px\)\s*\{[\s\S]*?\.toolbar-select\s*\{[^}]*flex:\s*1 1 112px;[^}]*max-width:\s*none;/u,
    );
  });

  it('uses explicit zero-minimum grid areas when detail is open at medium widths', () => {
    expect(clientStyles).toMatch(
      /@media \(min-width: 950px\) and \(max-width: 1361px\)\s*\{[\s\S]*?\.app-shell\.has-detail \.skill-row\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/u,
    );
    expect(clientStyles).toMatch(
      /\.app-shell\.has-detail \.skill-row\s*\{[\s\S]*?grid-template-areas:\s*"source state"\s*"title title"\s*"description description"\s*"tags tags"\s*"prompt prompt";/u,
    );

    for (const [selector, area] of [
      ['.source-badges', 'source'],
      ['h2', 'title'],
      ['.skill-description', 'description'],
      ['.skill-tags', 'tags'],
      ['.prompt-preview', 'prompt'],
      ['.skill-state-icons', 'state'],
    ] as const) {
      expect(clientStyles).toMatch(
        new RegExp(
          `\\.app-shell\\.has-detail \\.skill-row ${selector.replace('.', '\\.')}`
            + `\\s*\\{[^}]*grid-area:\\s*${area};`,
          'u',
        ),
      );
    }
  });

  it('gives sidebar tag checkbox labels a 24px minimum target', () => {
    expect(clientStyles).toMatch(
      /\.tag-toggle-target\s*\{[^}]*min-width:\s*24px;[^}]*min-height:\s*24px;/u,
    );
  });
});

const toolbarProps = {
  query: '',
  onQueryChange: vi.fn(),
  view: 'grid' as const,
  onViewChange: vi.fn(),
  source: null,
  onSourceChange: vi.fn(),
  counts,
  health: [] as const,
  onHealthChange: vi.fn(),
  scanning: false,
  rescanBlockedReason: '',
  onRescan: vi.fn(),
};

describe('Toolbar', () => {
  it('positions both dropdown icons away from the right edge', () => {
    const { container } = render(<Toolbar {...toolbarProps} />);

    expect(container.querySelectorAll('.toolbar-select-icon')).toHaveLength(2);
    expect(clientStyles).toMatch(
      /\.toolbar-select-icon\s*\{[^}]*right:\s*14px;/u,
    );
  });

  it('uses a single source selector without a multiple option', () => {
    const { rerender } = render(<Toolbar {...toolbarProps} />);
    const sourceSelect = screen.getByRole('combobox', {
      name: '工具栏来源筛选',
    });

    expect(sourceSelect).not.toHaveAttribute('multiple');
    expect(sourceSelect).toHaveValue('all');
    expect(
      within(sourceSelect)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      '全部来源（8）',
      'Codex（2）',
      'Agents（1）',
      'CC Switch（1）',
      '插件（2）',
      '自定义（2）',
    ]);
    expect(
      within(sourceSelect).queryByRole('option', { name: '多个来源' }),
    ).not.toBeInTheDocument();

    rerender(<Toolbar {...toolbarProps} source="codex" />);
    expect(sourceSelect).toHaveValue('codex');
  });

  it('reports a source kind or null for all sources', () => {
    const onSourceChange = vi.fn();
    render(
      <Toolbar {...toolbarProps} source="codex" onSourceChange={onSourceChange} />,
    );
    const sourceSelect = screen.getByRole('combobox', {
      name: '工具栏来源筛选',
    });

    fireEvent.change(sourceSelect, { target: { value: 'agents' } });
    fireEvent.change(sourceSelect, { target: { value: 'all' } });

    expect(onSourceChange).toHaveBeenNthCalledWith(1, 'agents');
    expect(onSourceChange).toHaveBeenNthCalledWith(2, null);
  });
});

describe('TagBadges', () => {
  it('keeps an accessible empty container when a skill has no tags', () => {
    const { container } = render(
      <TagBadges skillTagIds={[]} tags={displayTags} />,
    );

    expect(screen.getByRole('list', { name: '技能标签' })).toBeInTheDocument();
    expect(container.querySelector('.skill-tags')).toBeInTheDocument();
    expect(container.querySelectorAll('.tag-badge')).toHaveLength(0);
  });

  it('renders one resolved tag', () => {
    const { container } = render(
      <TagBadges skillTagIds={['two']} tags={displayTags} />,
    );

    expect(container.querySelectorAll('.tag-badge')).toHaveLength(1);
    expect(screen.getByText('标签二')).toBeInTheDocument();
  });

  it('renders up to three resolved tags', () => {
    const { container } = render(
      <TagBadges
        skillTagIds={['one', 'two', 'three']}
        tags={displayTags}
      />,
    );

    expect(container.querySelectorAll('.tag-badge')).toHaveLength(3);
    expect(screen.queryByText(/^\+/u)).not.toBeInTheDocument();
  });

  it('uses inventory order, ignores unknown IDs, and summarizes overflow', () => {
    const { container } = render(
      <TagBadges
        skillTagIds={['four', 'unknown', 'two', 'one', 'three']}
        tags={displayTags}
      />,
    );
    const tagContainer = screen.getByRole('list', { name: '技能标签' });

    expect(within(tagContainer).getAllByRole('listitem')).toHaveLength(4);
    expect(
      [...container.querySelectorAll('.tag-badge')].map(
        (badge) => badge.textContent,
      ),
    ).toEqual(['标签一', '标签二', '标签三']);
    expect(
      screen.getByText('+1', { selector: '.tag-overflow' }),
    ).toHaveAccessibleName('还有 1 个标签');
    expect(screen.queryByText('unknown')).not.toBeInTheDocument();
  });
});

describe('Skill list tags', () => {
  it('keeps source and tag regions distinct for zero and four tags', () => {
    const skills = [
      makeSkill({ id: 'untagged', title: 'Untagged skill' }),
      makeSkill({
        id: 'tagged',
        title: 'Tagged skill',
        tagIds: ['four', 'three', 'two', 'one'],
      }),
    ];
    const { container } = render(
      <SkillList
        skills={skills}
        tags={displayTags}
        selectedSkillId={null}
        onSelect={vi.fn()}
      />,
    );
    const items = [...container.querySelectorAll('.skill-row')];

    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.querySelector('.source-badges')).toBeInTheDocument();
      expect(item.querySelector('.skill-tags')).toBeInTheDocument();
      expect(item.querySelector('.source-badges')).toHaveTextContent('Codex');
    }
    expect(items[0]?.querySelectorAll('.tag-badge')).toHaveLength(0);
    expect(items[1]?.querySelectorAll('.tag-badge')).toHaveLength(3);
    expect(items[1]?.querySelector('.tag-overflow')).toHaveTextContent('+1');
    expect(items[1]?.querySelector('.source-badges')).not.toHaveTextContent(
      '标签一',
    );
    expect(items[1]?.querySelector('.skill-tags')).not.toHaveTextContent(
      'Codex',
    );
  });
});

describe('Skill grid card layout', () => {
  it('omits source badges and renders tags after the prompt', () => {
    const description = 'A long description that should remain available in a tooltip.';
    const skill = makeSkill({ description, tagIds: ['one', 'two'] });
    const { container } = render(
      <SkillGrid
        skills={[skill]}
        tags={displayTags}
        selectedSkillId={null}
        onSelect={vi.fn()}
      />,
    );
    const card = container.querySelector('.skill-card');
    const tagRegion = card?.querySelector('.skill-tags');

    expect(card?.querySelector('.source-badges')).not.toBeInTheDocument();
    expect(card?.querySelector('.skill-description')).toHaveAttribute('title', description);
    expect(card?.querySelector('.skill-item-button')).toHaveAttribute('title', description);
    expect(tagRegion).toBeInTheDocument();
    expect(tagRegion?.previousElementSibling).toHaveClass('prompt-preview');
    expect(tagRegion?.nextElementSibling).toHaveClass('skill-item-button');
  });
});
