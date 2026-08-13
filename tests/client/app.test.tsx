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
import {
  ApiError,
  createBrowserApi,
} from '../../src/client/api.js';
import { PREFERENCES_KEY } from '../../src/client/inventory.js';
import {
  createFakeApi,
  deferred,
  makeClientInventory,
  makeClientSkill,
  makeClientTag,
} from '../helpers/client-fakes.js';

describe('App inventory', () => {
  it('renders a lazy usage ranking table with exact proportional bars', async () => {
    const api = createFakeApi();
    render(<App api={api} />);
    await screen.findByText('PM Make');

    expect(api.getUsage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '使用排名，2 项' }));

    expect(await screen.findByRole('table', { name: '近 90 天 Skill 使用排名' })).toBeInTheDocument();
    const rows = screen.getAllByRole('row');
    expect(rows[1]).toHaveTextContent('PM Make');
    expect(within(rows[1]!).getByText('把粗略产品想法整理成清晰方案。')).toBeInTheDocument();
    expect(within(rows[1]!).queryByText('pm-make', { exact: true })).not.toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('12 次');
    expect(rows[2]).toHaveTextContent('Skill Review');
    expect(rows[2]).toHaveTextContent('0 次');
    expect(rows[2]).toHaveTextContent('未使用');
    expect(screen.getByRole('img', { name: 'PM Make，近 90 天使用 12 次' })).toHaveStyle({ '--usage-width': '100%' });
    expect(api.getUsage).toHaveBeenCalledTimes(1);
  });

  it('renders counts and searchable content in both grid and list views', async () => {
    render(<App api={createFakeApi(makeClientInventory())} />);

    expect(await screen.findByText('PM Make')).toBeInTheDocument();
    expect(screen.getByText('把粗略产品想法整理成清晰方案。')).toBeInTheDocument();
    expect(screen.getByText('先明确目标用户、场景和成功标准。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部技能，2 项' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '产品设计，1 项' })).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索技能' }), {
      target: { value: 'prd 前使用' },
    });
    expect(screen.getByText('PM Make')).toBeInTheDocument();
    expect(screen.queryByText('Skill Review')).not.toBeInTheDocument();

    const viewControls = screen.getByRole('group', { name: '视图方式' });
    fireEvent.click(within(viewControls).getByRole('button', { name: '列表视图' }));
    expect(within(viewControls).getByRole('button', { name: '列表视图' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('PM Make')).toBeInTheDocument();
    expect(screen.getByTestId('inventory-results')).toHaveClass('skill-list');
  });

  it('combines scope, multi-tag, source, and health controls accessibly', async () => {
    render(<App api={createFakeApi()} />);
    await screen.findByText('PM Make');

    expect(screen.getByRole('button', { name: '收藏，1 项' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '无标签，0 项' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '无标签，0 项' }));
    expect(screen.getByText('没有符合条件的技能')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '全部技能，2 项' }));

    fireEvent.click(screen.getByRole('button', { name: '收藏，1 项' }));
    expect(screen.getByText('PM Make')).toBeInTheDocument();
    expect(screen.queryByText('Skill Review')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '全部技能，2 项' }));
    fireEvent.change(screen.getByRole('combobox', { name: '工具栏来源筛选' }), {
      target: { value: 'agents' },
    });
    expect(screen.queryByText('PM Make')).not.toBeInTheDocument();
    expect(screen.getByText('Skill Review')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: '工具栏来源筛选' }), {
      target: { value: 'all' },
    });
    expect(screen.getByText('PM Make')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '常用，2 项' }));
    expect(screen.getByText('PM Make')).toBeInTheDocument();
    expect(screen.getByText('Skill Review')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '常用，2 项' }));
    expect(screen.getByText('PM Make')).toBeInTheDocument();
    expect(screen.getByText('Skill Review')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('checkbox', { name: '加入组合筛选 产品设计' }),
    );
    fireEvent.click(
      screen.getByRole('checkbox', { name: '加入组合筛选 常用' }),
    );
    expect(screen.getByText('PM Make')).toBeInTheDocument();
    expect(screen.queryByText('Skill Review')).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('checkbox', { name: '移出组合筛选 产品设计' }),
    );
    fireEvent.click(
      screen.getByRole('checkbox', { name: '移出组合筛选 常用' }),
    );

    const healthFilters = screen.getByRole('group', { name: '状态筛选' });
    fireEvent.click(within(healthFilters).getByRole('button', { name: '有警告，1 项' }));
    expect(screen.queryByText('PM Make')).not.toBeInTheDocument();
    expect(screen.getByText('Skill Review')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '工具栏来源筛选' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '工具栏状态筛选' })).toBeInTheDocument();
  });

  it('clears a multi-tag filter when switching to chips and persists the mode', async () => {
    const api = createFakeApi();
    render(<App api={api} />);
    await screen.findByText('PM Make');

    fireEvent.click(
      screen.getByRole('checkbox', { name: '加入组合筛选 产品设计' }),
    );
    fireEvent.click(
      screen.getByRole('checkbox', { name: '加入组合筛选 常用' }),
    );
    expect(screen.getByText('PM Make')).toBeInTheDocument();
    expect(screen.queryByText('Skill Review')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '标签样式' }));

    expect(screen.getByText('PM Make')).toBeInTheDocument();
    expect(screen.getByText('Skill Review')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标签样式' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await waitFor(() =>
      expect(JSON.parse(window.localStorage.getItem(PREFERENCES_KEY) ?? '{}')).toMatchObject({
        tagDisplay: 'chips',
        selectedTagIds: [],
      }),
    );
    expect(api.getInventory).toHaveBeenCalledTimes(1);
  });

  it('hydrates chips mode with multiple persisted tags as an empty selection', async () => {
    window.localStorage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({
        version: 2,
        view: 'grid',
        tagDisplay: 'chips',
        source: null,
        health: [],
        scope: 'all',
        selectedTagIds: ['builtin:product-design', 'custom:frequent'],
      }),
    );
    render(<App api={createFakeApi()} />);

    expect(await screen.findByText('PM Make')).toBeInTheDocument();
    expect(screen.getByText('Skill Review')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标签样式' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    for (const chip of document.querySelectorAll('.tag-filter-chip')) {
      expect(chip).toHaveAttribute('aria-pressed', 'false');
    }
    await waitFor(() =>
      expect(JSON.parse(window.localStorage.getItem(PREFERENCES_KEY) ?? '{}')).toMatchObject({
        tagDisplay: 'chips',
        selectedTagIds: [],
      }),
    );
  });

  it('keeps one tag across modes and makes chip selection exclusive and clearable', async () => {
    const api = createFakeApi();
    render(<App api={api} />);
    await screen.findByText('PM Make');

    fireEvent.click(screen.getByRole('button', { name: '产品设计，1 项' }));
    fireEvent.click(screen.getByRole('button', { name: '标签样式' }));
    expect(screen.getByRole('button', { name: '产品设计，1 项' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.queryByText('Skill Review')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '技能开发，1 项' }));
    expect(screen.getByRole('button', { name: '产品设计，1 项' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: '技能开发，1 项' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.queryByText('PM Make')).not.toBeInTheDocument();
    expect(screen.getByText('Skill Review')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '技能开发，1 项' }));
    expect(screen.getByRole('button', { name: '技能开发，1 项' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByText('PM Make')).toBeInTheDocument();
    expect(screen.getByText('Skill Review')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '产品设计，1 项' }));
    fireEvent.click(screen.getByRole('button', { name: '列表样式' }));
    expect(
      screen.getByRole('checkbox', { name: '移出组合筛选 产品设计' }),
    ).toBeChecked();
    expect(screen.queryByText('Skill Review')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(JSON.parse(window.localStorage.getItem(PREFERENCES_KEY) ?? '{}')).toMatchObject({
        tagDisplay: 'list',
        selectedTagIds: ['builtin:product-design'],
      }),
    );
    expect(api.getInventory).toHaveBeenCalledTimes(1);
  });

  it('keeps catalog counts stable while filters change visible results', async () => {
    const source = (
      kind: 'codex' | 'agents' | 'cc-switch' | 'plugin' | 'custom',
    ) => ({
      kind,
      root: `/safe/${kind}`,
      path: `/safe/${kind}/skill/SKILL.md`,
      healthy: true,
      warnings: [],
    });
    const productTag = makeClientTag({ id: 'product', name: '产品' });
    const researchTag = makeClientTag({ id: 'research', name: '研究' });
    const operationsTag = makeClientTag({ id: 'operations', name: '运维' });
    const inventory = makeClientInventory({
      tags: [productTag, researchTag, operationsTag],
      skills: [
        makeClientSkill({
          id: 'product-research',
          canonicalName: 'product-research',
          title: 'Product Research',
          favorite: true,
          tagIds: ['product', 'research'],
          sources: [source('codex'), source('plugin')],
        }),
        makeClientSkill({
          id: 'codex-notes',
          canonicalName: 'codex-notes',
          title: 'Codex Notes',
          favorite: false,
          tagIds: ['product'],
          sources: [source('codex')],
          warnings: ['需要检查'],
        }),
        makeClientSkill({
          id: 'agent-review',
          canonicalName: 'agent-review',
          title: 'Agent Review',
          favorite: true,
          tagIds: ['research'],
          sources: [source('agents')],
        }),
        makeClientSkill({
          id: 'switch-custom',
          canonicalName: 'switch-custom',
          title: 'Switch Custom',
          favorite: false,
          tagIds: [],
          sources: [source('cc-switch'), source('custom')],
          warnings: ['需要检查'],
        }),
        makeClientSkill({
          id: 'plugin-custom',
          canonicalName: 'plugin-custom',
          title: 'Plugin Custom',
          favorite: false,
          tagIds: ['operations'],
          sources: [source('plugin'), source('custom')],
        }),
      ],
    });
    render(<App api={createFakeApi(inventory)} />);
    await screen.findByText('Product Research');

    const navigation = screen.getByRole('navigation', { name: '技能库' });
    const sourceSelect = screen.getByRole('combobox', {
      name: '工具栏来源筛选',
    });
    const initialNavigationLabels = within(navigation)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'));
    const initialSourceOptions = within(sourceSelect)
      .getAllByRole('option')
      .map((option) => option.textContent);
    const expectStableCounts = (): void => {
      expect(
        within(navigation)
          .getAllByRole('button')
          .map((button) => button.getAttribute('aria-label')),
      ).toEqual(initialNavigationLabels);
      expect(
        within(sourceSelect)
          .getAllByRole('option')
          .map((option) => option.textContent),
      ).toEqual(initialSourceOptions);
    };
    const expectResultCount = (count: number): void => {
      expect(
        within(screen.getByTestId('inventory-results')).getAllByRole('button'),
      ).toHaveLength(count);
    };

    expect(initialNavigationLabels).toEqual([
      '全部技能，5 项',
      '收藏，2 项',
      '使用排名，5 项',
      '无标签，1 项',
      '列表样式',
      '标签样式',
      '产品，2 项',
      '研究，2 项',
      '运维，1 项',
      '正常，3 项',
      '有警告，2 项',
    ]);
    expect.soft(initialSourceOptions).toEqual([
      '全部来源（5）',
      'Codex（2）',
      'Agents（1）',
      'CC Switch（1）',
      '插件（2）',
      '自定义（2）',
    ]);
    expectResultCount(5);

    fireEvent.click(screen.getByRole('button', { name: '产品，2 项' }));
    expectResultCount(2);
    expectStableCounts();
    fireEvent.click(screen.getByRole('button', { name: '产品，2 项' }));

    fireEvent.change(sourceSelect, { target: { value: 'plugin' } });
    expectResultCount(2);
    expectStableCounts();
    fireEvent.change(sourceSelect, { target: { value: 'all' } });

    fireEvent.click(screen.getByRole('button', { name: '有警告，2 项' }));
    expectResultCount(2);
    expectStableCounts();
    fireEvent.click(screen.getByRole('button', { name: '有警告，2 项' }));

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索技能' }), {
      target: { value: 'Agent Review' },
    });
    expectResultCount(1);
    expectStableCounts();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索技能' }), {
      target: { value: '' },
    });

    fireEvent.click(screen.getByRole('button', { name: '收藏，2 项' }));
    expectResultCount(2);
    expectStableCounts();
  });

  it('hides grid sources while keeping list sources, states, and compact scan warnings', async () => {
    const inventory = makeClientInventory({
      scan: {
        ...makeClientInventory().scan,
        warnings: ['agents root /safe/agents: 根目录不可用'],
        roots: [
          makeClientInventory().scan.roots[0]!,
          {
            ...makeClientInventory().scan.roots[1]!,
            healthy: false,
            warnings: ['根目录不可用'],
          },
        ],
      },
    });
    render(<App api={createFakeApi(inventory)} />);

    await screen.findByText('PM Make');
    const results = screen.getByTestId('inventory-results');
    expect(within(results).queryByText('Codex')).not.toBeInTheDocument();
    expect(within(results).queryByText('Agents')).not.toBeInTheDocument();
    expect(screen.getByLabelText('PM Make 已收藏')).toBeInTheDocument();
    expect(screen.getByLabelText('Skill Review 有警告')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '列表视图' }));
    const listResults = screen.getByTestId('inventory-results');
    expect(within(listResults).getByText('Codex')).toBeInTheDocument();
    expect(within(listResults).getByText('Agents')).toBeInTheDocument();
    expect(screen.getByText('2 个来源 · 2 个技能 · 1 个扫描提示')).toBeInTheDocument();
    expect(screen.queryByText('根目录不可用')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '扫描提示，1 项' }));
    expect(screen.getByText('根目录不可用')).toBeInTheDocument();
  });

  it('groups escaped symlink diagnostics without showing raw scanner text', async () => {
    const escapedLink =
      'PM-Make: symlink resolves outside the configured root; skipped escaped link.';
    const base = makeClientInventory();
    const inventory = makeClientInventory({
      scan: {
        ...base.scan,
        warnings: [`codex root /safe/codex: ${escapedLink}`],
        roots: [
          {
            ...base.scan.roots[0]!,
            healthy: false,
            warnings: [escapedLink],
          },
          base.scan.roots[1]!,
        ],
      },
    });
    render(<App api={createFakeApi(inventory)} />);

    await screen.findByText('PM Make');
    expect(screen.getByText('2 个来源 · 2 个技能 · 1 个扫描提示')).toBeInTheDocument();
    expect(screen.queryByText(escapedLink)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '扫描提示，1 项' }));
    expect(
      screen.getByText(
        '已安全跳过 1 个指向其他目录的快捷链接，对应 Skill 会从实际安装位置读取。',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(escapedLink)).not.toBeInTheDocument();
  });

  it.each([
    {
      label: 'scan-level warning',
      scanWarnings: ['扫描配置有变化'],
      rootWarnings: [] as string[],
      expectedCount: 1,
    },
    {
      label: 'multiple warnings on one root',
      scanWarnings: [] as string[],
      rootWarnings: ['目录不可读', '元数据不完整'],
      expectedCount: 2,
    },
  ])('counts every warning entry for $label', async ({
    scanWarnings,
    rootWarnings,
    expectedCount,
  }) => {
    const base = makeClientInventory();
    const inventory = makeClientInventory({
      scan: {
        ...base.scan,
        warnings: scanWarnings,
        roots: [
          {
            ...base.scan.roots[0]!,
            healthy: rootWarnings.length === 0,
            warnings: rootWarnings,
          },
          base.scan.roots[1]!,
        ],
      },
    });
    render(<App api={createFakeApi(inventory)} />);

    await screen.findByText('PM Make');
    expect(
      screen.getByText(
        `2 个来源 · 2 个技能 · ${expectedCount} 个扫描提示`,
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: `扫描提示，${expectedCount} 项` }),
    );
    for (const warning of [...scanWarnings, ...rootWarnings]) {
      expect(screen.getByText(warning)).toBeInTheDocument();
    }
  });

  it('uses safe defaults when saved UI preferences are invalid', async () => {
    window.localStorage.setItem(PREFERENCES_KEY, '{invalid');
    render(<App api={createFakeApi()} />);

    await screen.findByText('PM Make');
    expect(screen.getByRole('button', { name: '网格视图' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('inventory-results')).toHaveClass('skill-grid');
  });

  it('removes missing persisted tags without resetting scope or source', async () => {
    window.localStorage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({
        version: 2,
        view: 'grid',
        source: 'agents',
        health: [],
        scope: 'favorites',
        selectedTagIds: ['deleted-tag', 'custom:frequent'],
      }),
    );
    render(<App api={createFakeApi()} />);

    expect(await screen.findByText('没有符合条件的技能')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收藏，1 项' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('combobox', { name: '工具栏来源筛选' })).toHaveValue(
      'agents',
    );
    await waitFor(() =>
      expect(JSON.parse(window.localStorage.getItem(PREFERENCES_KEY) ?? '{}')).toMatchObject({
        scope: 'favorites',
        source: 'agents',
        selectedTagIds: ['custom:frequent'],
      }),
    );
  });

  it('removes invalid selected tags after a rescan without resetting scope', async () => {
    const api = createFakeApi();
    const rescanned = makeClientInventory({
      tags: [],
      skills: makeClientInventory().skills.map((skill) => ({
        ...skill,
        tagIds: [],
      })),
    });
    api.rescan.mockResolvedValueOnce(rescanned);
    render(<App api={api} />);
    await screen.findByText('PM Make');

    fireEvent.click(screen.getByRole('button', { name: '产品设计，1 项' }));
    expect(screen.queryByText('Skill Review')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重新扫描' }));

    expect(await screen.findByText('Skill Review')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部技能，2 项' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await waitFor(() =>
      expect(JSON.parse(window.localStorage.getItem(PREFERENCES_KEY) ?? '{}')).toMatchObject({
        scope: 'all',
        selectedTagIds: [],
      }),
    );
  });
});

