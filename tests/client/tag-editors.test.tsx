import { existsSync, readFileSync } from 'node:fs';

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DetailPanel } from '../../src/client/components/DetailPanel.js';
import { TagDialog } from '../../src/client/components/TagDialog.js';
import type { SkillRecord, Tag } from '../../src/shared/types.js';

const clientStyles = readFileSync('src/client/styles.css', 'utf8');

const makeTag = (id: string, name: string): Tag => ({
  id,
  name,
  ruleKey: null,
  createdAt: '2026-08-07T00:00:00.000Z',
  updatedAt: '2026-08-07T00:00:00.000Z',
});

const tags = [
  makeTag('product', '产品 设计'),
  makeTag('ai', 'ＡＩ　工具'),
  makeTag('research', '用户研究'),
];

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
  tagIds: ['research', 'product', 'unknown'],
  note: '原备注',
  warnings: [],
  ...overrides,
});

const detailProps = {
  skill: makeSkill(),
  tags,
  favoritePending: false,
  savePending: false,
  writeBlocked: false,
  modal: false,
  error: '',
  onClose: vi.fn(),
  onFavorite: vi.fn(),
  onSave: vi.fn(async () => true),
  onDirtyChange: vi.fn(),
};

describe('DetailPanel tag editing', () => {
  it('edits multiple tags, filters normalized Chinese names, and saves canonical tag order with the note', async () => {
    const onSave = vi.fn(async () => true);
    render(<DetailPanel {...detailProps} onSave={onSave} />);

    expect(screen.getByRole('checkbox', { name: '产品 设计' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: '用户研究' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'ＡＩ　工具' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索标签' }), {
      target: { value: '  ai   工具  ' },
    });
    expect(screen.getByRole('checkbox', { name: 'ＡＩ　工具' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: '产品 设计' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: 'ＡＩ　工具' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索标签' }), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: '产品 设计' }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: '新备注' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        tagIds: ['ai', 'research'],
        note: '新备注',
      }),
    );
  });

  it('reports no matches and resets dirty tag and note edits', () => {
    const onDirtyChange = vi.fn();
    render(<DetailPanel {...detailProps} onDirtyChange={onDirtyChange} />);

    fireEvent.click(screen.getByRole('checkbox', { name: 'ＡＩ　工具' }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: '草稿' },
    });
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled();

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索标签' }), {
      target: { value: '不存在' },
    });
    expect(
      within(screen.getByRole('group', { name: '选择标签' })).getByRole(
        'status',
      ),
    ).toHaveTextContent('没有匹配的标签');

    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索标签' }), {
      target: { value: '' },
    });
    expect(screen.getByRole('checkbox', { name: 'ＡＩ　工具' })).not.toBeChecked();
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue('原备注');
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();
    expect(onDirtyChange).toHaveBeenCalledWith(true);
  });

  it('resets local edits when the skill or tag inventory changes and drops unknown tag ids on save', async () => {
    const onSave = vi.fn(async () => true);
    const { rerender } = render(
      <DetailPanel {...detailProps} onSave={onSave} />,
    );

    fireEvent.click(screen.getByRole('checkbox', { name: 'ＡＩ　工具' }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: '未保存' },
    });

    const nextSkill = makeSkill({
      id: 'skill-two',
      title: 'Skill Two',
      tagIds: ['ai'],
      note: '第二条备注',
    });
    rerender(<DetailPanel {...detailProps} skill={nextSkill} onSave={onSave} />);
    expect(screen.getByRole('checkbox', { name: 'ＡＩ　工具' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: '用户研究' })).not.toBeChecked();
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue('第二条备注');

    const nextTags = [tags[2]!, tags[1]!, tags[0]!];
    rerender(
      <DetailPanel
        {...detailProps}
        skill={makeSkill({ tagIds: ['unknown', 'ai'], note: '库存更新' })}
        tags={nextTags}
        onSave={onSave}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: '产品 设计' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenLastCalledWith({
        tagIds: ['ai', 'product'],
        note: '库存更新',
      }),
    );
  });

  it('disables all writable tag controls while pending or write blocked', () => {
    const { rerender } = render(
      <DetailPanel {...detailProps} savePending={true} />,
    );

    expect(screen.getByRole('searchbox', { name: '搜索标签' })).toBeDisabled();
    for (const checkbox of screen.getAllByRole('checkbox')) {
      expect(checkbox).toBeDisabled();
    }
    expect(screen.getByRole('textbox', { name: '备注' })).toBeDisabled();

    rerender(
      <DetailPanel {...detailProps} savePending={false} writeBlocked={true} />,
    );
    expect(screen.getByRole('searchbox', { name: '搜索标签' })).toBeDisabled();
    for (const checkbox of screen.getAllByRole('checkbox')) {
      expect(checkbox).toBeDisabled();
    }
  });

  it('preserves favorite, copy, modal focus, and focus trapping behavior', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const onFavorite = vi.fn();
    render(
      <DetailPanel
        {...detailProps}
        modal={true}
        onFavorite={onFavorite}
      />,
    );

    const close = screen.getByRole('button', { name: '关闭详情' });
    expect(screen.getByRole('dialog', { name: 'Skill One 详情' })).toHaveAttribute(
      'aria-modal',
      'true',
    );
    expect(close).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: '收藏 Skill One' }));
    expect(onFavorite).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: '复制提示词' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Use this skill.'));
    expect(screen.getByRole('status')).toHaveTextContent('提示词已复制');

    close.focus();
    fireEvent.keyDown(screen.getByRole('dialog'), {
      key: 'Tab',
      shiftKey: true,
    });
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveFocus();
  });

  it('keeps the tag picker scrollable and long names away from native checkboxes', () => {
    expect(clientStyles).toMatch(
      /\.detail-tag-list\s*\{[^}]*height:\s*\d+px;[^}]*overflow-y:\s*auto;/u,
    );
    expect(clientStyles).toMatch(
      /\.detail-tag-option\s*\{[^}]*grid-template-columns:\s*auto minmax\(0, 1fr\);/u,
    );
  });
});

