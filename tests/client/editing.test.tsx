import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { App } from '../../src/client/App.js';
import { ApiError } from '../../src/client/api.js';
import {
  createFakeApi,
  deferred,
  makeClientTag,
  makeClientInventory,
  makeClientSkill,
} from '../helpers/client-fakes.js';

const mockNarrowViewport = (matches: boolean): void => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(
      (query: string) =>
        ({
          matches,
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as unknown as MediaQueryList,
    ),
  );
};

describe('skill detail editing', () => {
  it('uses semantic lists with native buttons in grid and list views', async () => {
    render(<App api={createFakeApi()} />);
    const grid = await screen.findByRole('list', { name: '技能' });
    const gridButton = within(grid).getByRole('button', { name: 'PM Make' });
    expect(gridButton.tagName).toBe('BUTTON');
    expect(gridButton).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('listbox', { name: '技能' })).not.toBeInTheDocument();

    fireEvent.click(gridButton);
    expect(gridButton).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '列表视图' }));

    const list = screen.getByRole('list', { name: '技能' });
    const listButton = within(list).getByRole('button', { name: 'PM Make' });
    expect(listButton.tagName).toBe('BUTTON');
    expect(listButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('option', { name: 'PM Make' })).not.toBeInTheDocument();
  });

  it('favorites immediately and explicitly saves multiple tags and note edits', async () => {
    const api = createFakeApi(
      makeClientInventory({
        skills: [
          makeClientSkill({ favorite: false, tagIds: [], note: '' }),
        ],
      }),
    );
    render(<App api={api} />);

    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '添加标签' }));
    fireEvent.click(screen.getByRole('button', { name: '添加标签 产品设计' }));
    fireEvent.click(screen.getByRole('button', { name: '添加标签 常用' }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: 'PRD 前使用' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(api.updateSkill).toHaveBeenNthCalledWith(1, 'pm-make', {
        favorite: true,
      });
      expect(api.updateSkill).toHaveBeenNthCalledWith(2, 'pm-make', {
        tagIds: ['builtin:product-design', 'custom:frequent'],
        note: 'PRD 前使用',
      });
    });
    expect(screen.getByRole('button', { name: '取消收藏 PM Make' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: '移除标签 产品设计' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除标签 常用' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue('PRD 前使用');
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();
  });

  it('rolls back a failed optimistic favorite and allows retry', async () => {
    const pending = deferred<Awaited<ReturnType<ReturnType<typeof createFakeApi>['updateSkill']>>>();
    const api = createFakeApi(
      makeClientInventory({
        skills: [makeClientSkill({ favorite: false })],
      }),
    );
    api.updateSkill.mockReturnValueOnce(pending.promise);
    render(<App api={api} />);

    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));
    expect(screen.getByRole('button', { name: '取消收藏 PM Make' })).toBeDisabled();

    await act(async () => {
      pending.reject(new ApiError('WRITE_FAILED', '无法写入', 500));
      await pending.promise.catch(() => undefined);
    });
    expect(screen.getByRole('button', { name: '收藏 PM Make' })).toBeEnabled();
    expect(screen.getByRole('alert')).toHaveTextContent('收藏保存失败：无法写入');

    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '取消收藏 PM Make' })).toBeEnabled(),
    );
  });

  it('closes directly from the footer but prevents silent loss when switching Skills', async () => {
    const api = createFakeApi();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<App api={api} />);

    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    let note = screen.getByRole('textbox', { name: '备注' });
    fireEvent.change(note, { target: { value: '临时改动' } });
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.queryByRole('complementary', { name: 'PM Make 详情' })).not.toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    note = screen.getByRole('textbox', { name: '备注' });
    fireEvent.change(note, { target: { value: '尚未保存' } });
    fireEvent.click(screen.getByRole('button', { name: 'Skill Review' }));
    expect(confirm).toHaveBeenCalledWith('未保存的更改将丢失，继续吗？');
    expect(screen.getByRole('complementary', { name: 'PM Make 详情' })).toBeInTheDocument();
    expect(note).toHaveValue('尚未保存');

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Skill Review' }));
    expect(screen.getByRole('complementary', { name: 'Skill Review 详情' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue('');
  });

  it('preserves a failed save draft and retries it', async () => {
    const api = createFakeApi();
    api.updateSkill.mockRejectedValueOnce(
      new ApiError('WRITE_FAILED', '磁盘只读', 500),
    );
    render(<App api={api} />);

    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: '保留这份草稿' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('保存失败：磁盘只读');
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue('保留这份草稿');
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.updateSkill).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue('保留这份草稿');
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();
  });

  it('rejects notes longer than the store limit before calling the API', async () => {
    const api = createFakeApi();
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));

    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: 'x'.repeat(10_001) },
    });

    expect(screen.getByRole('alert')).toHaveTextContent(
      '备注不能超过 10000 个字符。',
    );
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();
    expect(api.updateSkill).not.toHaveBeenCalled();
  });

  it('shows complete read-only source, prompt, and warning details', async () => {
    const skill = makeClientSkill({
      canonicalName: 'pm-make-canonical',
      description: '这是一行完整且不会在详情中截断的描述。',
      prompt: { text: '完整提示词内容\n第二行', generated: true },
      warnings: ['技能元数据警告'],
      sources: [
        {
          kind: 'codex',
          root: '/safe/codex',
          path: '/safe/codex/pm-make/SKILL.md',
          healthy: true,
          warnings: [],
        },
        {
          kind: 'plugin',
          root: '/safe/plugins',
          path: '/safe/plugins/market/pm-make/SKILL.md',
          healthy: false,
          warnings: ['插件来源不可读'],
        },
      ],
    });
    render(<App api={createFakeApi(makeClientInventory({ skills: [skill] }))} />);

    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    const detail = screen.getByRole('complementary', { name: 'PM Make 详情' });
    expect(detail).toHaveTextContent('pm-make-canonical');
    expect(detail).toHaveTextContent('这是一行完整且不会在详情中截断的描述。');
    expect(detail).toHaveTextContent('/safe/codex/pm-make/SKILL.md');
    expect(detail).toHaveTextContent('/safe/plugins/market/pm-make/SKILL.md');
    expect(detail).toHaveTextContent('插件来源不可读');
    expect(detail).toHaveTextContent('技能元数据警告');
    expect(detail).toHaveTextContent('自动生成');
    expect(detail).toHaveTextContent('完整提示词内容');
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveAttribute(
      'maxlength',
      '10000',
    );
  });

  it('distinguishes clean, metadata-warning, and unreadable source health', async () => {
    const skill = makeClientSkill({
      prompt: { text: 'Generated prompt.', generated: true },
      sources: [
        {
          kind: 'codex',
          root: '/safe/codex',
          path: '/safe/codex/clean/SKILL.md',
          healthy: true,
          warnings: [],
        },
        {
          kind: 'agents',
          root: '/safe/agents',
          path: '/safe/agents/warning/SKILL.md',
          healthy: true,
          warnings: [
            'No authored default prompt was found; using a generated prompt.',
          ],
        },
        {
          kind: 'plugin',
          root: '/safe/plugin',
          path: '/safe/plugin/broken/SKILL.md',
          healthy: false,
          warnings: ['SKILL.md could not be read.'],
        },
      ],
    });
    render(<App api={createFakeApi(makeClientInventory({ skills: [skill] }))} />);

    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    const detail = screen.getByRole('complementary', { name: 'PM Make 详情' });
    const sourceLabels = [
      ...detail.querySelectorAll('.source-detail .health-badge'),
    ].map((element) => element.textContent);

    expect(sourceLabels).toEqual(['正常', '有警告', '异常']);
  });

  it('copies the full prompt and reports success without blocking', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    render(<App api={createFakeApi()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '复制提示词' }));

    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('先明确目标用户、场景和成功标准。'),
    );
    expect(screen.getByRole('status')).toHaveTextContent('提示词已复制');
  });

  it('does not fake copy success and exposes a selectable fallback', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) },
    });
    render(<App api={createFakeApi()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '复制提示词' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      '无法复制，请选择下方提示词后手动复制。',
    );
    expect(screen.queryByText('提示词已复制')).not.toBeInTheDocument();
    expect(within(screen.getByRole('complementary', { name: 'PM Make 详情' })).getByText(
      '先明确目标用户、场景和成功标准。',
    )).toHaveClass(
      'copy-fallback',
    );
  });

  it('uses a native button and closes with Escape or backdrop while restoring focus', async () => {
    render(<App api={createFakeApi()} />);
    const itemButton = await screen.findByRole('button', { name: 'PM Make' });

    expect(itemButton.tagName).toBe('BUTTON');
    fireEvent.click(itemButton);
    expect(screen.getByRole('complementary', { name: 'PM Make 详情' })).toHaveClass(
      'detail-panel',
    );
    expect(document.querySelector('.app-shell')).toHaveClass('has-detail');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('complementary', { name: 'PM Make 详情' })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(itemButton).toHaveFocus());

    fireEvent.click(itemButton);
    fireEvent.click(document.querySelector('.detail-backdrop')!);
    await waitFor(() =>
      expect(screen.queryByRole('complementary', { name: 'PM Make 详情' })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(itemButton).toHaveFocus());
  });

  it('makes the narrow drawer modal, traps focus, and restores the selected item', async () => {
    mockNarrowViewport(true);
    render(<App api={createFakeApi()} />);
    const option = await screen.findByRole('button', { name: 'PM Make' });
    option.focus();
    fireEvent.click(option);

    const dialog = screen.getByRole('dialog', { name: 'PM Make 详情' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const focusable = [
      ...dialog.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    ];
    const first = focusable[0]!;
    const last = focusable.at(-1)!;
    await waitFor(() => expect(first).toHaveFocus());

    last.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'PM Make 详情' })).not.toBeInTheDocument();
    await waitFor(() => expect(option).toHaveFocus());
  });

  it('keeps the desktop detail pane nonmodal without trapping focus', async () => {
    mockNarrowViewport(false);
    render(<App api={createFakeApi()} />);
    const option = await screen.findByRole('button', { name: 'PM Make' });
    option.focus();
    fireEvent.click(option);

    const detail = screen.getByRole('complementary', { name: 'PM Make 详情' });
    expect(detail).not.toHaveAttribute('aria-modal');
    expect(screen.queryByRole('dialog', { name: 'PM Make 详情' })).not.toBeInTheDocument();
    const focusable = [
      ...detail.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    ];
    const last = focusable.at(-1)!;
    last.focus();
    fireEvent.keyDown(detail, { key: 'Tab' });
    expect(last).toHaveFocus();
  });
});

