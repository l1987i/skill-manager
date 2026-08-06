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
  makeClientCategory,
  makeClientInventory,
  makeClientSkill,
} from '../helpers/client-fakes.js';

describe('skill detail editing', () => {
  it('favorites immediately and explicitly saves category and note edits', async () => {
    const api = createFakeApi(
      makeClientInventory({
        skills: [
          makeClientSkill({ favorite: false, categoryId: null, note: '' }),
        ],
      }),
    );
    render(<App api={api} />);

    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));
    fireEvent.change(screen.getByRole('combobox', { name: '分类' }), {
      target: { value: 'product' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: 'PRD 前使用' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(api.updateSkill).toHaveBeenNthCalledWith(1, 'pm-make', {
        favorite: true,
      });
      expect(api.updateSkill).toHaveBeenNthCalledWith(2, 'pm-make', {
        categoryId: 'product',
        note: 'PRD 前使用',
      });
    });
    expect(screen.getByRole('button', { name: '取消收藏 PM Make' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('combobox', { name: '分类' })).toHaveValue('product');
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

    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));
    expect(screen.getByRole('button', { name: '取消收藏 PM Make' })).toBeDisabled();

    await act(async () => {
      pending.reject(new ApiError('WRITE_FAILED', '无法写入', 500));
      await pending.promise.catch(() => undefined);
    });
    expect(screen.getByRole('button', { name: '收藏 PM Make' })).toBeEnabled();
    expect(screen.getByRole('alert')).toHaveTextContent('收藏保存失败：无法写入');

    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));
    expect(await screen.findByRole('button', { name: '取消收藏 PM Make' })).toBeEnabled();
  });

  it('cancels drafts and prevents silent loss when switching Skills', async () => {
    const api = createFakeApi();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<App api={api} />);

    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
    const note = screen.getByRole('textbox', { name: '备注' });
    fireEvent.change(note, { target: { value: '临时改动' } });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(note).toHaveValue('PRD 前使用');

    fireEvent.change(note, { target: { value: '尚未保存' } });
    fireEvent.click(screen.getByRole('option', { name: 'Skill Review' }));
    expect(confirm).toHaveBeenCalledWith('未保存的更改将丢失，继续吗？');
    expect(screen.getByRole('complementary', { name: 'PM Make 详情' })).toBeInTheDocument();
    expect(note).toHaveValue('尚未保存');

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('option', { name: 'Skill Review' }));
    expect(screen.getByRole('complementary', { name: 'Skill Review 详情' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue('');
  });

  it('preserves a failed save draft and retries it', async () => {
    const api = createFakeApi();
    api.updateSkill.mockRejectedValueOnce(
      new ApiError('WRITE_FAILED', '磁盘只读', 500),
    );
    render(<App api={api} />);

    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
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
    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));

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

    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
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

  it('copies the full prompt and reports success without blocking', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    render(<App api={createFakeApi()} />);

    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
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

    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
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

  it('opens from the keyboard and closes with Escape or backdrop while restoring focus', async () => {
    render(<App api={createFakeApi()} />);
    const option = await screen.findByRole('option', { name: 'PM Make' });

    fireEvent.keyDown(option, { key: 'Enter' });
    expect(screen.getByRole('complementary', { name: 'PM Make 详情' })).toHaveClass(
      'detail-panel',
    );
    expect(document.querySelector('.app-shell')).toHaveClass('has-detail');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('complementary', { name: 'PM Make 详情' })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(option).toHaveFocus());

    fireEvent.click(option);
    fireEvent.click(document.querySelector('.detail-backdrop')!);
    await waitFor(() =>
      expect(screen.queryByRole('complementary', { name: 'PM Make 详情' })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(option).toHaveFocus());
  });
});