const dialogProps = {
  tags,
  skillCounts: { product: 3, ai: 1, research: 0 },
  busy: false,
  error: '',
  onClose: vi.fn(),
  onCreate: vi.fn(async () => true),
  onRename: vi.fn(async () => true),
  onReorder: vi.fn(async () => true),
  onDelete: vi.fn(async () => true),
};

describe('TagDialog', () => {
  it('creates and renames trimmed tag names and reorders the complete id list', async () => {
    const onCreate = vi.fn(async () => true);
    const onRename = vi.fn(async () => true);
    const onReorder = vi.fn(async () => true);
    render(
      <TagDialog
        {...dialogProps}
        onCreate={onCreate}
        onRename={onRename}
        onReorder={onReorder}
      />,
    );

    expect(screen.getByRole('dialog', { name: '管理标签' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: '标签顺序' })).toHaveTextContent(
      '3 个技能',
    );

    fireEvent.change(screen.getByRole('textbox', { name: '新标签名称' }), {
      target: { value: '  新标签  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: '新建标签' }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('新标签'));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: '新标签名称' })).toHaveValue(''),
    );

    fireEvent.click(screen.getByRole('button', { name: '编辑 产品 设计' }));
    fireEvent.change(screen.getByRole('textbox', { name: '标签名称 产品 设计' }), {
      target: { value: '  产品策略  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() =>
      expect(onRename).toHaveBeenCalledWith('product', '产品策略'),
    );

    fireEvent.click(screen.getByRole('button', { name: '下移 产品 设计' }));
    expect(onReorder).toHaveBeenCalledWith(['ai', 'product', 'research']);
  });

  it('uses exact delete impact text and keeps confirmation open after failure', async () => {
    const onDelete = vi.fn(async () => false);
    const onClose = vi.fn();
    render(
      <TagDialog {...dialogProps} onDelete={onDelete} onClose={onClose} />,
    );

    fireEvent.click(screen.getByRole('button', { name: '删除 产品 设计' }));
    expect(screen.getByText('删除“产品 设计”后，3 个技能将移除此标签。')).toBeInTheDocument();
    const confirm = screen.getByRole('button', {
      name: '确认删除 产品 设计',
    });
    fireEvent.click(confirm);
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith('product'));
    expect(confirm).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('dialog').parentElement!);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes successful delete confirmation and exposes a dynamic confirm name', async () => {
    const onDelete = vi.fn(async () => true);
    render(<TagDialog {...dialogProps} onDelete={onDelete} />);

    fireEvent.click(screen.getByRole('button', { name: '删除 ＡＩ　工具' }));
    const confirm = screen.getByRole('button', {
      name: '确认删除 ＡＩ　工具',
    });
    fireEvent.click(confirm);

    await waitFor(() => expect(confirm).not.toBeInTheDocument());
  });

  it('blocks close paths while busy and otherwise supports Escape and backdrop close', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <TagDialog {...dialogProps} busy={true} onClose={onClose} />,
    );
    const dialog = screen.getByRole('dialog', { name: '管理标签' });
    const backdrop = dialog.parentElement!;

    expect(
      within(dialog).getByRole('button', { name: '关闭标签管理' }),
    ).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    rerender(<TagDialog {...dialogProps} busy={false} onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('dialog').parentElement!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('focuses the close button and traps focus within the dialog', () => {
    render(<TagDialog {...dialogProps} />);

    const dialog = screen.getByRole('dialog', { name: '管理标签' });
    const close = within(dialog).getByRole('button', { name: '关闭标签管理' });
    const newName = within(dialog).getByRole('textbox', {
      name: '新标签名称',
    });
    expect(close).toHaveFocus();

    close.focus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(newName).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(close).toHaveFocus();
  });

  it('replaces the old CategoryDialog module and category CSS selectors', () => {
    expect(existsSync('src/client/components/CategoryDialog.tsx')).toBe(false);
    expect(clientStyles).toContain('.tag-dialog');
    expect(clientStyles).toContain('.tag-list');
    expect(clientStyles).toContain('.new-tag-form');
    expect(clientStyles).not.toMatch(/category-dialog|category-list|new-category-form/u);
  });
});
