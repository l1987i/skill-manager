import { existsSync, readFileSync } from 'node:fs';

import {
  act,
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
const editorSources = [
  readFileSync('src/client/components/DetailPanel.tsx', 'utf8'),
  readFileSync('src/client/components/TagDialog.tsx', 'utf8'),
  clientStyles,
].join('\n');

const deferred = <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, reject, resolve };
};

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

    expect(screen.getByRole('button', { name: '移除标签 产品 设计' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除标签 用户研究' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '移除标签 ＡＩ　工具' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: '添加标签' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索未选标签' }), {
      target: { value: '  ai   工具  ' },
    });
    expect(screen.getByRole('button', { name: '添加标签 ＡＩ　工具' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '添加标签 产品 设计' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '添加标签 ＡＩ　工具' }));
    expect(screen.getByRole('searchbox', { name: '搜索未选标签' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除标签 ＡＩ　工具' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '添加标签 ＡＩ　工具' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '移除标签 产品 设计' }));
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

  it('reports no matches and requests direct close for a dirty draft', () => {
    const onDirtyChange = vi.fn();
    const onClose = vi.fn();
    render(
      <DetailPanel
        {...detailProps}
        onClose={onClose}
        onDirtyChange={onDirtyChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '添加标签' }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: '草稿' },
    });
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled();

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索未选标签' }), {
      target: { value: '不存在' },
    });
    expect(
      within(screen.getByRole('group', { name: '添加标签菜单' })).getByRole(
        'status',
      ),
    ).toHaveTextContent('没有匹配的标签');

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onDirtyChange).toHaveBeenCalledWith(true);
  });

  it('distinguishes an empty tag inventory from a search with no matches', () => {
    const { rerender } = render(
      <DetailPanel
        {...detailProps}
        skill={makeSkill({ tagIds: ['unknown'] })}
        tags={[]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '添加标签' }));
    const emptyInventory = screen.getByRole('group', { name: '添加标签菜单' });
    expect(within(emptyInventory).getByRole('status')).toHaveTextContent(
      '还没有标签',
    );
    expect(emptyInventory).not.toHaveTextContent('没有匹配的标签');

    rerender(<DetailPanel {...detailProps} />);
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索未选标签' }), {
      target: { value: '不存在' },
    });
    const noMatches = screen.getByRole('group', { name: '添加标签菜单' });
    expect(within(noMatches).getByRole('status')).toHaveTextContent(
      '没有匹配的标签',
    );
    expect(noMatches).not.toHaveTextContent('还没有标签');
  });

  it('resets local edits when the skill or tag inventory changes and drops unknown tag ids on save', async () => {
    const onSave = vi.fn(async () => true);
    const { rerender } = render(
      <DetailPanel {...detailProps} onSave={onSave} />,
    );

    fireEvent.click(screen.getByRole('button', { name: '添加标签' }));
    fireEvent.click(screen.getByRole('button', { name: '添加标签 ＡＩ　工具' }));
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
    expect(screen.getByRole('button', { name: '移除标签 ＡＩ　工具' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '移除标签 用户研究' })).not.toBeInTheDocument();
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
    fireEvent.click(screen.getByRole('button', { name: '添加标签' }));
    fireEvent.click(screen.getByRole('button', { name: '添加标签 产品 设计' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenLastCalledWith({
        tagIds: ['ai', 'product'],
        note: '库存更新',
      }),
    );
  });

  it('clears tag search only when the selected skill changes', () => {
    const skillA = makeSkill();
    const { rerender } = render(
      <DetailPanel {...detailProps} skill={skillA} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '添加标签' }));
    const search = screen.getByRole('searchbox', { name: '搜索未选标签' });
    fireEvent.change(search, { target: { value: '产品' } });
    expect(screen.queryByRole('button', { name: '添加标签 ＡＩ　工具' })).not.toBeInTheDocument();

    rerender(
      <DetailPanel {...detailProps} skill={skillA} tags={[...tags].reverse()} />,
    );
    expect(search).toHaveValue('产品');

    rerender(
      <DetailPanel
        {...detailProps}
        skill={makeSkill({ id: 'skill-two', title: 'Skill Two' })}
      />,
    );
    expect(screen.queryByRole('searchbox', { name: '搜索未选标签' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '添加标签' }));
    expect(screen.getByRole('searchbox', { name: '搜索未选标签' })).toHaveValue('');
  });

  it('disables all writable tag controls while pending or write blocked', () => {
    const { rerender } = render(
      <DetailPanel {...detailProps} />,
    );

    fireEvent.click(screen.getByRole('button', { name: '添加标签' }));
    rerender(<DetailPanel {...detailProps} savePending={true} />);
    expect(screen.getByRole('searchbox', { name: '搜索未选标签' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '添加标签' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '移除标签 产品 设计' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '添加标签 ＡＩ　工具' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: '备注' })).toBeDisabled();

    rerender(
      <DetailPanel {...detailProps} savePending={false} writeBlocked={true} />,
    );
    expect(screen.getByRole('searchbox', { name: '搜索未选标签' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '添加标签' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '移除标签 产品 设计' })).toBeDisabled();
  });

  it('uses native tag buttons and keeps the menu open for consecutive additions', () => {
    render(<DetailPanel {...detailProps} />);

    const add = screen.getByRole('button', { name: '添加标签' });
    expect(add).toHaveAttribute('type', 'button');
    fireEvent.click(add);
    const option = screen.getByRole('button', { name: '添加标签 ＡＩ　工具' });
    expect(option).toHaveAttribute('type', 'button');
    fireEvent.click(option);
    expect(screen.getByRole('group', { name: '添加标签菜单' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除标签 ＡＩ　工具' })).toBeInTheDocument();
  });

  it('keeps source paths and health labels visible in the detail view', () => {
    const skill = makeSkill({
      sources: [
        {
          kind: 'codex',
          root: '/codex',
          path: '/codex/healthy/SKILL.md',
          healthy: true,
          warnings: [],
        },
        {
          kind: 'plugin',
          root: '/plugins',
          path: '/plugins/broken/SKILL.md',
          healthy: false,
          warnings: ['来源不可读'],
        },
      ],
    });
    render(<DetailPanel {...detailProps} skill={skill} />);

    const detail = screen.getByRole('complementary', {
      name: 'Skill One 详情',
    });
    expect(detail).toHaveTextContent('/codex/healthy/SKILL.md');
    expect(detail).toHaveTextContent('/plugins/broken/SKILL.md');
    expect(detail).toHaveTextContent('正常');
    expect(detail).toHaveTextContent('异常');
    expect(detail).toHaveTextContent('来源不可读');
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
    expect(screen.getByRole('button', { name: '关闭' })).toHaveFocus();
  });

  it.each(['resolve', 'reject'] as const)(
    'ignores a stale copy %s after switching skills',
    async (outcome) => {
      const copy = deferred<void>();
      const writeText = vi.fn(() => copy.promise);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });
      const { rerender } = render(<DetailPanel {...detailProps} />);

      fireEvent.click(screen.getByRole('button', { name: '复制提示词' }));
      expect(writeText).toHaveBeenCalledWith('Use this skill.');
      rerender(
        <DetailPanel
          {...detailProps}
          skill={makeSkill({
            id: 'skill-two',
            title: 'Skill Two',
            prompt: { text: 'Use skill two.', generated: false },
          })}
        />,
      );

      await act(async () => {
        if (outcome === 'resolve') copy.resolve();
        else copy.reject(new Error('copy failed'));
        await Promise.resolve();
      });

      const status = screen.getByRole('status');
      expect(status).toBeEmptyDOMElement();
      expect(status).not.toHaveTextContent('提示词已复制');
      expect(status).not.toHaveTextContent('无法复制');
    },
  );

  it('does not schedule copy state cleanup after unmount', async () => {
    const copy = deferred<void>();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(() => copy.promise) },
    });
    const { unmount } = render(<DetailPanel {...detailProps} />);
    fireEvent.click(screen.getByRole('button', { name: '复制提示词' }));
    unmount();

    const timeoutSpy = vi.spyOn(window, 'setTimeout');
    try {
      copy.resolve();
      await copy.promise;
      await Promise.resolve();

      expect(timeoutSpy).not.toHaveBeenCalled();
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it('clears a current skill copy success after the display interval', async () => {
    vi.useFakeTimers();
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: vi.fn(async () => undefined) },
      });
      render(<DetailPanel {...detailProps} />);

      fireEvent.click(screen.getByRole('button', { name: '复制提示词' }));
      await act(async () => Promise.resolve());
      expect(screen.getByRole('status')).toHaveTextContent('提示词已复制');

      act(() => vi.advanceTimersByTime(1800));
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps only the panel body scrollable and groups footer actions', () => {
    expect(clientStyles).toMatch(
      /\.detail-panel\s*\{[^}]*display:\s*grid;[^}]*grid-template-rows:\s*52px minmax\(0, 1fr\) 56px;[^}]*overflow:\s*hidden;/u,
    );
    expect(clientStyles).toMatch(
      /\.detail-scroll-region\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior-y:\s*contain;/u,
    );
    expect(clientStyles).toMatch(
      /\.detail-footer\s*\{[^}]*justify-content:\s*space-between;/u,
    );
    expect(clientStyles).toMatch(
      /\.detail-header\s*\{[^}]*height:\s*52px;[^}]*padding:\s*0 16px;/u,
    );
    expect(clientStyles).toMatch(
      /\.detail-footer\s*\{[^}]*height:\s*56px;[^}]*padding:\s*0 16px;/u,
    );
    expect(clientStyles).toMatch(
      /\.detail-tag-chip\s*\{[^}]*background:\s*var\(--color-fill\);/u,
    );
    expect(clientStyles).toMatch(
      /\.detail-footer \.form-actions button\[type="submit"\]\s*\{[^}]*background:\s*var\(--color-primary-active\);[^}]*color:\s*#ffffff;/u,
    );
  });

  it('collapses an empty copy status and keeps prompt spacing compact', () => {
    expect(clientStyles).toMatch(
      /\.copy-status\s*\{[^}]*min-height:\s*0;[^}]*margin:\s*0;/u,
    );
    expect(clientStyles).toMatch(
      /\.copy-status:not\(:empty\)\s*\{[^}]*margin-top:\s*4px;/u,
    );
    expect(clientStyles).toMatch(
      /\.full-prompt\s*\{[^}]*margin:\s*8px 0 0;/u,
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
  it('uses a contained standard-radius dialog with a scrollable tag body', () => {
    expect(clientStyles).toMatch(
      /\.tag-dialog\s*\{[^}]*display:\s*grid;[^}]*overflow:\s*hidden;[^}]*border-radius:\s*var\(--radius-standard\);/u,
    );
    expect(clientStyles).toMatch(
      /\.tag-list\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/u,
    );
  });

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

  it('preserves create and rename drafts after failure so each action can be retried', async () => {
    const onCreate = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const onRename = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    render(
      <TagDialog
        {...dialogProps}
        onCreate={onCreate}
        onRename={onRename}
      />,
    );

    const newName = screen.getByRole('textbox', { name: '新标签名称' });
    fireEvent.change(newName, { target: { value: '  可重试新建  ' } });
    fireEvent.click(screen.getByRole('button', { name: '新建标签' }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(newName).toHaveValue('  可重试新建  ');
    fireEvent.click(screen.getByRole('button', { name: '新建标签' }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(newName).toHaveValue(''));
    expect(onCreate).toHaveBeenLastCalledWith('可重试新建');

    fireEvent.click(screen.getByRole('button', { name: '编辑 产品 设计' }));
    const editName = screen.getByRole('textbox', {
      name: '标签名称 产品 设计',
    });
    fireEvent.change(editName, { target: { value: '  可重试重命名  ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(onRename).toHaveBeenCalledTimes(1));
    expect(editName).toHaveValue('  可重试重命名  ');
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(onRename).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        screen.queryByRole('textbox', { name: '标签名称 产品 设计' }),
      ).not.toBeInTheDocument(),
    );
    expect(onRename).toHaveBeenLastCalledWith('product', '可重试重命名');
  });

  it('catches a rejected mutation and keeps its draft available to retry', async () => {
    const onCreate = vi
      .fn()
      .mockRejectedValueOnce(new Error('create failed'))
      .mockResolvedValueOnce(true);
    const { rerender } = render(
      <TagDialog {...dialogProps} onCreate={onCreate} />,
    );

    const newName = screen.getByRole('textbox', { name: '新标签名称' });
    fireEvent.change(newName, { target: { value: '拒绝后重试' } });
    fireEvent.click(screen.getByRole('button', { name: '新建标签' }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(newName).toHaveValue('拒绝后重试');
    rerender(
      <TagDialog
        {...dialogProps}
        error="新建失败"
        onCreate={onCreate}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('新建失败');

    fireEvent.click(screen.getByRole('button', { name: '新建标签' }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(newName).toHaveValue(''));
  });

  it('keeps the controlled order and dialog open when reorder fails', async () => {
    const onReorder = vi.fn(async () => false);
    const onClose = vi.fn();
    render(
      <TagDialog
        {...dialogProps}
        onReorder={onReorder}
        onClose={onClose}
      />,
    );

    const list = screen.getByRole('list', { name: '标签顺序' });
    const names = (): string[] =>
      [...list.querySelectorAll('.tag-name')].map(
        (element) => element.textContent ?? '',
      );
    expect(names()).toEqual(['产品 设计', 'ＡＩ　工具', '用户研究']);
    fireEvent.click(screen.getByRole('button', { name: '下移 产品 设计' }));

    await waitFor(() =>
      expect(onReorder).toHaveBeenCalledWith(['ai', 'product', 'research']),
    );
    expect(names()).toEqual(['产品 设计', 'ＡＩ　工具', '用户研究']);
    expect(screen.getByRole('dialog', { name: '管理标签' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('supports an empty controlled tag inventory with the create form available', () => {
    render(<TagDialog {...dialogProps} tags={[]} skillCounts={{}} />);

    expect(
      within(screen.getByRole('list', { name: '标签顺序' })).queryAllByRole(
        'listitem',
      ),
    ).toHaveLength(0);
    expect(screen.getByRole('textbox', { name: '新标签名称' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '新建标签' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^删除 /u })).not.toBeInTheDocument();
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

  it('locks every other mutation during delete confirmation and busy state, then restores controls after cancel', () => {
    const onCreate = vi.fn(async () => true);
    const onRename = vi.fn(async () => true);
    const onReorder = vi.fn(async () => true);
    const { rerender } = render(
      <TagDialog
        {...dialogProps}
        onCreate={onCreate}
        onRename={onRename}
        onReorder={onReorder}
      />,
    );

    const newName = screen.getByRole('textbox', { name: '新标签名称' });
    fireEvent.change(newName, { target: { value: '待新建' } });
    fireEvent.click(screen.getByRole('button', { name: '编辑 产品 设计' }));
    const editName = screen.getByRole('textbox', {
      name: '标签名称 产品 设计',
    });
    fireEvent.change(editName, { target: { value: '待重命名' } });
    fireEvent.click(screen.getByRole('button', { name: '删除 ＡＩ　工具' }));

    const rename = screen.getByRole('button', { name: '保存' });
    const reorder = screen.getByRole('button', { name: '下移 ＡＩ　工具' });
    const create = screen.getByRole('button', { name: '新建标签' });
    for (const control of [editName, newName, rename, reorder, create]) {
      expect(control).toBeDisabled();
    }
    fireEvent.click(rename);
    fireEvent.click(reorder);
    fireEvent.click(create);
    expect(onRename).not.toHaveBeenCalled();
    expect(onReorder).not.toHaveBeenCalled();
    expect(onCreate).not.toHaveBeenCalled();

    const confirmation = screen
      .getByRole('button', { name: '确认删除 ＡＩ　工具' })
      .closest<HTMLElement>('.delete-confirmation')!;
    expect(confirmation).toHaveTextContent(
      /删除“ＡＩ\s+工具”后，1 个技能将移除此标签。/u,
    );
    fireEvent.click(within(confirmation).getByRole('button', { name: '取消' }));
    for (const control of [editName, newName, rename, reorder, create]) {
      expect(control).toBeEnabled();
    }

    rerender(
      <TagDialog
        {...dialogProps}
        busy={true}
        onCreate={onCreate}
        onRename={onRename}
        onReorder={onReorder}
      />,
    );
    for (const control of [editName, newName, rename, reorder, create]) {
      expect(control).toBeDisabled();
    }
    fireEvent.click(rename);
    fireEvent.click(reorder);
    fireEvent.click(create);
    expect(onRename).not.toHaveBeenCalled();
    expect(onReorder).not.toHaveBeenCalled();
    expect(onCreate).not.toHaveBeenCalled();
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

  it('moves focus into delete confirmation and restores the delete trigger on cancel', async () => {
    render(<TagDialog {...dialogProps} />);

    fireEvent.click(screen.getByRole('button', { name: '删除 产品 设计' }));
    const confirmation = screen
      .getByRole('button', { name: '确认删除 产品 设计' })
      .closest<HTMLElement>('.delete-confirmation')!;
    const cancel = within(confirmation).getByRole('button', { name: '取消' });
    expect(cancel).toHaveFocus();

    fireEvent.click(cancel);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '删除 产品 设计' }),
      ).toHaveFocus(),
    );
  });

  it('restores the edit trigger after rename cancel and successful save', async () => {
    const onRename = vi.fn(async () => true);
    render(<TagDialog {...dialogProps} onRename={onRename} />);

    fireEvent.click(screen.getByRole('button', { name: '编辑 产品 设计' }));
    expect(
      screen.getByRole('textbox', { name: '标签名称 产品 设计' }),
    ).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '编辑 产品 设计' }),
      ).toHaveFocus(),
    );

    fireEvent.click(screen.getByRole('button', { name: '编辑 产品 设计' }));
    fireEvent.change(
      screen.getByRole('textbox', { name: '标签名称 产品 设计' }),
      { target: { value: '产品策略' } },
    );
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '编辑 产品 设计' }),
      ).toHaveFocus(),
    );
    expect(onRename).toHaveBeenCalledWith('product', '产品策略');
  });

  it('focuses a stable dialog control after a successfully removed tag', async () => {
    const deletion = deferred<boolean>();
    const onDelete = vi.fn(() => deletion.promise);
    const { rerender } = render(
      <TagDialog {...dialogProps} onDelete={onDelete} />,
    );

    fireEvent.click(screen.getByRole('button', { name: '删除 产品 设计' }));
    fireEvent.click(
      screen.getByRole('button', { name: '确认删除 产品 设计' }),
    );
    rerender(
      <TagDialog
        {...dialogProps}
        tags={tags.filter((tag) => tag.id !== 'product')}
        onDelete={onDelete}
      />,
    );
    deletion.resolve(true);
    await act(async () => deletion.promise);

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '关闭标签管理' }),
      ).toHaveFocus(),
    );
  });

  it('pulls focus back into the dialog on Tab when focus is outside', () => {
    const backgroundButton = document.createElement('button');
    document.body.append(backgroundButton);
    try {
      render(<TagDialog {...dialogProps} />);
      backgroundButton.focus();
      expect(backgroundButton).toHaveFocus();

      fireEvent.keyDown(document, { key: 'Tab' });
      expect(
        screen.getByRole('button', { name: '关闭标签管理' }),
      ).toHaveFocus();
    } finally {
      backgroundButton.remove();
    }
  });

  it('pulls external focus to the dialog itself when busy disables every control', () => {
    const backgroundButton = document.createElement('button');
    document.body.append(backgroundButton);
    try {
      render(<TagDialog {...dialogProps} busy={true} />);
      backgroundButton.focus();

      fireEvent.keyDown(document, { key: 'Tab' });
      expect(screen.getByRole('dialog', { name: '管理标签' })).toHaveFocus();
    } finally {
      backgroundButton.remove();
    }
  });

  it('replaces the old CategoryDialog module and category CSS selectors', () => {
    expect(existsSync('src/client/components/CategoryDialog.tsx')).toBe(false);
    expect(clientStyles).toContain('.tag-dialog');
    expect(clientStyles).toContain('.tag-list');
    expect(clientStyles).toContain('.new-tag-form');
    expect(clientStyles).toContain('.manage-tags-button');
    expect(editorSources).not.toMatch(/Category|category|categories|分类/u);
  });
});
