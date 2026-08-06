import path from 'node:path';

import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  assertSourceSnapshotUnchanged,
  snapshotSkillSourceFiles,
  type SourceFileSnapshot,
} from '../../scripts/smoke-scan.js';
import {
  E2E_ROOTS,
  E2E_SCREENSHOT_DIRECTORY,
} from './fixture.js';

const sharedTitle = 'Shared Workflow Studio';
const longTitle =
  'Layout Verification Title With A Very Long Name That Must Truncate Without Moving Controls';

const expectNonblankLayout = async (page: Page): Promise<void> => {
  const state = await page.evaluate(() => ({
    bodyText: document.body.innerText.trim().length,
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  expect(state.bodyText).toBeGreaterThan(100);
  expect(state.scrollWidth).toBeLessThanOrEqual(state.clientWidth);
};

const expectVisibleBox = async (locator: Locator): Promise<void> => {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(0);
  expect(box!.height).toBeGreaterThan(0);
};

const boxesOverlap = (
  left: { x: number; y: number; width: number; height: number },
  right: { x: number; y: number; width: number; height: number },
): boolean =>
  left.x < right.x + right.width &&
  left.x + left.width > right.x &&
  left.y < right.y + right.height &&
  left.y + left.height > right.y;

const expectNoOverlap = async (left: Locator, right: Locator): Promise<void> => {
  const [leftBox, rightBox] = await Promise.all([
    left.boundingBox(),
    right.boundingBox(),
  ]);
  expect(leftBox).not.toBeNull();
  expect(rightBox).not.toBeNull();
  expect(boxesOverlap(leftBox!, rightBox!)).toBe(false);
};

const expectBoxWithin = async (
  inner: Locator,
  outer: Locator,
  viewport: { width: number; height: number },
): Promise<void> => {
  const [innerBox, outerBox] = await Promise.all([
    inner.boundingBox(),
    outer.boundingBox(),
  ]);
  expect(innerBox).not.toBeNull();
  expect(outerBox).not.toBeNull();
  expect(innerBox!.x).toBeGreaterThanOrEqual(outerBox!.x - 1);
  expect(innerBox!.y).toBeGreaterThanOrEqual(outerBox!.y - 1);
  expect(innerBox!.x + innerBox!.width).toBeLessThanOrEqual(
    outerBox!.x + outerBox!.width + 1,
  );
  expect(innerBox!.y + innerBox!.height).toBeLessThanOrEqual(
    outerBox!.y + outerBox!.height + 1,
  );
  expect(innerBox!.x).toBeGreaterThanOrEqual(0);
  expect(innerBox!.y).toBeGreaterThanOrEqual(0);
  expect(innerBox!.x + innerBox!.width).toBeLessThanOrEqual(viewport.width);
  expect(innerBox!.y + innerBox!.height).toBeLessThanOrEqual(viewport.height);
};

const expectLongListRowLayout = async (
  page: Page,
  viewport: { width: number; height: number },
): Promise<void> => {
  await page.setViewportSize(viewport);
  const search = page.getByRole('searchbox', { name: '搜索技能' });
  await search.fill('longest-prompt-search');
  const rowButton = page.getByRole('button', { name: longTitle, exact: true });
  const row = page.locator('.skill-row').filter({ has: rowButton });
  await expect(row).toHaveCount(1);
  await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await expectVisibleBox(row);
  await expectBoxWithin(row, row, viewport);
  await expectNonblankLayout(page);

  const fields = [
    row.locator('.source-badges'),
    row.locator('h2'),
    row.locator('.skill-description'),
    row.locator('.prompt-preview'),
    row.locator('.skill-state-icons'),
  ];
  for (const field of fields) await expectBoxWithin(field, row, viewport);
  for (let index = 0; index < fields.length; index += 1) {
    for (let other = index + 1; other < fields.length; other += 1) {
      await expectNoOverlap(fields[index]!, fields[other]!);
    }
  }

  const textLayout = await row.evaluate((element) => {
    const title = element.querySelector<HTMLElement>('h2')!;
    const description = element.querySelector<HTMLElement>(
      '.skill-description',
    )!;
    const prompt = element.querySelector<HTMLElement>('.prompt-preview')!;
    return {
      title: {
        clipped: title.scrollWidth > title.clientWidth,
        overflow: getComputedStyle(title).overflow,
        textOverflow: getComputedStyle(title).textOverflow,
        whiteSpace: getComputedStyle(title).whiteSpace,
      },
      description: {
        clipped: description.scrollWidth > description.clientWidth,
        overflow: getComputedStyle(description).overflow,
        textOverflow: getComputedStyle(description).textOverflow,
        whiteSpace: getComputedStyle(description).whiteSpace,
      },
      prompt: {
        clipped: prompt.scrollHeight > prompt.clientHeight,
        overflow: getComputedStyle(prompt).overflow,
        lineClamp: getComputedStyle(prompt).webkitLineClamp,
        wraps: getComputedStyle(prompt).overflowWrap,
      },
    };
  });
  expect(textLayout.title).toEqual({
    clipped: true,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  });
  expect(textLayout.description).toEqual({
    clipped: true,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  });
  expect(textLayout.prompt).toEqual({
    clipped: true,
    overflow: 'hidden',
    lineClamp: '2',
    wraps: 'anywhere',
  });
};

const screenshot = (name: string): string =>
  path.join(E2E_SCREENSHOT_DIRECTORY, name);

test.describe.serial('Skill Manager real browser workflow', () => {
  let sourceBefore: SourceFileSnapshot;

  test.beforeAll(async () => {
    sourceBefore = await snapshotSkillSourceFiles(E2E_ROOTS);
  });

  test.afterAll(async () => {
    const sourceAfter = await snapshotSkillSourceFiles(E2E_ROOTS);
    assertSourceSnapshotUnchanged(sourceBefore, sourceAfter);
  });

  test('loads, filters, edits, persists, copies, and rescans real fixtures', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    await expect(page.getByRole('heading', { name: '技能管理器' })).toBeVisible();
    await expect(page.getByTestId('inventory-results').getByRole('button')).toHaveCount(4);
    await expectNonblankLayout(page);

    const inventory = page.getByRole('region', { name: '技能清单' });
    const sidebar = page.getByRole('navigation', { name: '技能库' });
    await expectVisibleBox(inventory);
    await expectVisibleBox(sidebar);
    await expectNoOverlap(inventory, sidebar);

    const sourceFilter = page.getByRole('combobox', { name: '工具栏来源筛选' });
    await sourceFilter.selectOption('codex');
    await expect(page.getByTestId('inventory-results').getByRole('button')).toHaveCount(3);
    await sourceFilter.selectOption('all');

    const healthFilter = page.getByRole('combobox', { name: '工具栏状态筛选' });
    await healthFilter.selectOption('warning');
    await expect(page.getByTestId('inventory-results').getByRole('button')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'malformed-warning' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'generated-helper' })).toBeVisible();
    await expect(page.getByRole('button', { name: sharedTitle })).toHaveCount(0);
    await healthFilter.selectOption('all');

    const search = page.getByRole('searchbox', { name: '搜索技能' });
    for (const query of [
      'shared-workflow',
      sharedTitle,
      'nebula-description',
      'orchestrate-nebula',
    ]) {
      await search.fill(query);
      await expect(page.getByRole('button', { name: sharedTitle })).toBeVisible();
      await expect(page.getByTestId('inventory-results').getByRole('button')).toHaveCount(1);
    }
    await search.fill('');

    const gridButton = page.getByRole('button', { name: '网格视图' });
    const listButton = page.getByRole('button', { name: '列表视图' });
    await listButton.click();
    await expect(listButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('inventory-results')).toHaveClass(/skill-list/);
    await gridButton.click();
    await expect(gridButton).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: sharedTitle }).click();
    const detail = page.getByLabel(`${sharedTitle} 详情`);
    await expect(detail).toBeVisible();
    await expect(detail).not.toHaveAttribute('role', 'dialog');
    await expect(detail.getByText('shared-workflow', { exact: true })).toBeVisible();
    await expect(detail.getByText('作者编写', { exact: true })).toBeVisible();
    await expectNoOverlap(inventory, detail);

    const favorite = detail.getByRole('button', { name: `收藏 ${sharedTitle}` });
    await favorite.click();
    const persistedFavorite = detail.getByRole('button', {
      name: `取消收藏 ${sharedTitle}`,
    });
    await expect(persistedFavorite).toHaveAttribute('aria-pressed', 'true');
    await expect(persistedFavorite).toBeEnabled();

    const categoryOpener = page.getByRole('button', { name: '管理分类' });
    await categoryOpener.click();
    const categoryDialog = page.getByRole('dialog', { name: '管理分类' });
    await expect(categoryDialog).toBeVisible();
    await expect(page.getByRole('button', { name: '关闭分类管理' })).toBeFocused();

    const newCategory = categoryDialog.getByRole('textbox', { name: '新分类名称' });
    const longCategory = 'A category name long enough to verify wrapping at narrow widths';
    await newCategory.fill(longCategory);
    await categoryDialog.getByRole('button', { name: '新建分类' }).click();
    await expect(categoryDialog.getByText(longCategory, { exact: true })).toBeVisible();
    await newCategory.fill('Temporary');
    await categoryDialog.getByRole('button', { name: '新建分类' }).click();

    await categoryDialog.getByRole('button', { name: `编辑 ${longCategory}` }).click();
    const renameInput = categoryDialog.getByRole('textbox', {
      name: `分类名称 ${longCategory}`,
    });
    await renameInput.fill('Research');
    await renameInput.locator('..').getByRole('button', { name: '保存' }).click();
    await expect(categoryDialog.getByText('Research', { exact: true })).toBeVisible();

    await categoryDialog.getByRole('button', { name: '上移 Temporary' }).click();
    await expect(categoryDialog.locator('.category-name')).toHaveText([
      'Temporary',
      'Research',
    ]);
    await categoryDialog.getByRole('button', { name: '删除 Temporary' }).click();
    await expect(categoryDialog.getByText(/删除“Temporary”后/)).toBeVisible();
    await categoryDialog.getByRole('button', { name: '确认删除 Temporary' }).click();
    await expect(categoryDialog.getByText('Temporary', { exact: true })).toHaveCount(0);
    await categoryDialog.getByRole('button', { name: '关闭分类管理' }).click();
    await expect(categoryOpener).toBeFocused();

    const category = detail.getByRole('combobox', { name: '分类' });
    const note = detail.getByRole('textbox', { name: '备注' });
    const save = detail.getByRole('button', { name: '保存' });
    await category.selectOption({ label: 'Research' });
    await note.fill('private-signal note persisted through reload');
    await expect(save).toBeEnabled();
    await expect(page.getByRole('button', { name: '重新扫描' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '重新扫描' })).toHaveAttribute(
      'title',
      '请先保存或取消当前修改后再扫描',
    );
    await save.click();
    await expect(save).toBeDisabled();

    await detail.getByRole('button', { name: '复制提示词' }).click();
    await expect(detail.getByRole('status')).toHaveText('提示词已复制');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
      'orchestrate-nebula with the authored shared workflow prompt.',
    );

    await page.reload();
    await search.fill('private-signal');
    await expect(page.getByRole('button', { name: sharedTitle })).toBeVisible();
    await page.getByRole('button', { name: sharedTitle }).click();
    const reloadedDetail = page.getByLabel(`${sharedTitle} 详情`);
    await expect(
      reloadedDetail
        .getByRole('combobox', { name: '分类' })
        .locator('option:checked'),
    ).toHaveText('Research');
    await expect(reloadedDetail.getByRole('textbox', { name: '备注' })).toHaveValue(
      'private-signal note persisted through reload',
    );
    await expect(
      reloadedDetail.getByRole('button', { name: `取消收藏 ${sharedTitle}` }),
    ).toHaveAttribute('aria-pressed', 'true');

    await reloadedDetail.getByRole('button', { name: '关闭详情' }).click();
    await search.fill('');
    await page.getByRole('button', { name: /Research，1 项/ }).click();
    await expect(page.getByTestId('inventory-results').getByRole('button')).toHaveCount(1);
    await page.getByRole('button', { name: /收藏，1 项/ }).click();
    await expect(page.getByTestId('inventory-results').getByRole('button')).toHaveCount(1);
    await page.getByRole('button', { name: /全部技能，4 项/ }).click();

    await page.getByRole('button', { name: '重新扫描' }).click();
    await expect(page.getByText('扫描完成，共 4 个技能')).toBeVisible();
    await page.getByRole('button', { name: sharedTitle }).click();
    await expectNonblankLayout(page);
    await page.screenshot({
      path: screenshot('skill-manager-desktop-1440x900.png'),
      fullPage: false,
    });
  });

  test('keeps list placement stable across the 950/949 detail transition', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: '列表视图' }).click();
    await expect(page.getByRole('button', { name: '列表视图' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expectLongListRowLayout(page, { width: 1100, height: 900 });
    await expectLongListRowLayout(page, { width: 641, height: 900 });

    await page.setViewportSize({ width: 950, height: 900 });
    await page.getByRole('searchbox', { name: '搜索技能' }).fill('');
    const firstRow = page.locator('.skill-row').first();
    await expectVisibleBox(firstRow);

    const rowCells = [
      firstRow.locator('.source-badges'),
      firstRow.locator('h2'),
      firstRow.locator('.skill-description'),
      firstRow.locator('.skill-state-icons'),
    ];
    for (let index = 0; index < rowCells.length; index += 1) {
      for (let other = index + 1; other < rowCells.length; other += 1) {
        await expectNoOverlap(rowCells[index]!, rowCells[other]!);
      }
    }
    const promptBox = await firstRow.locator('.prompt-preview').boundingBox();
    const titleBox = await firstRow.locator('h2').boundingBox();
    expect(promptBox!.y).toBeGreaterThanOrEqual(titleBox!.y + titleBox!.height);

    await page.getByRole('button', { name: sharedTitle }).click();
    const detail = page.getByLabel(`${sharedTitle} 详情`);
    await expect(detail).not.toHaveAttribute('role', 'dialog');
    await expectNonblankLayout(page);

    await page.setViewportSize({ width: 949, height: 900 });
    await expect(detail).toHaveAttribute('role', 'dialog');
    await expect(detail.getByRole('button', { name: '关闭详情' })).toBeFocused();
    await page.setViewportSize({ width: 820, height: 900 });
    await expectNonblankLayout(page);
    await expectVisibleBox(detail);
    await page.screenshot({
      path: screenshot('skill-manager-narrow-820x900-detail.png'),
      fullPage: false,
    });
  });

  test('fits category management and detail on a 390x844 mobile viewport', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByRole('button', { name: '管理分类' }).click();
    const categoryDialog = page.getByRole('dialog', { name: '管理分类' });
    await expectVisibleBox(categoryDialog);
    const mobileLongCategory =
      'Mobile category with a very long name that must wrap without covering controls';
    await categoryDialog
      .getByRole('textbox', { name: '新分类名称' })
      .fill(mobileLongCategory);
    await categoryDialog.getByRole('button', { name: '新建分类' }).click();
    await expect(
      categoryDialog.getByText(mobileLongCategory, { exact: true }),
    ).toBeVisible();
    await expectNonblankLayout(page);
    await page.screenshot({
      path: screenshot('skill-manager-mobile-390x844-categories.png'),
      fullPage: false,
    });

    await categoryDialog
      .getByRole('button', { name: `删除 ${mobileLongCategory}` })
      .click();
    await categoryDialog
      .getByRole('button', { name: `确认删除 ${mobileLongCategory}` })
      .click();

    await categoryDialog.getByRole('button', { name: '关闭分类管理' }).click();
    await page.getByRole('button', { name: sharedTitle }).click();
    const detail = page.getByRole('dialog', { name: `${sharedTitle} 详情` });
    await expectVisibleBox(detail);
    await expect(detail.getByRole('button', { name: '关闭详情' })).toBeFocused();
    await expectNonblankLayout(page);
    await page.screenshot({
      path: screenshot('skill-manager-mobile-390x844-detail.png'),
      fullPage: false,
    });
  });
});