describe('category management', () => {
  it('blocks category management without resetting a dirty Skill draft', async () => {
    render(<App api={createFakeApi()} />);
    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
    fireEvent.change(screen.getByRole('combobox', { name: '分类' }), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: '尚未保存的分类草稿' },
    });

    fireEvent.click(screen.getByRole('button', { name: '管理分类' }));

    expect(screen.queryByRole('dialog', { name: '管理分类' })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      '请先保存或取消当前修改',
    );
    expect(screen.getByRole('combobox', { name: '分类' })).toHaveValue('');
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue(
      '尚未保存的分类草稿',
    );

    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByRole('button', { name: '管理分类' }));
    expect(screen.getByRole('dialog', { name: '管理分类' })).toBeInTheDocument();
  });

  it('blocks deletion during a pending Skill save, then deletes after it settles', async () => {
    const save = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['updateSkill']>>
    >();
    const api = createFakeApi();
    api.updateSkill.mockReturnValueOnce(save.promise);
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: '保存后再删除' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    fireEvent.click(screen.getByRole('button', { name: '管理分类' }));
    expect(screen.queryByRole('dialog', { name: '管理分类' })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      '请等待当前技能修改完成',
    );
    expect(api.deleteCategory).not.toHaveBeenCalled();

    await act(async () => {
      save.resolve({
        skill: makeClientSkill({ note: '保存后再删除' }),
        userState: {
          skillId: 'pm-make',
          favorite: true,
          categoryId: 'product',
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

    fireEvent.click(screen.getByRole('button', { name: '管理分类' }));
    const dialog = screen.getByRole('dialog', { name: '管理分类' });
    fireEvent.click(within(dialog).getByRole('button', { name: '删除 产品策划' }));
    fireEvent.click(
      within(dialog).getByRole('button', { name: '确认删除 产品策划' }),
    );
    await waitFor(() => expect(api.deleteCategory).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('combobox', { name: '分类' })).toHaveValue('');
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue(
      '保存后再删除',
    );
  });

  it('blocks category management while a favorite mutation is pending', async () => {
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
    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));

    fireEvent.click(screen.getByRole('button', { name: '管理分类' }));
    expect(screen.queryByRole('dialog', { name: '管理分类' })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      '请等待当前技能修改完成',
    );

    await act(async () => {
      favorite.reject(new ApiError('WRITE_FAILED', '收藏失败', 500));
      await favorite.promise.catch(() => undefined);
    });
  });

  it('creates, renames, and reorders trimmed category names', async () => {
    const design = makeClientCategory({ id: 'design', name: '设计' });
    const api = createFakeApi(
      makeClientInventory({
        categories: [makeClientCategory(), design],
      }),
    );
    render(<App api={api} />);
    await screen.findByRole('option', { name: 'PM Make' });

    fireEvent.click(screen.getByRole('button', { name: '管理分类' }));
    const dialog = screen.getByRole('dialog', { name: '管理分类' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '新分类名称' }), {
      target: { value: '  调研  ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '新建分类' }));
    await waitFor(() => expect(api.createCategory).toHaveBeenCalledWith('调研'));
    expect(within(dialog).getByText('调研')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '编辑 产品策划' }));
    fireEvent.change(
      within(dialog).getByRole('textbox', { name: '分类名称 产品策划' }),
      { target: { value: '  产品工作  ' } },
    );
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() =>
      expect(api.renameCategory).toHaveBeenCalledWith('product', '产品工作'),
    );
    expect(within(dialog).getByText('产品工作')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '下移 产品工作' }));
    await waitFor(() =>
      expect(api.reorderCategories).toHaveBeenCalledWith([
        'design',
        'product',
        'category-1',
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
    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '管理分类' }));
    const dialog = screen.getByRole('dialog', { name: '管理分类' });

    fireEvent.click(within(dialog).getByRole('button', { name: '删除 产品策划' }));
    expect(dialog).toHaveTextContent(
      '删除“产品策划”后，1 个技能将移至“未分类”。',
    );
    expect(api.deleteCategory).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole('button', { name: '确认删除 产品策划' }),
    );

    await waitFor(() =>
      expect(api.deleteCategory).toHaveBeenCalledWith('product', {
        confirm: true,
      }),
    );
    expect(screen.getByRole('button', { name: '未分类，2 项' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '分类' })).toHaveValue('');
    expect(screen.getByRole('textbox', { name: '备注' })).toHaveValue('PRD 前使用');
    expect(screen.getByRole('button', { name: '取消收藏 PM Make' })).toBeInTheDocument();
  });

  it('uses the complete inventory for delete counts even when results are filtered', async () => {
    render(<App api={createFakeApi()} />);
    await screen.findByRole('option', { name: 'PM Make' });
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索技能' }), {
      target: { value: 'Skill Review' },
    });
    expect(screen.queryByRole('option', { name: 'PM Make' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '管理分类' }));
    const dialog = screen.getByRole('dialog', { name: '管理分类' });
    fireEvent.click(within(dialog).getByRole('button', { name: '删除 产品策划' }));
    expect(dialog).toHaveTextContent(
      '删除“产品策划”后，1 个技能将移至“未分类”。',
    );
  });

  it('keeps delete confirmation and reports a failed mutation for retry', async () => {
    const api = createFakeApi();
    api.deleteCategory.mockRejectedValueOnce(
      new ApiError('WRITE_FAILED', '无法删除分类', 500),
    );
    render(<App api={api} />);
    await screen.findByRole('option', { name: 'PM Make' });
    fireEvent.click(screen.getByRole('button', { name: '管理分类' }));
    const dialog = screen.getByRole('dialog', { name: '管理分类' });
    fireEvent.click(within(dialog).getByRole('button', { name: '删除 产品策划' }));
    fireEvent.click(
      within(dialog).getByRole('button', { name: '确认删除 产品策划' }),
    );

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      '无法删除分类',
    );
    expect(
      within(dialog).getByRole('button', { name: '确认删除 产品策划' }),
    ).toBeEnabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: '管理分类' })).toBeInTheDocument();
  });

  it('traps focus, closes with Escape, and restores the opener focus', async () => {
    render(<App api={createFakeApi()} />);
    await screen.findByRole('option', { name: 'PM Make' });
    const opener = screen.getByRole('button', { name: '管理分类' });
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: '管理分类' });
    const buttons = within(dialog).getAllByRole('button');
    const first = buttons[0]!;
    const last = buttons.at(-1)!;

    last.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(first).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '管理分类' })).not.toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());
  });
});