describe('tag management', () => {
  it('keeps tag creation dialog modal and open while the write is pending', async () => {
    const create = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['createTag']>>
    >();
    const api = createFakeApi();
    api.createTag.mockReturnValueOnce(create.promise);
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '管理标签' }));
    const dialog = screen.getByRole('dialog', { name: '管理标签' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '新标签名称' }), {
      target: { value: '调研' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '新建标签' }));

    const close = within(dialog).getByRole('button', { name: '关闭标签管理' });
    expect(close).toBeDisabled();
    expect(screen.getByRole('button', { name: '重新扫描' })).toBeDisabled();
    expect(screen.getByRole('status', { name: '库存写入状态' })).toHaveTextContent(
      '请等待标签修改完成后再扫描',
    );
    expect(screen.getByRole('button', { name: '取消收藏 PM Make' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '移除标签 产品设计' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: '备注' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '取消收藏 PM Make' }));
    expect(api.updateSkill).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(document.querySelector('.modal-backdrop')!);
    expect(screen.getByRole('dialog', { name: '管理标签' })).toBeInTheDocument();

    await act(async () => {
      create.reject(new ApiError('WRITE_FAILED', '创建标签失败', 500));
      await create.promise.catch(() => undefined);
    });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      '创建标签失败',
    );
    expect(screen.getByRole('dialog', { name: '管理标签' })).toBeInTheDocument();
    expect(close).toBeEnabled();
    fireEvent.click(document.querySelector('.modal-backdrop')!);
    expect(screen.queryByRole('dialog', { name: '管理标签' })).not.toBeInTheDocument();
  });

  it('keeps destructive confirmation open while deletion is pending or fails', async () => {
    const deletion = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['deleteTag']>>
    >();
    const api = createFakeApi();
    api.deleteTag.mockReturnValueOnce(deletion.promise);
    render(<App api={api} />);
    await screen.findByRole('button', { name: 'PM Make' });
    fireEvent.click(screen.getByRole('button', { name: '管理标签' }));
    const dialog = screen.getByRole('dialog', { name: '管理标签' });
    fireEvent.click(within(dialog).getByRole('button', { name: '删除 产品设计' }));
    fireEvent.click(
      within(dialog).getByRole('button', { name: '确认删除 产品设计' }),
    );

    expect(
      within(dialog).getByRole('button', { name: '关闭标签管理' }),
    ).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(document.querySelector('.modal-backdrop')!);
    expect(screen.getByRole('dialog', { name: '管理标签' })).toBeInTheDocument();

    await act(async () => {
      deletion.reject(new ApiError('WRITE_FAILED', '删除标签失败', 500));
      await deletion.promise.catch(() => undefined);
    });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      '删除标签失败',
    );
    expect(
      within(dialog).getByRole('button', { name: '确认删除 产品设计' }),
    ).toBeEnabled();
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
    const close = within(dialog).getByRole('button', { name: '关闭标签管理' });
    expect(close).toBeEnabled();
    fireEvent.click(close);
    expect(screen.queryByRole('dialog', { name: '管理标签' })).not.toBeInTheDocument();
  });

  it('blocks tag management without resetting a dirty Skill draft', async () => {
    render(<App api={createFakeApi()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '移除标签 产品设计' }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: '尚未保存的标签草稿' },
    });

    fireEvent.click(screen.getByRole('button', { name: '管理标签' }));

    expect(screen.queryByRole('dialog', { name: '管理标签' })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      '请先保存或取消当前修改',
    );
    expect(screen.queryByRole('button', { name: '移除标签 产品设计' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue(
      '尚未保存的标签草稿',
    );

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByRole('button', { name: '管理标签' }));
    expect(screen.getByRole('dialog', { name: '管理标签' })).toBeInTheDocument();
  });

  it('blocks deletion during a pending Skill save, then deletes after it settles', async () => {
    const save = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['updateSkill']>>
    >();
    const api = createFakeApi();
    api.updateSkill.mockReturnValueOnce(save.promise);
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: '保存后再删除' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    fireEvent.click(screen.getByRole('button', { name: '管理标签' }));
    expect(screen.queryByRole('dialog', { name: '管理标签' })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      '请等待当前技能修改完成',
    );
    expect(api.deleteTag).not.toHaveBeenCalled();

    await act(async () => {
      save.resolve({
        skill: makeClientSkill({ note: '保存后再删除' }),
        userState: {
          skillId: 'pm-make',
          favorite: true,
          tagIds: ['builtin:product-design', 'custom:frequent'],
          tagsInitialized: true,
          note: '保存后再删除',
          updatedAt: '2026-08-07T00:00:00.000Z',
          firstSeenAt: '2026-08-07T00:00:00.000Z',
          lastSeenAt: '2026-08-07T00:00:00.000Z',
          missingSince: null,
        },
      });
      await save.promise;
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '保存' })).toBeDisabled(),
    );

    fireEvent.click(screen.getByRole('button', { name: '管理标签' }));
    const dialog = screen.getByRole('dialog', { name: '管理标签' });
    fireEvent.click(within(dialog).getByRole('button', { name: '删除 产品设计' }));
    fireEvent.click(
      within(dialog).getByRole('button', { name: '确认删除 产品设计' }),
    );
    await waitFor(() => expect(api.deleteTag).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: '移除标签 常用' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue(
      '保存后再删除',
    );
  });

  it('blocks tag management while a favorite mutation is pending', async () => {
    const favorite = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['updateSkill']>>
    >();
    const api = createFakeApi(
      makeClientInventory({
        skills: [makeClientSkill({ favorite: false })],
      }),
    );
    api.updateSkill.mockReturnValueOnce(favorite.promise);
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));

    fireEvent.click(screen.getByRole('button', { name: '管理标签' }));
    expect(screen.queryByRole('dialog', { name: '管理标签' })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      '请等待当前技能修改完成',
    );

    await act(async () => {
      favorite.reject(new ApiError('WRITE_FAILED', '收藏失败', 500));
      await favorite.promise.catch(() => undefined);
    });
  });

  it('creates, renames, and reorders trimmed tag names', async () => {
    const design = makeClientTag({ id: 'custom:design', name: '设计', ruleKey: null });
    const api = createFakeApi(
      makeClientInventory({
        tags: [makeClientTag(), design],
      }),
    );
    render(<App api={api} />);
    await screen.findByRole('button', { name: 'PM Make' });

    fireEvent.click(screen.getByRole('button', { name: '管理标签' }));
    const dialog = screen.getByRole('dialog', { name: '管理标签' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '新标签名称' }), {
      target: { value: '  调研  ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '新建标签' }));
    await waitFor(() => expect(api.createTag).toHaveBeenCalledWith('调研'));
    expect(within(dialog).getByText('调研')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '编辑 产品设计' }));
    fireEvent.change(
      within(dialog).getByRole('textbox', { name: '标签名称 产品设计' }),
      { target: { value: '  产品工作  ' } },
    );
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() =>
      expect(api.renameTag).toHaveBeenCalledWith(
        'builtin:product-design',
        '产品工作',
      ),
    );
    expect(within(dialog).getByText('产品工作')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '下移 产品工作' }));
    await waitFor(() =>
      expect(api.reorderTags).toHaveBeenCalledWith([
        'custom:design',
        'builtin:product-design',
        'custom:tag-1',
      ]),
    );
    const rows = within(dialog).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('设计'),
      expect.stringContaining('产品工作'),
      expect.stringContaining('调研'),
    ]);
    expect(within(rows[0]!).getByRole('button', { name: '上移 设计' })).toBeDisabled();
    expect(within(rows[2]!).getByRole('button', { name: '下移 调研' })).toBeDisabled();
  });

  it('confirms the exact affected count and preserves other Skill organization on delete', async () => {
    const api = createFakeApi();
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '管理标签' }));
    const dialog = screen.getByRole('dialog', { name: '管理标签' });

    fireEvent.click(within(dialog).getByRole('button', { name: '删除 产品设计' }));
    expect(dialog).toHaveTextContent(
      '删除“产品设计”后，1 个技能将移除此标签。',
    );
    expect(api.deleteTag).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole('button', { name: '确认删除 产品设计' }),
    );

    await waitFor(() =>
      expect(api.deleteTag).toHaveBeenCalledWith('builtin:product-design', {
        confirm: true,
      }),
    );
    expect(screen.queryByRole('button', { name: '移除标签 产品设计' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除标签 常用' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue('PRD 前使用');
    expect(screen.getByRole('button', { name: '取消收藏 PM Make' })).toBeInTheDocument();
  });

  it('uses the complete inventory for delete counts even when results are filtered', async () => {
    render(<App api={createFakeApi()} />);
    await screen.findByRole('button', { name: 'PM Make' });
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索技能' }), {
      target: { value: 'Skill Review' },
    });
    expect(screen.queryByRole('option', { name: 'PM Make' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '管理标签' }));
    const dialog = screen.getByRole('dialog', { name: '管理标签' });
    fireEvent.click(within(dialog).getByRole('button', { name: '删除 产品设计' }));
    expect(dialog).toHaveTextContent(
      '删除“产品设计”后，1 个技能将移除此标签。',
    );
  });

  it('keeps delete confirmation and reports a failed mutation for retry', async () => {
    const api = createFakeApi();
    api.deleteTag.mockRejectedValueOnce(
      new ApiError('WRITE_FAILED', '无法删除标签', 500),
    );
    render(<App api={api} />);
    await screen.findByRole('button', { name: 'PM Make' });
    fireEvent.click(screen.getByRole('button', { name: '管理标签' }));
    const dialog = screen.getByRole('dialog', { name: '管理标签' });
    fireEvent.click(within(dialog).getByRole('button', { name: '删除 产品设计' }));
    fireEvent.click(
      within(dialog).getByRole('button', { name: '确认删除 产品设计' }),
    );

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      '无法删除标签',
    );
    expect(
      within(dialog).getByRole('button', { name: '确认删除 产品设计' }),
    ).toBeEnabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: '管理标签' })).toBeInTheDocument();
  });

  it('traps focus, closes with Escape, and restores the opener focus', async () => {
    render(<App api={createFakeApi()} />);
    await screen.findByRole('button', { name: 'PM Make' });
    const opener = screen.getByRole('button', { name: '管理标签' });
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: '管理标签' });
    const buttons = within(dialog).getAllByRole('button');
    const first = buttons[0]!;
    const last = buttons.at(-1)!;

    last.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(first).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '管理标签' })).not.toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());
  });
});