describe('App operational states', () => {
  it('announces loading, then shows an empty inventory state', async () => {
    const pending = deferred<ReturnType<typeof makeClientInventory>>();
    const api = createFakeApi();
    api.getInventory.mockReturnValueOnce(pending.promise);
    render(<App api={api} />);

    expect(screen.getByText('正在载入技能…')).toHaveAttribute('aria-live', 'polite');
    pending.resolve(makeClientInventory({ skills: [] }));
    expect(await screen.findByText('尚未发现技能')).toBeInTheDocument();
  });

  it('shows a load error and retries without remounting the manager', async () => {
    const api = createFakeApi();
    api.getInventory
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(makeClientInventory());
    render(<App api={api} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('无法载入技能清单');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('PM Make')).toBeInTheDocument();
    expect(api.getInventory).toHaveBeenCalledTimes(2);
  });

  it('deduplicates rescans and preserves the current inventory on failure', async () => {
    const pending = deferred<ReturnType<typeof makeClientInventory>>();
    const api = createFakeApi();
    api.rescan.mockReturnValueOnce(pending.promise);
    render(<App api={api} />);
    await screen.findByText('PM Make');

    const scanButton = screen.getByRole('button', { name: '重新扫描' });
    fireEvent.click(scanButton);
    fireEvent.click(scanButton);
    expect(api.rescan).toHaveBeenCalledTimes(1);
    expect(scanButton).toBeDisabled();
    expect(screen.getByText('PM Make')).toBeInTheDocument();

    pending.reject(new Error('scan failed'));
    expect(await screen.findByRole('alert')).toHaveTextContent('重新扫描失败');
    expect(screen.getByText('PM Make')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新扫描' })).toBeEnabled();
  });

  it('refreshes inventory and announces a successful rescan', async () => {
    const api = createFakeApi();
    api.rescan.mockResolvedValueOnce(
      makeClientInventory({
        skills: [
          ...makeClientInventory().skills,
          makeClientSkill({ id: 'new-skill', title: 'New Skill' }),
        ],
      }),
    );
    render(<App api={api} />);
    await screen.findByText('PM Make');

    fireEvent.click(screen.getByRole('button', { name: '重新扫描' }));
    expect(await screen.findByText('New Skill')).toBeInTheDocument();
    expect(screen.getByText('扫描完成，共 3 个技能')).toHaveAttribute(
      'aria-live',
      'polite',
    );
  });

  it('ignores a retry result from a replaced API', async () => {
    const staleRetry = deferred<ReturnType<typeof makeClientInventory>>();
    const firstApi = createFakeApi();
    firstApi.getInventory
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(staleRetry.promise);
    const currentInventory = makeClientInventory({
      skills: [
        makeClientSkill({
          id: 'current-api',
          title: 'Current API Skill',
          tagIds: [],
        }),
      ],
    });
    const currentApi = createFakeApi(currentInventory);
    const { rerender } = render(<App api={firstApi} />);

    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    rerender(<App api={currentApi} />);
    expect(await screen.findByText('Current API Skill')).toBeInTheDocument();

    await act(async () => {
      staleRetry.resolve(
        makeClientInventory({
          skills: [makeClientSkill({ id: 'stale-retry', title: 'Stale Retry Skill' })],
        }),
      );
      await staleRetry.promise;
    });
    expect(screen.getByText('Current API Skill')).toBeInTheDocument();
    expect(screen.queryByText('Stale Retry Skill')).not.toBeInTheDocument();
  });

  it('ignores a rescan result from a replaced API and resets pending state', async () => {
    const staleRescan = deferred<ReturnType<typeof makeClientInventory>>();
    const firstApi = createFakeApi();
    firstApi.rescan.mockReturnValueOnce(staleRescan.promise);
    const currentInventory = makeClientInventory({
      skills: [
        makeClientSkill({
          id: 'current-api',
          title: 'Current API Skill',
          tagIds: [],
        }),
      ],
    });
    const currentApi = createFakeApi(currentInventory);
    const { rerender } = render(<App api={firstApi} />);
    await screen.findByText('PM Make');

    fireEvent.click(screen.getByRole('button', { name: '重新扫描' }));
    rerender(<App api={currentApi} />);
    expect(await screen.findByText('Current API Skill')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新扫描' })).toBeEnabled();

    await act(async () => {
      staleRescan.resolve(
        makeClientInventory({
          skills: [makeClientSkill({ id: 'stale-rescan', title: 'Stale Rescan Skill' })],
        }),
      );
      await staleRescan.promise;
    });
    expect(screen.getByText('Current API Skill')).toBeInTheDocument();
    expect(screen.queryByText('Stale Rescan Skill')).not.toBeInTheDocument();
    expect(screen.queryByText(/扫描完成/)).not.toBeInTheDocument();
  });

  it('clears stale inventory while a replacement API is loading', async () => {
    const replacementLoad = deferred<ReturnType<typeof makeClientInventory>>();
    const firstApi = createFakeApi();
    const replacementInventory = makeClientInventory({
      skills: [
        makeClientSkill({
          id: 'current-api',
          canonicalName: 'current-api',
          title: 'Current API Skill',
          favorite: false,
          tagIds: [],
          note: '',
        }),
      ],
    });
    const secondApi = createFakeApi(replacementInventory);
    secondApi.getInventory.mockReturnValueOnce(replacementLoad.promise);
    const { rerender } = render(<App api={firstApi} />);
    const staleSkillButton = await screen.findByRole('button', {
      name: 'PM Make',
    });
    const staleTagManager = screen.getByRole('button', { name: '管理标签' });

    rerender(<App api={secondApi} />);
    fireEvent.click(staleSkillButton);
    const staleFavorite = screen.queryByRole('button', {
      name: '取消收藏 PM Make',
    });
    if (staleFavorite !== null) fireEvent.click(staleFavorite);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(staleTagManager);
    const staleDialog = screen.queryByRole('dialog', { name: '管理标签' });
    if (staleDialog !== null) {
      fireEvent.change(
        within(staleDialog).getByRole('textbox', { name: '新标签名称' }),
        { target: { value: '不应创建' } },
      );
      fireEvent.click(
        within(staleDialog).getByRole('button', { name: '新建标签' }),
      );
    }

    expect(screen.getByText('正在载入技能…')).toBeInTheDocument();
    expect(screen.queryByText('PM Make')).not.toBeInTheDocument();
    expect(secondApi.updateSkill).not.toHaveBeenCalled();
    expect(secondApi.createTag).not.toHaveBeenCalled();

    await act(async () => {
      replacementLoad.resolve(replacementInventory);
      await replacementLoad.promise;
    });
    expect(screen.queryByText('PM Make')).not.toBeInTheDocument();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Current API Skill' }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: '收藏 Current API Skill' }),
    );
    await waitFor(() =>
      expect(secondApi.updateSkill).toHaveBeenCalledWith('current-api', {
        favorite: true,
      }),
    );
  });
});

describe('browser API', () => {
  const response = (body: unknown, ok = true, status = 200): Response =>
    ({ ok, status, json: async () => body }) as Response;

  it('reads the bootstrap token and sends it for every mutation', async () => {
    const bootstrap = document.createElement('script');
    bootstrap.id = 'skill-manager-bootstrap';
    bootstrap.type = 'application/json';
    bootstrap.textContent = JSON.stringify({ token: 'secret-token' });
    document.head.append(bootstrap);
    const inventory = makeClientInventory();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response(inventory))
      .mockResolvedValueOnce(response({ inventory }))
      .mockResolvedValue(response({}));
    vi.stubGlobal('fetch', fetchMock);

    const api = createBrowserApi(document);
    await api.getInventory();
    await api.rescan();
    await api.updateSkill('pm/make', { favorite: true });
    await api.createTag('产品');
    await api.renameTag('tag/1', '产品工作');
    await api.reorderTags(['tag/2', 'tag/1']);
    await api.deleteTag('tag/1', { confirm: true });

    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/inventory', {
      headers: { Accept: 'application/json' },
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/scan', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'x-skill-manager-token': 'secret-token',
      },
      body: '{}',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(3, '/api/skills/pm%2Fmake', {
      method: 'PATCH',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'x-skill-manager-token': 'secret-token',
      },
      body: JSON.stringify({ favorite: true }),
    });
    expect(fetchMock).toHaveBeenNthCalledWith(4, '/api/tags', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'x-skill-manager-token': 'secret-token',
      },
      body: JSON.stringify({ name: '产品' }),
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      5,
      '/api/tags/tag%2F1',
      {
        method: 'PATCH',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'x-skill-manager-token': 'secret-token',
        },
        body: JSON.stringify({ name: '产品工作' }),
      },
    );
    expect(fetchMock).toHaveBeenNthCalledWith(6, '/api/tags/order', {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'x-skill-manager-token': 'secret-token',
      },
      body: JSON.stringify({
        orderedTagIds: ['tag/2', 'tag/1'],
      }),
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      7,
      '/api/tags/tag%2F1',
      {
        method: 'DELETE',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'x-skill-manager-token': 'secret-token',
        },
        body: JSON.stringify({ confirm: true }),
      },
    );
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain('localStorage');
  });

  it.each([
    [
      `__invalid__:codex:${'a'.repeat(64)}`,
      `/api/skills/__invalid__%3Acodex%3A${'a'.repeat(64)}`,
    ],
    ['pm/make', '/api/skills/pm%2Fmake'],
  ])(
    'encodes the complete skill ID in mutation URLs: %s',
    async (skillId, expectedPath) => {
      const bootstrap = document.createElement('script');
      bootstrap.id = 'skill-manager-bootstrap';
      bootstrap.type = 'application/json';
      bootstrap.textContent = JSON.stringify({ token: 'secret-token' });
      document.head.append(bootstrap);
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response({}));
      vi.stubGlobal('fetch', fetchMock);

      await createBrowserApi(document).updateSkill(skillId, { favorite: true });

      expect(fetchMock).toHaveBeenCalledWith(
        expectedPath,
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ favorite: true }),
        }),
      );
    },
  );

  it('parses stable API failures and retained inventory', async () => {
    const bootstrap = document.createElement('script');
    bootstrap.id = 'skill-manager-bootstrap';
    bootstrap.type = 'application/json';
    bootstrap.textContent = JSON.stringify({ token: 'secret-token' });
    document.head.append(bootstrap);
    const inventory = makeClientInventory();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        response(
          {
            error: { code: 'SCAN_FAILED', message: '扫描失败，已保留上一次成功结果。' },
            inventory,
          },
          false,
          503,
        ),
      ),
    );

    try {
      await createBrowserApi(document).rescan();
      expect.fail('Expected rescan to reject.');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({
        code: 'SCAN_FAILED',
        status: 503,
        message: '扫描失败，已保留上一次成功结果。',
        retainedInventory: inventory,
      });
    }
  });
});