describe('edit lifecycle guards', () => {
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
            categoryId: null,
            note: '',
          }),
        ],
      }),
    );
    api.updateSkill.mockReturnValueOnce(favorite.promise);
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));
    fireEvent.click(screen.getByRole('option', { name: 'Skill Review' }));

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
    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注' }), {
      target: { value: '待保存' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    fireEvent.click(screen.getByRole('option', { name: 'Skill Review' }));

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
          makeClientSkill({ favorite: false, categoryId: null, note: '' }),
        ],
      }),
    );
    api.updateSkill.mockReturnValueOnce(favorite.promise);
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));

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
          categoryId: null,
          note: '',
        }),
        userState: {
          skillId: 'pm-make',
          favorite: true,
          categoryId: null,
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
            categoryId: null,
          }),
        ],
      }),
    );
    const { rerender } = render(<App api={firstApi} />);
    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));

    rerender(<App api={currentApi} />);
    expect(await screen.findByRole('option', { name: 'Current API Skill' })).toBeInTheDocument();
    await act(async () => {
      stale.resolve({
        skill: makeClientSkill({ favorite: true }),
        userState: {
          skillId: 'pm-make',
          favorite: true,
          categoryId: 'product',
          note: 'PRD 前使用',
          updatedAt: '2026-08-07T00:00:00.000Z',
          firstSeenAt: '2026-08-07T00:00:00.000Z',
          lastSeenAt: '2026-08-07T00:00:00.000Z',
          missingSince: null,
        },
      });
      await stale.promise;
    });
    expect(screen.getByRole('option', { name: 'Current API Skill' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(screen.queryByText('PM Make')).not.toBeInTheDocument();
  });

  it('ignores a pending category mutation after replacing the API', async () => {
    const stale = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['createCategory']>>
    >();
    const firstApi = createFakeApi();
    firstApi.createCategory.mockReturnValueOnce(stale.promise);
    const currentApi = createFakeApi(
      makeClientInventory({
        categories: [makeClientCategory({ id: 'current', name: '当前分类' })],
        skills: makeClientInventory().skills.map((skill) => ({
          ...skill,
          categoryId: null,
        })),
      }),
    );
    const { rerender } = render(<App api={firstApi} />);
    await screen.findByRole('option', { name: 'PM Make' });
    fireEvent.click(screen.getByRole('button', { name: '管理分类' }));
    fireEvent.change(screen.getByRole('textbox', { name: '新分类名称' }), {
      target: { value: '旧分类' },
    });
    fireEvent.click(screen.getByRole('button', { name: '新建分类' }));

    rerender(<App api={currentApi} />);
    expect(await screen.findByRole('button', { name: '当前分类，0 项' })).toBeInTheDocument();
    await act(async () => {
      stale.resolve({
        category: makeClientCategory({ id: 'stale', name: '旧分类' }),
      });
      await stale.promise;
    });
    expect(screen.getByRole('button', { name: '当前分类，0 项' })).toBeInTheDocument();
    expect(screen.queryByText('旧分类')).not.toBeInTheDocument();
  });

  it('does not update state after unmounting with a pending mutation', async () => {
    const stale = deferred<
      Awaited<ReturnType<ReturnType<typeof createFakeApi>['updateSkill']>>
    >();
    const api = createFakeApi(
      makeClientInventory({ skills: [makeClientSkill({ favorite: false })] }),
    );
    api.updateSkill.mockReturnValueOnce(stale.promise);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { unmount } = render(<App api={api} />);
    fireEvent.click(await screen.findByRole('option', { name: 'PM Make' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏 PM Make' }));
    unmount();

    await act(async () => {
      stale.resolve({
        skill: makeClientSkill({ favorite: true }),
        userState: {
          skillId: 'pm-make',
          favorite: true,
          categoryId: 'product',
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