describe('edit lifecycle guards', () => {
  it('blocks Skill and tag writes while a full inventory scan is pending', async () => {
    const scan = deferred<ReturnType<typeof makeClientInventory>>();
    const api = createFakeApi();
    api.rescan.mockReturnValueOnce(scan.promise);
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '重新扫描' }));

    expect(screen.getByRole('button', { name: '正在扫描技能' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '取消收藏 PM Make' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '移除标签 产品设计' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: '备注' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '管理标签' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '取消收藏 PM Make' }));
    expect(api.updateSkill).not.toHaveBeenCalled();

    await act(async () => {
      scan.resolve(makeClientInventory());
      await scan.promise;
    });
    expect(screen.getByRole('button', { name: '重新扫描' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '取消收藏 PM Make' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '取消收藏 PM Make' }));
    await waitFor(() => expect(api.updateSkill).toHaveBeenCalledTimes(1));
  });

  it('blocks a full scan while a Skill mutation is pending, then allows it', async () => {
    const favorite = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['updateSkill']>>
    >();
    const api = createFakeApi(
      makeClientInventory({
        skills: [makeClientSkill({ favorite: false })],
      }),
    );
    api.updateSkill.mockReturnValueOnce(favorite.promise);
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));

    const scanButton = screen.getByRole('button', { name: '重新扫描' });
    expect(scanButton).toBeDisabled();
    expect(screen.getByRole('status', { name: '库存写入状态' })).toHaveTextContent(
      '请等待当前技能修改完成后再扫描',
    );
    fireEvent.click(scanButton);
    expect(api.rescan).not.toHaveBeenCalled();

    await act(async () => {
      favorite.resolve({
        skill: makeClientSkill({ favorite: true }),
        userState: {
          skillId: 'pm-make',
          favorite: true,
          tagIds: ['builtin:product-design', 'custom:frequent'],
          tagsInitialized: true,
          note: 'PRD 前使用',
          updatedAt: '2026-08-07T00:00:00.000Z',
          firstSeenAt: '2026-08-07T00:00:00.000Z',
          lastSeenAt: '2026-08-07T00:00:00.000Z',
          missingSince: null,
        },
      });
      await favorite.promise;
    });
    expect(screen.getByRole('button', { name: '重新扫描' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '重新扫描' }));
    await waitFor(() => expect(api.rescan).toHaveBeenCalledTimes(1));
  });

  it('blocks scanning for a dirty detail or open tag dialog until cancelled', async () => {
    const api = createFakeApi();
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: '未保存' },
    });

    expect(screen.getByRole('button', { name: '重新扫描' })).toBeDisabled();
    expect(screen.getByRole('status', { name: '库存写入状态' })).toHaveTextContent(
      '请先保存或取消当前修改后再扫描',
    );
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(screen.getByRole('button', { name: '重新扫描' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: '管理标签' }));
    expect(screen.getByRole('dialog', { name: '管理标签' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新扫描' })).toBeDisabled();
    expect(screen.getByRole('status', { name: '库存写入状态' })).toHaveTextContent(
      '请完成或关闭标签管理后再扫描',
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('button', { name: '重新扫描' })).toBeEnabled();
  });

  it('does not show a late favorite failure on a newly selected Skill', async () => {
    const favorite = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['updateSkill']>>
    >();
    const api = createFakeApi(
      makeClientInventory({
        skills: [
          makeClientSkill({ favorite: false }),
          makeClientSkill({
            id: 'skill-review',
            canonicalName: 'skill-review',
            title: 'Skill Review',
            favorite: false,
            tagIds: [],
            note: '',
          }),
        ],
      }),
    );
    api.updateSkill.mockReturnValueOnce(favorite.promise);
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skill Review' }));

    await act(async () => {
      favorite.reject(new ApiError('WRITE_FAILED', '旧收藏写入失败', 500));
      await favorite.promise.catch(() => undefined);
    });

    expect(
      screen.getByRole('complementary', { name: 'Skill Review 详情' }),
    ).not.toHaveTextContent('旧收藏写入失败');
    expect(screen.queryByText(/旧收藏写入失败/)).not.toBeInTheDocument();
  });

  it('does not show a late form-save failure on a newly selected Skill', async () => {
    const save = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['updateSkill']>>
    >();
    const api = createFakeApi();
    api.updateSkill.mockReturnValueOnce(save.promise);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: '待保存' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skill Review' }));

    await act(async () => {
      save.reject(new ApiError('WRITE_FAILED', '旧备注保存失败', 500));
      await save.promise.catch(() => undefined);
    });

    expect(
      screen.getByRole('complementary', { name: 'Skill Review 详情' }),
    ).not.toHaveTextContent('旧备注保存失败');
    expect(screen.queryByText(/旧备注保存失败/)).not.toBeInTheDocument();
  });

  it('keeps favorite and form fields independent when responses finish out of order', async () => {
    const favorite = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['updateSkill']>>
    >();
    const api = createFakeApi(
      makeClientInventory({
        skills: [
          makeClientSkill({ favorite: false, tagIds: [], note: '' }),
        ],
      }),
    );
    api.updateSkill.mockReturnValueOnce(favorite.promise);
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));

    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: '并发保存' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.updateSkill).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: '取消收藏 PM Make' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue('并发保存');

    await act(async () => {
      favorite.resolve({
        skill: makeClientSkill({
          favorite: true,
          tagIds: [],
          note: '',
        }),
        userState: {
          skillId: 'pm-make',
          favorite: true,
          tagIds: [],
          tagsInitialized: true,
          note: '',
          updatedAt: '2026-08-07T00:00:00.000Z',
          firstSeenAt: '2026-08-07T00:00:00.000Z',
          lastSeenAt: '2026-08-07T00:00:00.000Z',
          missingSince: null,
        },
      });
      await favorite.promise;
    });
    expect(screen.getByRole('button', { name: '取消收藏 PM Make' })).toBeEnabled();
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue('并发保存');
  });

  it('ignores a pending Skill mutation after replacing the API', async () => {
    const stale = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['updateSkill']>>
    >();
    const firstApi = createFakeApi(
      makeClientInventory({
        skills: [makeClientSkill({ favorite: false })],
      }),
    );
    firstApi.updateSkill.mockReturnValueOnce(stale.promise);
    const currentApi = createFakeApi(
      makeClientInventory({
        skills: [
          makeClientSkill({
            id: 'current-api',
            canonicalName: 'current-api',
            title: 'Current API Skill',
            favorite: false,
            tagIds: [],
          }),
        ],
      }),
    );
    const { rerender } = render(<App api={firstApi} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));

    rerender(<App api={currentApi} />);
    expect(await screen.findByRole('button', { name: 'Current API Skill' })).toBeInTheDocument();
    await act(async () => {
      stale.resolve({
        skill: makeClientSkill({ favorite: true }),
        userState: {
          skillId: 'pm-make',
          favorite: true,
          tagIds: ['builtin:product-design', 'custom:frequent'],
          tagsInitialized: true,
          note: 'PRD 前使用',
          updatedAt: '2026-08-07T00:00:00.000Z',
          firstSeenAt: '2026-08-07T00:00:00.000Z',
          lastSeenAt: '2026-08-07T00:00:00.000Z',
          missingSince: null,
        },
      });
      await stale.promise;
    });
    expect(screen.getByRole('button', { name: 'Current API Skill' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.queryByText('PM Make')).not.toBeInTheDocument();
  });

  it('ignores a pending tag mutation after replacing the API', async () => {
    const stale = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['createTag']>>
    >();
    const firstApi = createFakeApi();
    firstApi.createTag.mockReturnValueOnce(stale.promise);
    const currentApi = createFakeApi(
      makeClientInventory({
        tags: [makeClientTag({ id: 'custom:current', name: '当前标签', ruleKey: null })],
        skills: makeClientInventory().skills.map((skill) => ({
          ...skill,
          tagIds: [],
        })),
      }),
    );
    const { rerender } = render(<App api={firstApi} />);
    await screen.findByRole('button', { name: 'PM Make' });
    fireEvent.click(screen.getByRole('button', { name: '管理标签' }));
    fireEvent.change(screen.getByRole('textbox', { name: '新标签名称' }), {
      target: { value: '旧标签' },
    });
    fireEvent.click(screen.getByRole('button', { name: '新建标签' }));

    rerender(<App api={currentApi} />);
    expect(await screen.findByRole('button', { name: '当前标签，0 项' })).toBeInTheDocument();
    await act(async () => {
      stale.resolve({
        tag: makeClientTag({ id: 'custom:stale', name: '旧标签', ruleKey: null }),
      });
      await stale.promise;
    });
    expect(screen.getByRole('button', { name: '当前标签，0 项' })).toBeInTheDocument();
    expect(screen.queryByText('旧标签')).not.toBeInTheDocument();
  });

  it('settles a pending mutation after unmount without React warnings', async () => {
    const stale = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['updateSkill']>>
    >();
    const api = createFakeApi(
      makeClientInventory({ skills: [makeClientSkill({ favorite: false })] }),
    );
    api.updateSkill.mockReturnValueOnce(stale.promise);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { unmount } = render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));
    unmount();

    await act(async () => {
      stale.resolve({
        skill: makeClientSkill({ favorite: true }),
        userState: {
          skillId: 'pm-make',
          favorite: true,
          tagIds: ['builtin:product-design', 'custom:frequent'],
          tagsInitialized: true,
          note: 'PRD 前使用',
          updatedAt: '2026-08-07T00:00:00.000Z',
          firstSeenAt: '2026-08-07T00:00:00.000Z',
          lastSeenAt: '2026-08-07T00:00:00.000Z',
          missingSince: null,
        },
      });
      await stale.promise;
    });
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe('Skill installation', () => {
  it('installs from a GitHub address, returns to all Skills, and marks the new item', async () => {
    const initial = makeClientInventory();
    const installed = makeClientSkill({
      id: 'visual-memory-translator',
      canonicalName: 'visual-memory-translator',
      title: '视觉记忆转译',
      description: '将照片或句子转译为克制留白的视觉记忆页',
      sources: [
        {
          kind: 'cc-switch',
          root: '/safe/cc-switch',
          path: '/safe/cc-switch/visual-memory-translator/SKILL.md',
          healthy: true,
          warnings: [],
        },
      ],
    });
    const next = makeClientInventory({
      skills: [...initial.skills, installed],
      scan: {
        ...initial.scan,
        skills: [...initial.scan.skills, installed],
      },
    });
    const api = createFakeApi(initial) as ReturnType<typeof createFakeApi> & {
      installSkill: ReturnType<typeof vi.fn>;
    };
    api.installSkill = vi.fn(async (_url: string) => ({
      skill: installed,
      inventory: next,
    }));
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: /收藏，/u }));

    fireEvent.click(screen.getByRole('button', { name: '安装 Skill' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Skill 地址' }), {
      target: {
        value:
          'https://github.com/TanShilongMario/visual-memory-translator-SKILL',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '安装' }));

    expect(await screen.findByRole('button', { name: '视觉记忆转译' })).toBeInTheDocument();
    expect(screen.getByText('新增')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /全部技能，3 项/u })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.queryByRole('dialog', { name: '安装 Skill' })).not.toBeInTheDocument();
    expect(api.installSkill).toHaveBeenCalledWith(
      'https://github.com/TanShilongMario/visual-memory-translator-SKILL',
    );
  });

  it('keeps the dialog open and explains when a Skill is already installed', async () => {
    const api = createFakeApi() as ReturnType<typeof createFakeApi> & {
      installSkill: ReturnType<typeof vi.fn>;
    };
    api.installSkill = vi.fn(async (_url: string) => {
      throw new ApiError(
        'SKILL_ALREADY_INSTALLED',
        '该 Skill 已安装，无需重复安装。',
        409,
      );
    });
    render(<App api={api} />);
    await screen.findByRole('button', { name: 'PM Make' });

    fireEvent.click(screen.getByRole('button', { name: '安装 Skill' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Skill 地址' }), {
      target: { value: 'github.com/example/existing-skill' },
    });
    fireEvent.click(screen.getByRole('button', { name: '安装' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '该 Skill 已安装，无需重复安装。',
    );
    expect(screen.getByRole('dialog', { name: '安装 Skill' })).toBeInTheDocument();
  });
});
