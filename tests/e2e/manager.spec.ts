import path from 'node:path';

import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  assertSourceSnapshotUnchanged,
  snapshotSkillSourceFiles,
  type SourceFileSnapshot,
} from '../../scripts/smoke-scan.js';
import type { InventoryResponse, SourceKind } from '../../src/shared/types.js';
import {
  E2E_ROOTS,
  E2E_SCREENSHOT_DIRECTORY,
} from './fixture.js';

const sharedTitle = 'Shared Workflow Studio';
const longTitle =
  'Layout Verification Title With A Very Long Name That Must Truncate Without Moving Controls';
const longCustomTag =
  'A custom tag name long enough to verify wrapping at every narrow width';
const mobileLongTag =
  'Mobile custom tag with a very long name that must wrap without covering controls';

const screenshot = (name: string): string =>
  path.join(E2E_SCREENSHOT_DIRECTORY, name);

const sourceKinds = [
  ['codex', 'Codex'],
  ['agents', 'Agents'],
  ['cc-switch', 'CC Switch'],
  ['plugin', '插件'],
  ['custom', '自定义'],
] as const satisfies readonly (readonly [SourceKind, string])[];

interface CatalogSnapshot {
  sourceOptions: string[];
  tagLabels: string[];
}

const deriveCatalogSnapshot = (
  inventory: InventoryResponse,
): CatalogSnapshot => {
  const sourceCounts = Object.fromEntries(
    sourceKinds.map(([kind]) => [
      kind,
      inventory.skills.filter((skill) =>
        skill.sources.some((source) => source.kind === kind),
      ).length,
    ]),
  ) as Record<SourceKind, number>;
  const tagCounts = Object.fromEntries(
    inventory.tags.map((tag) => [
      tag.id,
      inventory.skills.filter((skill) => skill.tagIds.includes(tag.id)).length,
    ]),
  ) as Record<string, number>;

  return {
    sourceOptions: [
      `全部来源（${inventory.skills.length}）`,
      ...sourceKinds.map(([kind, label]) => `${label}（${sourceCounts[kind]}）`),
    ],
    tagLabels: inventory.tags.map(
      (tag) => `${tag.name}，${tagCounts[tag.id] ?? 0} 项`,
    ),
  };
};

const expectCatalogSnapshot = async (
  page: Page,
  snapshot: CatalogSnapshot,
): Promise<void> => {
  await expect
    .poll(() =>
      page
        .locator('.tag-primary-button, .tag-filter-chip')
        .evaluateAll((buttons) =>
          buttons.map((button) => button.getAttribute('aria-label')),
        ),
    )
    .toEqual(snapshot.tagLabels);
  await expect
    .poll(() =>
      page
        .getByRole('combobox', { name: '工具栏来源筛选' })
        .getByRole('option')
        .allTextContents(),
    )
    .toEqual(snapshot.sourceOptions);
};

const resetUiPreferences = async (page: Page): Promise<void> => {
  await page.addInitScript(() => window.localStorage.clear());
};

const screenshotAndExpectPixels = async (
  page: Page,
  name: string,
): Promise<void> => {
  const png = await page.screenshot({
    path: screenshot(name),
    fullPage: false,
  });
  expect(png.byteLength).toBeGreaterThan(1_000);

  const metrics = await page.evaluate(async (base64) => {
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (character) =>
      character.charCodeAt(0),
    );
    const bitmap = await createImageBitmap(
      new Blob([bytes], { type: 'image/png' }),
    );
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context === null) throw new Error('Canvas 2D context is unavailable');
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const pixels = context.getImageData(
      0,
      0,
      canvas.width,
      canvas.height,
    ).data;
    const colorBuckets = new Set<number>();
    let sampled = 0;
    let opaque = 0;
    let minimumLuminance = 255;
    let maximumLuminance = 0;
    const pixelStride = Math.max(1, Math.floor((canvas.width * canvas.height) / 250_000));
    for (let offset = 0; offset < pixels.length; offset += 4 * pixelStride) {
      const red = pixels[offset]!;
      const green = pixels[offset + 1]!;
      const blue = pixels[offset + 2]!;
      const alpha = pixels[offset + 3]!;
      sampled += 1;
      if (alpha < 240) continue;
      opaque += 1;
      colorBuckets.add((red >> 4) << 8 | (green >> 4) << 4 | (blue >> 4));
      const luminance = Math.round(0.2126 * red + 0.7152 * green + 0.0722 * blue);
      minimumLuminance = Math.min(minimumLuminance, luminance);
      maximumLuminance = Math.max(maximumLuminance, luminance);
    }
    return {
      colorBuckets: colorBuckets.size,
      height: canvas.height,
      luminanceRange: maximumLuminance - minimumLuminance,
      opaqueRatio: opaque / sampled,
      width: canvas.width,
    };
  }, png.toString('base64'));

  expect(metrics.width).toBe(page.viewportSize()!.width);
  expect(metrics.height).toBe(page.viewportSize()!.height);
  expect(metrics.opaqueRatio).toBeGreaterThan(0.98);
  expect(metrics.colorBuckets).toBeGreaterThan(16);
  expect(metrics.luminanceRange).toBeGreaterThan(64);
};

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

const expectDetailPanelContract = async (
  detail: Locator,
  viewport: { width: number; height: number },
): Promise<void> => {
  const header = detail.locator('.detail-header');
  const scrollRegion = detail.locator('.detail-scroll-region');
  const footer = detail.locator('.detail-footer');
  const [headerBefore, footerBefore] = await Promise.all([
    header.boundingBox(),
    footer.boundingBox(),
  ]);
  expect(headerBefore).not.toBeNull();
  expect(footerBefore).not.toBeNull();

  const contract = await detail.evaluate((panel) => {
    const panelStyle = getComputedStyle(panel);
    const body = panel.querySelector<HTMLElement>('.detail-scroll-region')!;
    const chip = panel.querySelector<HTMLElement>('.detail-tag-chip')!;
    const headerElement = panel.querySelector<HTMLElement>('.detail-header')!;
    const footerElement = panel.querySelector<HTMLElement>('.detail-footer')!;
    return {
      bodyOverflowX: getComputedStyle(body).overflowX,
      bodyOverflowY: getComputedStyle(body).overflowY,
      bodyOverscrollY: getComputedStyle(body).overscrollBehaviorY,
      chipBackground: getComputedStyle(chip).backgroundColor,
      clientWidth: panel.clientWidth,
      footerHeight: footerElement.getBoundingClientRect().height,
      gridRows: panelStyle.gridTemplateRows.split(' '),
      headerHeight: headerElement.getBoundingClientRect().height,
      height: panel.getBoundingClientRect().height,
      scrollWidth: panel.scrollWidth,
    };
  });
  expect(contract.gridRows[0]).toBe('52px');
  expect(contract.gridRows.at(-1)).toBe('56px');
  expect(contract.headerHeight).toBe(52);
  expect(contract.footerHeight).toBe(56);
  expect(contract.height).toBe(
    viewport.width <= 949 ? viewport.height : viewport.height - 52,
  );
  expect(contract.bodyOverflowX).toBe('hidden');
  expect(contract.bodyOverflowY).toBe('auto');
  expect(contract.bodyOverscrollY).toBe('contain');
  expect(contract.chipBackground).toBe('rgb(240, 240, 240)');
  expect(contract.scrollWidth).toBeLessThanOrEqual(contract.clientWidth);

  const scrollState = await scrollRegion.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return {
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      scrollTop: element.scrollTop,
    };
  });
  expect(scrollState.scrollHeight).toBeGreaterThan(scrollState.clientHeight);
  expect(scrollState.scrollTop).toBeGreaterThan(0);
  const chipRemoveButton = detail.locator('.detail-tag-chip > button').first();
  const chipButtonBeforeFocus = await chipRemoveButton.boundingBox();
  expect(chipButtonBeforeFocus).not.toBeNull();
  await chipRemoveButton.focus();
  await detail.page().keyboard.press('Tab');
  await detail.page().keyboard.press('Shift+Tab');
  await expect(chipRemoveButton).toBeFocused();
  const chipFocus = await chipRemoveButton.evaluate((button) => {
    const style = getComputedStyle(button);
    return {
      outlineColor: style.outlineColor,
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
    };
  });
  expect(chipFocus).toEqual({
    outlineColor: 'rgb(6, 125, 100)',
    outlineStyle: 'solid',
    outlineWidth: '2px',
  });
  const chipButtonAfterFocus = await chipRemoveButton.boundingBox();
  expect(chipButtonAfterFocus).toEqual(chipButtonBeforeFocus);
  const [headerAfter, footerAfter] = await Promise.all([
    header.boundingBox(),
    footer.boundingBox(),
  ]);
  expect(Math.abs(headerAfter!.y - headerBefore!.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(footerAfter!.y - footerBefore!.y)).toBeLessThanOrEqual(1);
  await expectBoxWithin(header, detail, viewport);
  await expectBoxWithin(footer, detail, viewport);
  for (const button of await footer.getByRole('button').all()) {
    await expectBoxWithin(button, footer, viewport);
  }
};

const expectTagDialogContract = async (
  dialog: Locator,
  viewport: { width: number; height: number },
): Promise<void> => {
  const contract = await dialog.evaluate((element) => {
    const style = getComputedStyle(element);
    const list = element.querySelector<HTMLElement>('.tag-list')!;
    return {
      borderRadius: style.borderRadius,
      clientWidth: element.clientWidth,
      listOverflowY: getComputedStyle(list).overflowY,
      overflow: style.overflow,
      scrollWidth: element.scrollWidth,
    };
  });
  expect(contract.borderRadius).toBe('8px');
  expect(contract.overflow).toBe('hidden');
  expect(contract.listOverflowY).toBe('auto');
  expect(contract.scrollWidth).toBeLessThanOrEqual(contract.clientWidth);
  await expectBoxWithin(dialog.locator('.dialog-header'), dialog, viewport);
  await expectBoxWithin(dialog.locator('.tag-list'), dialog, viewport);
  await expectBoxWithin(dialog.locator('.new-tag-form'), dialog, viewport);
  await expectNonblankLayout(dialog.page());
};

const skillItem = (page: Page, title: string): Locator =>
  page
    .locator('.skill-card, .skill-row')
    .filter({ has: page.getByRole('button', { name: title, exact: true }) });

const expectSkillFieldsDoNotOverlap = async (
  item: Locator,
  viewport: { width: number; height: number },
): Promise<void> => {
  await expectVisibleBox(item);
  const isCard = await item.evaluate((element) =>
    element.classList.contains('skill-card'),
  );
  const fields = [
    ...(isCard ? [] : [item.locator('.source-badges')]),
    item.locator('h2'),
    item.locator('.skill-description'),
    item.locator('.skill-tags'),
    item.locator('.prompt-preview'),
    item.locator('.skill-state-icons'),
  ];
  for (const field of fields) await expectBoxWithin(field, item, viewport);
  for (let index = 0; index < fields.length; index += 1) {
    for (let other = index + 1; other < fields.length; other += 1) {
      await expectNoOverlap(fields[index]!, fields[other]!);
    }
  }
};

const expectMajorContainers = async (page: Page): Promise<void> => {
  for (const locator of [
    page.locator('.app-header'),
    page.locator('.sidebar'),
    page.locator('.inventory-pane'),
    page.locator('.toolbar'),
    page.getByTestId('inventory-results'),
  ]) {
    await expectVisibleBox(locator);
  }
  await expectNonblankLayout(page);
};

const expectStableTagRegionHeight = async (item: Locator): Promise<void> => {
  const heights: number[] = [];
  for (const visibleCount of [4, 1, 0]) {
    await item.locator('.skill-tags').evaluate((element, count) => {
      [...element.children].forEach((child, index) => {
        (child as HTMLElement).style.display = index < count ? '' : 'none';
      });
    }, visibleCount);
    heights.push((await item.boundingBox())!.height);
  }
  await item.locator('.skill-tags').evaluate((element) => {
    [...element.children].forEach((child) => {
      (child as HTMLElement).style.display = '';
    });
  });
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
};

const expectFirstVisibleGridCardContract = async (page: Page): Promise<void> => {
  const card = page.locator('.skill-card:visible').first();
  await expectVisibleBox(card);
  await expect(card.locator('.source-badges')).toHaveCount(0);

  const contract = await card.evaluate((element) => {
    const cardBox = element.getBoundingClientRect();
    const cardStyle = getComputedStyle(element);
    const tags = element.querySelector<HTMLElement>('.skill-tags')!;
    const tagsBox = tags.getBoundingClientRect();
    const expectedTagsBottomInset =
      Number.parseFloat(cardStyle.paddingBottom) +
      Number.parseFloat(cardStyle.borderBottomWidth);
    return {
      backgroundColor: cardStyle.backgroundColor,
      borderColor: cardStyle.borderColor,
      borderRadius: cardStyle.borderRadius,
      borderWidth: cardStyle.borderWidth,
      height: cardBox.height,
      padding: cardStyle.padding,
      tagsBottomAligned:
        Math.abs(cardBox.bottom - tagsBox.bottom - expectedTagsBottomInset) <= 0.5,
    };
  });

  expect(contract).toEqual({
    backgroundColor: 'rgb(255, 255, 255)',
    borderColor: 'rgb(219, 219, 219)',
    borderRadius: '8px',
    borderWidth: '1px',
    height: 216,
    padding: '16px',
    tagsBottomAligned: true,
  });

  await card.hover();
  await expect
    .poll(() => card.evaluate((element) => getComputedStyle(element).borderColor))
    .toBe('rgb(195, 195, 195)');
  await page.mouse.move(0, 0);
};

const expectEqualGridCards = async (
  page: Page,
  viewport: { width: number; height: number },
): Promise<void> => {
  await page.setViewportSize(viewport);
  await page.getByRole('searchbox', { name: '搜索技能' }).fill('');
  await page.getByRole('button', { name: '网格视图' }).click();
  await expect(resultButtons(page)).toHaveCount(4);
  const boxes = await page.locator('.skill-card').evaluateAll((cards) =>
    cards.map((card) => {
      const box = card.getBoundingClientRect();
      return { height: box.height, width: box.width };
    }),
  );
  expect(boxes).toHaveLength(4);
  expect(
    Math.max(...boxes.map(({ height }) => height)) -
      Math.min(...boxes.map(({ height }) => height)),
  ).toBeLessThanOrEqual(1);
  expect(
    Math.max(...boxes.map(({ width }) => width)) -
      Math.min(...boxes.map(({ width }) => width)),
  ).toBeLessThanOrEqual(1);

  const selectMetrics = await page
    .locator('.toolbar select')
    .evaluateAll((selects) =>
      selects.map((select) => ({
        paddingRight: Number.parseFloat(getComputedStyle(select).paddingRight),
        width: select.getBoundingClientRect().width,
      })),
    );
  expect(selectMetrics).toHaveLength(2);
  for (const metric of selectMetrics) {
    expect(metric.paddingRight).toBeGreaterThanOrEqual(38);
    expect(metric.width).toBeGreaterThan(100);
  }
};

const expectLongListRowLayout = async (
  page: Page,
  viewport: { width: number; height: number },
): Promise<void> => {
  await page.setViewportSize(viewport);
  const search = page.getByRole('searchbox', { name: '搜索技能' });
  await search.fill('longest-prompt-search');
  const row = skillItem(page, longTitle);
  await expect(row).toHaveCount(1);
  await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await expectSkillFieldsDoNotOverlap(row, viewport);
  await expectNonblankLayout(page);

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

  const listLayout = await page.locator('.skill-list').evaluate((element) => {
    const listBox = element.getBoundingClientRect();
    const rows = [...element.querySelectorAll<HTMLElement>('.skill-row')];
    return {
      backgroundColor: getComputedStyle(element).backgroundColor,
      clientWidth: element.clientWidth,
      rows: rows.map((listRow) => {
        const rowBox = listRow.getBoundingClientRect();
        return {
          borderRadius: getComputedStyle(listRow).borderRadius,
          clientWidth: listRow.clientWidth,
          leftInset: rowBox.left - listBox.left,
          minHeight: Number.parseFloat(getComputedStyle(listRow).minHeight),
          rightInset: listBox.right - rowBox.right,
          scrollWidth: listRow.scrollWidth,
        };
      }),
      scrollWidth: element.scrollWidth,
    };
  });
  expect(listLayout.backgroundColor).toBe('rgb(255, 255, 255)');
  expect(listLayout.scrollWidth).toBeLessThanOrEqual(listLayout.clientWidth);
  expect(listLayout.rows).toHaveLength(1);
  for (const listRow of listLayout.rows) {
    expect(listRow.borderRadius).toBe('0px');
    expect(listRow.minHeight).toBe(64);
    expect(listRow.scrollWidth).toBeLessThanOrEqual(listRow.clientWidth);
    expect(listRow.leftInset).toBeGreaterThanOrEqual(0);
    expect(listRow.rightInset).toBeGreaterThanOrEqual(0);
  }
};

const resultButtons = (page: Page): Locator =>
  page.getByTestId('inventory-results').locator('.skill-item-button');

test.describe.serial('Skill Manager real browser workflow', () => {
  let sourceBefore: SourceFileSnapshot;

  test.beforeAll(async () => {
    sourceBefore = await snapshotSkillSourceFiles(E2E_ROOTS);
    expect(sourceBefore.coverageComplete).toBe(true);
    expect(sourceBefore.files.size).toBeGreaterThanOrEqual(6);
    expect(sourceBefore.symlinks.size).toBe(1);
  });

  test.afterAll(async () => {
    const sourceAfter = await snapshotSkillSourceFiles(E2E_ROOTS);
    assertSourceSnapshotUnchanged(sourceBefore, sourceAfter);
  });

  test('shows usage ranking with proportional bars and zero-use Skills', async ({
    page,
  }) => {
    await resetUiPreferences(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: /使用排名/u }).click();

    const table = page.getByRole('table', { name: '近 90 天 Skill 使用排名' });
    await expect(table).toBeVisible();
    const rows = table.getByRole('row');
    await expect(rows.nth(1)).toContainText(sharedTitle);
    await expect(rows.nth(1)).toContainText('nebula-description searchable duplicate workflow');
    await expect(rows.nth(1)).toContainText('12 次');
    await expect(rows.nth(2)).toContainText('generated-helper');
    await expect(rows.nth(2)).toContainText('4 次');
    await expect(table.getByText('未使用').first()).toBeVisible();

    const widths = await table.locator('.usage-bar-fill').evaluateAll((fills) =>
      fills.slice(0, 2).map((fill) => fill.getBoundingClientRect().width),
    );
    expect(widths[0]!).toBeGreaterThan(widths[1]! * 2.9);
    expect(widths[0]!).toBeLessThan(widths[1]! * 3.1);
    const desktopLayout = await table.evaluate((element) => {
      const headers = [...element.querySelectorAll('th')];
      const firstTitle = element.querySelector<HTMLElement>('.usage-skill-cell strong')!;
      return {
        columnWidths: headers.map((header) => header.getBoundingClientRect().width),
        titleOverflow: getComputedStyle(firstTitle).overflowWrap,
      };
    });
    expect(desktopLayout.columnWidths[0]!).toBeGreaterThan(
      desktopLayout.columnWidths[1]! + desktopLayout.columnWidths[2]!,
    );
    expect(desktopLayout.titleOverflow).toBe('anywhere');

    const firstDataRow = rows.nth(1);
    const defaultBackground = await firstDataRow.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    await firstDataRow.hover();
    const hoverBackground = await firstDataRow.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    await firstDataRow.getByRole('button', { name: sharedTitle }).click();
    const selectedBackground = await firstDataRow.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    expect(hoverBackground).not.toBe(defaultBackground);
    expect(selectedBackground).not.toBe(hoverBackground);
    await page.getByLabel(`${sharedTitle} 详情`).getByRole('button', { name: '关闭详情' }).click();

    await page.setViewportSize({ width: 1440, height: 260 });
    const headerBeforeScroll = await table.getByRole('columnheader', { name: 'Skill' }).evaluate(
      (element) => element.getBoundingClientRect().top,
    );
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight }));
    const headerAfterScroll = await table.getByRole('columnheader', { name: 'Skill' }).evaluate(
      (element) => element.getBoundingClientRect().top,
    );
    expect(headerBeforeScroll).toBeGreaterThan(100);
    expect(headerAfterScroll).toBeCloseTo(100, 0);
    await expectNonblankLayout(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(rows.nth(1)).toContainText('12 次');
    await expect(rows.nth(1).locator('.usage-bar-track')).toBeVisible();
    await expectNonblankLayout(page);
  });

  test('loads automatic tags and filters by source, status, search, and AND tag selection', async ({
    page,
  }) => {
    await resetUiPreferences(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    await expect(page.getByRole('heading', { name: '技能管理器' })).toBeVisible();
    await expect(resultButtons(page)).toHaveCount(4);
    await expectMajorContainers(page);
    await expectNoOverlap(
      page.getByRole('navigation', { name: '技能库' }),
      page.getByRole('region', { name: '技能清单' }),
    );

    const inventoryResponse = await page.request.get('/api/inventory');
    expect(inventoryResponse.ok()).toBe(true);
    const inventory = (await inventoryResponse.json()) as InventoryResponse;
    const catalogSnapshot = deriveCatalogSnapshot(inventory);
    expect(inventory.tags.length).toBeGreaterThanOrEqual(20);
    expect(inventory.tags.length).toBeLessThanOrEqual(30);
    expect(inventory.skills).toHaveLength(4);
    for (const skill of inventory.skills) {
      expect(skill.tagIds.length).toBeGreaterThanOrEqual(2);
      expect(skill.tagIds.length).toBeLessThanOrEqual(4);
      expect(
        skill.tagIds.every((id) => inventory.tags.some((tag) => tag.id === id)),
      ).toBe(true);
    }
    expect(catalogSnapshot.sourceOptions[0]).toBe('全部来源（4）');
    await expectCatalogSnapshot(page, catalogSnapshot);

    const sharedCard = skillItem(page, sharedTitle);
    await expectFirstVisibleGridCardContract(page);
    await expect(sharedCard.locator('.tag-badge')).toHaveCount(3);
    await expect(sharedCard.locator('.tag-overflow')).toHaveText('+1');
    await expect(sharedCard.locator('.tag-overflow')).toHaveCSS(
      'color',
      'rgb(98, 98, 98)',
    );
    await expectSkillFieldsDoNotOverlap(sharedCard, {
      width: 1440,
      height: 900,
    });
    await expectStableTagRegionHeight(sharedCard);
    await screenshotAndExpectPixels(
      page,
      'skill-manager-desktop-1440x900-grid.png',
    );

    const userResearch = page.locator('.tag-primary-button').filter({
      has: page.getByText('用户研究', { exact: true }),
    });
    await userResearch.click();
    await expect(userResearch).toHaveAttribute('aria-current', 'page');
    await expect(userResearch).toHaveAttribute('aria-pressed', 'true');
    await expect(resultButtons(page)).toHaveCount(1);
    await expectCatalogSnapshot(page, catalogSnapshot);
    await userResearch.click();
    await expect(resultButtons(page)).toHaveCount(4);

    const automationCount = inventory.skills.filter((skill) =>
      skill.tagIds.includes('builtin:automation'),
    ).length;
    expect(automationCount).toBeGreaterThan(1);
    const automation = page.locator('.tag-primary-button').filter({
      has: page.getByText('自动化', { exact: true }),
    });
    await automation.click();
    await expect(userResearch).not.toHaveAttribute('aria-current', 'page');
    await expect(userResearch).toHaveAttribute('aria-pressed', 'false');
    await expect(automation).toHaveAttribute('aria-current', 'page');
    await expect(automation).toHaveAttribute('aria-pressed', 'true');
    await expect(resultButtons(page)).toHaveCount(automationCount);
    await expect(page.getByRole('button', { name: sharedTitle })).toHaveCount(0);
    const projectToggle = page.getByRole('checkbox', {
      name: '加入组合筛选 项目协作',
    });
    await projectToggle.click();
    await expect(
      page.getByRole('checkbox', { name: '移出组合筛选 项目协作' }),
    ).toBeChecked();
    await expect(resultButtons(page)).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'malformed-warning' })).toBeVisible();
    await expectCatalogSnapshot(page, catalogSnapshot);
    await page
      .getByRole('checkbox', { name: '移出组合筛选 项目协作' })
      .click();
    await expect(resultButtons(page)).toHaveCount(automationCount);
    await automation.click();
    await expect(resultButtons(page)).toHaveCount(4);

    const sourceFilter = page.getByRole('combobox', {
      name: '工具栏来源筛选',
    });
    await sourceFilter.selectOption('codex');
    await expect(resultButtons(page)).toHaveCount(3);
    await expectCatalogSnapshot(page, catalogSnapshot);
    await sourceFilter.selectOption('all');
    await expect(resultButtons(page)).toHaveCount(4);

    const healthFilter = page.getByRole('combobox', {
      name: '工具栏状态筛选',
    });
    await healthFilter.selectOption('warning');
    await expect(resultButtons(page)).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'malformed-warning' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'generated-helper' })).toBeVisible();
    await expectCatalogSnapshot(page, catalogSnapshot);
    await healthFilter.selectOption('all');
    await expect(resultButtons(page)).toHaveCount(4);

    const search = page.getByRole('searchbox', { name: '搜索技能' });
    await search.fill('orchestrate-nebula');
    await expect(page.getByRole('button', { name: sharedTitle })).toBeVisible();
    await expect(resultButtons(page)).toHaveCount(1);
    await expectCatalogSnapshot(page, catalogSnapshot);
    await search.fill('');
    await expect(resultButtons(page)).toHaveCount(4);

    const untaggedCount = inventory.skills.filter(
      (skill) => skill.tagIds.length === 0,
    ).length;
    const untagged = page.getByRole('button', {
      name: `无标签，${untaggedCount} 项`,
    });
    await untagged.click();
    await expect(resultButtons(page)).toHaveCount(untaggedCount);
    expect(untaggedCount).not.toBe(4);
    await expectCatalogSnapshot(page, catalogSnapshot);
    await page.getByRole('button', { name: '全部技能，4 项' }).click();
    await expect(resultButtons(page)).toHaveCount(4);

    await automation.click();
    await page
      .getByRole('checkbox', { name: '加入组合筛选 项目协作' })
      .click();
    await expect(resultButtons(page)).toHaveCount(1);
    await page.getByRole('button', { name: '标签样式' }).click();
    await expect(page.getByRole('button', { name: '标签样式' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(resultButtons(page)).toHaveCount(4);
    await expectCatalogSnapshot(page, catalogSnapshot);

    const automationTagIndex = inventory.tags.findIndex(
      (tag) => tag.id === 'builtin:automation',
    );
    expect(automationTagIndex).toBeGreaterThanOrEqual(0);
    const automationChip = page.getByRole('button', {
      name: catalogSnapshot.tagLabels[automationTagIndex]!,
      exact: true,
    });
    const projectTag = inventory.tags.find(
      (tag) => tag.name === '项目协作',
    );
    expect(projectTag).toBeDefined();
    const projectTagIndex = inventory.tags.findIndex(
      (tag) => tag.id === projectTag!.id,
    );
    expect(projectTagIndex).toBeGreaterThanOrEqual(0);
    const projectChip = page.getByRole('button', {
      name: catalogSnapshot.tagLabels[projectTagIndex]!,
      exact: true,
    });
    await automationChip.click();
    await expect(automationChip).toHaveAttribute('aria-pressed', 'true');
    await projectChip.click();
    await expect(automationChip).toHaveAttribute('aria-pressed', 'false');
    await expect(projectChip).toHaveAttribute('aria-pressed', 'true');
    await projectChip.click();
    await expect(projectChip).toHaveAttribute('aria-pressed', 'false');
    await expect(resultButtons(page)).toHaveCount(4);
    expect(
      await page
        .locator('.tag-filter-chip span[title]')
        .evaluateAll((labels) => labels.map((label) => label.getAttribute('title'))),
    ).toEqual(inventory.tags.map((tag) => tag.name));

    const listStyleButton = page.getByRole('button', { name: '列表样式' });
    await expect(listStyleButton).toHaveAttribute('title', '列表样式');
    await expect(page.getByRole('button', { name: '标签样式' })).toHaveAttribute(
      'title',
      '标签样式',
    );
    await listStyleButton.click();
    await expect(listStyleButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('checkbox')).toHaveCount(inventory.tags.length);
    await expectCatalogSnapshot(page, catalogSnapshot);

    const listButton = page.getByRole('button', { name: '列表视图' });
    await listButton.click();
    await expect(listButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('inventory-results')).toHaveClass(/skill-list/);
    const sharedRow = skillItem(page, sharedTitle);
    await expect(sharedRow.locator('.tag-badge')).toHaveCount(3);
    await expect(sharedRow.locator('.tag-overflow')).toHaveText('+1');
    await expectStableTagRegionHeight(sharedRow);
    await page.getByRole('button', { name: '网格视图' }).click();
    await expect(page.getByRole('button', { name: '网格视图' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('edits multiple tags, manages custom tags, persists state, copies, and rescans without restoring a removed automatic tag', async ({
    page,
  }) => {
    await resetUiPreferences(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    await page.getByRole('button', { name: sharedTitle }).click();
    let detail = page.getByLabel(`${sharedTitle} 详情`);
    await expect(detail).toBeVisible();
    await expect(detail).not.toHaveAttribute('role', 'dialog');
    await expect(detail.getByText('shared-workflow', { exact: true })).toBeVisible();
    await expect(detail.getByText('作者编写', { exact: true })).toBeVisible();
    await expectNoOverlap(page.getByRole('region', { name: '技能清单' }), detail);
    await expectDetailPanelContract(detail, { width: 1440, height: 900 });

    await detail.getByRole('button', { name: `收藏 ${sharedTitle}` }).click();
    const persistedFavorite = detail.getByRole('button', {
      name: `取消收藏 ${sharedTitle}`,
    });
    await expect(persistedFavorite).toHaveAttribute('aria-pressed', 'true');
    await expect(persistedFavorite).toBeEnabled();

    const tagOpener = page.getByRole('button', { name: '管理标签' });
    await tagOpener.click();
    let tagDialog = page.getByRole('dialog', { name: '管理标签' });
    await expect(tagDialog).toBeVisible();
    await expect(page.getByRole('button', { name: '关闭标签管理' })).toBeFocused();

    const newTag = tagDialog.getByRole('textbox', { name: '新标签名称' });
    await newTag.fill(longCustomTag);
    await tagDialog.getByRole('button', { name: '新建标签' }).click();
    await expect(tagDialog.getByText(longCustomTag, { exact: true })).toBeVisible();
    await newTag.fill('Temporary');
    await tagDialog.getByRole('button', { name: '新建标签' }).click();
    await expectTagDialogContract(tagDialog, { width: 1440, height: 900 });

    await tagDialog.getByRole('button', { name: `编辑 ${longCustomTag}` }).click();
    const renameInput = tagDialog.getByRole('textbox', {
      name: `标签名称 ${longCustomTag}`,
    });
    await renameInput.fill('Research');
    await renameInput.locator('..').getByRole('button', { name: '保存' }).click();
    await expect(tagDialog.getByText('Research', { exact: true })).toBeVisible();

    await tagDialog.getByRole('button', { name: '上移 Temporary' }).click();
    await expect(tagDialog.locator('.tag-name').nth(-2)).toHaveText('Temporary');
    await expect(tagDialog.locator('.tag-name').last()).toHaveText('Research');
    await tagDialog.getByRole('button', { name: '关闭标签管理' }).click();
    await expect(tagOpener).toBeFocused();

    detail = page.getByLabel(`${sharedTitle} 详情`);
    await detail.getByRole('button', { name: '添加标签' }).click();
    const tagSearch = detail.getByRole('searchbox', { name: '搜索未选标签' });
    const tagChoices = detail.getByRole('group', { name: '添加标签菜单' });
    await tagSearch.fill('Research');
    await tagChoices.getByRole('button', { name: '添加标签 Research' }).click();
    await tagSearch.fill('Temporary');
    await tagChoices.getByRole('button', { name: '添加标签 Temporary' }).click();
    await detail.getByRole('button', { name: '移除标签 Codex' }).click();
    await tagSearch.fill('tag-that-does-not-exist');
    await expect(tagChoices.getByRole('status')).toHaveText('没有匹配的标签');
    await tagSearch.fill('');

    const note = detail.getByRole('textbox', { name: '备注' });
    const save = detail.getByRole('button', { name: '保存' });
    await note.fill('private-signal note persisted through reload');
    await expect(save).toBeEnabled();
    await expect(page.getByRole('button', { name: '重新扫描' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '重新扫描' })).toHaveAttribute(
      'title',
      '请先保存或取消当前修改后再扫描',
    );
    await save.click();
    await expect(save).toBeDisabled();

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await detail.getByRole('button', { name: '复制提示词' }).click();
    await expect(detail.getByRole('status')).toHaveText('提示词已复制');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
      'orchestrate-nebula with the authored shared workflow prompt.',
    );

    await page.getByRole('button', { name: '列表视图' }).click();
    await expectSkillFieldsDoNotOverlap(skillItem(page, sharedTitle), {
      width: 1440,
      height: 900,
    });
    await detail.evaluate((element) => {
      element.scrollTop = 0;
    });
    await screenshotAndExpectPixels(
      page,
      'skill-manager-desktop-1440x900-list-detail.png',
    );

    await page.reload();
    const search = page.getByRole('searchbox', { name: '搜索技能' });
    await search.fill('private-signal');
    await expect(page.getByRole('button', { name: sharedTitle })).toBeVisible();
    await page.getByRole('button', { name: sharedTitle }).click();
    detail = page.getByLabel(`${sharedTitle} 详情`);
    await expect(detail.getByRole('textbox', { name: '备注' })).toHaveValue(
      'private-signal note persisted through reload',
    );
    await expect(
      detail.getByRole('button', { name: `取消收藏 ${sharedTitle}` }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      detail.getByRole('button', { name: '移除标签 Research' }),
    ).toBeVisible();
    await expect(
      detail.getByRole('button', { name: '移除标签 产品设计' }),
    ).toBeVisible();
    await expect(
      detail.getByRole('button', { name: '移除标签 Temporary' }),
    ).toBeVisible();
    await expect(
      detail.getByRole('button', { name: '移除标签 Codex' }),
    ).toHaveCount(0);

    await detail.getByRole('button', { name: '关闭详情' }).click();
    await search.fill('');
    await tagOpener.click();
    tagDialog = page.getByRole('dialog', { name: '管理标签' });
    await tagDialog.getByRole('button', { name: '删除 Temporary' }).click();
    await expect(tagDialog.getByText('删除“Temporary”后，1 个技能将移除此标签。')).toBeVisible();
    await tagDialog.getByRole('button', { name: '确认删除 Temporary' }).click();
    await expect(tagDialog.getByText('Temporary', { exact: true })).toHaveCount(0);
    await tagDialog.getByRole('button', { name: '关闭标签管理' }).click();
    await expect(tagOpener).toBeFocused();

    await search.fill('private-signal');
    await page.getByRole('button', { name: sharedTitle }).click();
    detail = page.getByLabel(`${sharedTitle} 详情`);
    await expect(detail.getByRole('textbox', { name: '备注' })).toHaveValue(
      'private-signal note persisted through reload',
    );
    await expect(
      detail.getByRole('button', { name: `取消收藏 ${sharedTitle}` }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      detail.getByRole('button', { name: '移除标签 Research' }),
    ).toBeVisible();
    await expect(
      detail.getByRole('button', { name: '移除标签 产品设计' }),
    ).toBeVisible();
    await expect(
      detail.getByRole('button', { name: '移除标签 Temporary' }),
    ).toHaveCount(0);

    await detail.getByRole('button', { name: '关闭详情' }).click();
    await search.fill('');
    await page.getByRole('button', { name: '重新扫描' }).click();
    await expect(page.getByText('扫描完成，共 4 个技能')).toBeVisible();
    await page.getByRole('button', { name: sharedTitle }).click();
    detail = page.getByLabel(`${sharedTitle} 详情`);
    await expect(
      detail.getByRole('button', { name: '移除标签 Codex' }),
    ).toHaveCount(0);
    await expect(
      detail.getByRole('button', { name: '移除标签 Research' }),
    ).toBeVisible();
    await detail.getByRole('button', { name: '关闭详情' }).click();

    await page.getByRole('button', { name: /扫描提示，2 项/ }).click();
    const scanDetails = page.locator('.scan-notice-details');
    await expect(
      scanDetails.getByText(/已安全跳过 1 个指向其他目录的快捷链接/),
    ).toBeVisible();
    await expect(scanDetails.getByText(/malformed-warning/)).toBeVisible();
    await expectNonblankLayout(page);
  });

  test('keeps desktop tag scrolling isolated and cards and list fields stable at every breakpoint', async ({
    page,
  }) => {
    await resetUiPreferences(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(resultButtons(page)).toHaveCount(4);

    const sharedCard = skillItem(page, sharedTitle);
    await expect(sharedCard.locator('.source-badges')).toHaveCount(0);
    const cardAndTags = await Promise.all([
      sharedCard.boundingBox(),
      sharedCard.locator('.skill-tags').boundingBox(),
    ]);
    expect(cardAndTags[0]).not.toBeNull();
    expect(cardAndTags[1]).not.toBeNull();
    expect(
      Math.abs(
        cardAndTags[0]!.y + cardAndTags[0]!.height - 16
          - (cardAndTags[1]!.y + cardAndTags[1]!.height),
      ),
    ).toBeLessThanOrEqual(1);

    const scrollRegion = page.locator('.tag-scroll-region');
    const scrollBefore = await page.evaluate(() => {
      const region = document.querySelector<HTMLElement>('.tag-scroll-region')!;
      const collection = document.querySelector<HTMLElement>('.collection-nav')!;
      const status = document.querySelector<HTMLElement>('[aria-label="状态筛选"]')!;
      const inventory = document.querySelector<HTMLElement>('.inventory-pane')!;
      const header = document.querySelector<HTMLElement>('.tag-section-header')!;
      const sidebar = document.querySelector<HTMLElement>('.sidebar')!;
      const rect = (element: HTMLElement) => {
        const box = element.getBoundingClientRect();
        return { height: box.height, width: box.width, x: box.x, y: box.y };
      };
      return {
        collection: rect(collection),
        collectionScrollTop: collection.scrollTop,
        documentScrollTop: document.documentElement.scrollTop,
        header: rect(header),
        inventory: rect(inventory),
        inventoryScrollTop: inventory.scrollTop,
        regionClientHeight: region.clientHeight,
        regionScrollHeight: region.scrollHeight,
        regionScrollTop: region.scrollTop,
        sidebarScrollTop: sidebar.scrollTop,
        status: rect(status),
        windowScrollY: window.scrollY,
      };
    });
    expect(scrollBefore.regionScrollHeight).toBeGreaterThan(
      scrollBefore.regionClientHeight,
    );
    await scrollRegion.evaluate((element) => {
      element.scrollTop = 160;
    });
    await expect.poll(() => scrollRegion.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    const scrollAfter = await page.evaluate(() => {
      const region = document.querySelector<HTMLElement>('.tag-scroll-region')!;
      const collection = document.querySelector<HTMLElement>('.collection-nav')!;
      const status = document.querySelector<HTMLElement>('[aria-label="状态筛选"]')!;
      const inventory = document.querySelector<HTMLElement>('.inventory-pane')!;
      const header = document.querySelector<HTMLElement>('.tag-section-header')!;
      const sidebar = document.querySelector<HTMLElement>('.sidebar')!;
      const rect = (element: HTMLElement) => {
        const box = element.getBoundingClientRect();
        return { height: box.height, width: box.width, x: box.x, y: box.y };
      };
      return {
        collection: rect(collection),
        collectionScrollTop: collection.scrollTop,
        documentScrollTop: document.documentElement.scrollTop,
        header: rect(header),
        inventory: rect(inventory),
        inventoryScrollTop: inventory.scrollTop,
        regionScrollTop: region.scrollTop,
        sidebarScrollTop: sidebar.scrollTop,
        status: rect(status),
        windowScrollY: window.scrollY,
      };
    });
    expect(scrollAfter.regionScrollTop).toBeGreaterThan(scrollBefore.regionScrollTop);
    expect(scrollAfter).toMatchObject({
      collection: scrollBefore.collection,
      collectionScrollTop: scrollBefore.collectionScrollTop,
      documentScrollTop: scrollBefore.documentScrollTop,
      header: scrollBefore.header,
      inventory: scrollBefore.inventory,
      inventoryScrollTop: scrollBefore.inventoryScrollTop,
      sidebarScrollTop: scrollBefore.sidebarScrollTop,
      status: scrollBefore.status,
      windowScrollY: scrollBefore.windowScrollY,
    });
    await expectNoOverlap(
      page.locator('.sidebar'),
      page.locator('.inventory-pane'),
    );

    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 820, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await expectEqualGridCards(page, viewport);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    const heightsBeforeSelection = await page
      .locator('.skill-card')
      .evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().height));
    await page.getByRole('button', { name: sharedTitle }).click();
    await expect(page.locator('.skill-card.is-selected')).toHaveCount(1);
    const heightsAfterSelection = await page
      .locator('.skill-card')
      .evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().height));
    expect(heightsAfterSelection).toEqual(heightsBeforeSelection);
    await page.getByLabel(`${sharedTitle} 详情`).getByRole('button', { name: '关闭详情' }).click();

    await page.setViewportSize({ width: 1100, height: 900 });
    await page.getByRole('button', { name: '列表视图' }).click();
    await expectLongListRowLayout(page, { width: 1100, height: 900 });
    await expectLongListRowLayout(page, { width: 641, height: 900 });

    for (const viewport of [
      { width: 1100, height: 900 },
      { width: 950, height: 900 },
      { width: 949, height: 900 },
      { width: 820, height: 900 },
      { width: 641, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      await page.getByRole('searchbox', { name: '搜索技能' }).fill(sharedTitle);
      const row = skillItem(page, sharedTitle);
      await row.getByRole('button', { name: sharedTitle }).click();
      const detail = page.getByLabel(`${sharedTitle} 详情`);
      if (viewport.width <= 949) {
        await expect(detail).toHaveAttribute('role', 'dialog');
        await expect(detail.getByRole('button', { name: '关闭详情' })).toBeFocused();
      } else {
        await expect(detail).not.toHaveAttribute('role', 'dialog');
      }
      await expectSkillFieldsDoNotOverlap(row, viewport);
      await expectVisibleBox(detail);
      await expectMajorContainers(page);
      await screenshotAndExpectPixels(
        page,
        `skill-manager-responsive-${viewport.width}x${viewport.height}-detail.png`,
      );
      await detail.getByRole('button', { name: '关闭详情' }).click();
    }
  });

  test('fits long tag management and multi-tag detail on a 390x844 mobile viewport', async ({
    page,
  }) => {
    const viewport = { width: 390, height: 844 };
    await resetUiPreferences(page);
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(resultButtons(page)).toHaveCount(4);

    await page.getByRole('button', { name: '标签样式' }).click();
    const chipLayout = await page.evaluate(() => {
      const bounds = (element: Element) => {
        const box = element.getBoundingClientRect();
        return {
          bottom: box.bottom,
          left: box.left,
          right: box.right,
          top: box.top,
        };
      };
      const chips = [
        ...document.querySelectorAll<HTMLElement>('.tag-filter-chip'),
      ];
      const sidebar = document.querySelector<HTMLElement>('.sidebar')!;
      const chipList = document.querySelector<HTMLElement>('.tag-chip-list')!;
      const controls = document
        .querySelector<HTMLElement>('.tag-display-controls')!
        .getBoundingClientRect();
      const regionElement = document.querySelector<HTMLElement>(
        '.tag-scroll-region',
      )!;
      const region = regionElement.getBoundingClientRect();
      return {
        chipList: bounds(chipList),
        chips: chips.map(bounds),
        clientWidth: document.documentElement.clientWidth,
        distinctRows: new Set(
          chips.map((chip) => Math.round(chip.getBoundingClientRect().y)),
        ).size,
        controlsOverlapRegion:
          controls.left < region.right &&
          controls.right > region.left &&
          controls.top < region.bottom &&
          controls.bottom > region.top,
        region: bounds(regionElement),
        scrollWidth: document.documentElement.scrollWidth,
        sidebar: bounds(sidebar),
      };
    });
    await screenshotAndExpectPixels(
      page,
      'skill-manager-mobile-390x844-chips.png',
    );
    const expectWithinViewport = (box: (typeof chipLayout.chips)[number]) => {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(viewport.width);
      expect(box.bottom).toBeLessThanOrEqual(viewport.height);
    };
    const expectWithinSidebar = (box: (typeof chipLayout.chips)[number]) => {
      expect(box.left).toBeGreaterThanOrEqual(chipLayout.sidebar.left - 1);
      expect(box.top).toBeGreaterThanOrEqual(chipLayout.sidebar.top - 1);
      expect(box.right).toBeLessThanOrEqual(chipLayout.sidebar.right + 1);
      expect(box.bottom).toBeLessThanOrEqual(chipLayout.sidebar.bottom + 1);
    };
    expect(chipLayout.distinctRows).toBeGreaterThanOrEqual(2);
    expect(chipLayout.scrollWidth).toBeLessThanOrEqual(chipLayout.clientWidth);
    expect(chipLayout.controlsOverlapRegion).toBe(false);
    expectWithinSidebar(chipLayout.chipList);
    expectWithinViewport(chipLayout.chipList);
    expectWithinSidebar(chipLayout.region);
    expectWithinViewport(chipLayout.region);
    for (const chip of chipLayout.chips) {
      expectWithinSidebar(chip);
      expectWithinViewport(chip);
    }
    await expectNoOverlap(
      page.locator('.sidebar'),
      page.locator('.inventory-pane'),
    );
    const inventoryBeforeResponse = await page.request.get('/api/inventory');
    expect(inventoryBeforeResponse.ok()).toBe(true);
    const inventoryBefore = (await inventoryBeforeResponse.json()) as InventoryResponse;
    const tagOpener = page.getByRole('button', { name: '管理标签' });
    await tagOpener.click();
    const tagDialog = page.getByRole('dialog', { name: '管理标签' });
    await expectVisibleBox(tagDialog);
    const newTag = tagDialog.getByRole('textbox', { name: '新标签名称' });
    if (!inventoryBefore.tags.some((tag) => tag.name === 'Research')) {
      await newTag.fill('Research');
      await tagDialog.getByRole('button', { name: '新建标签' }).click();
      await expect(tagDialog.getByText('Research', { exact: true })).toBeVisible();
    }
    await newTag.fill(mobileLongTag);
    await tagDialog.getByRole('button', { name: '新建标签' }).click();
    const mobileTagRow = tagDialog.locator('li').filter({
      hasText: mobileLongTag,
    });
    await expect(mobileTagRow).toBeVisible();
    await expectTagDialogContract(tagDialog, viewport);
    await mobileTagRow.evaluate((element) =>
      element.scrollIntoView({ block: 'center' }),
    );
    for (const button of await mobileTagRow.getByRole('button').all()) {
      await expectBoxWithin(button, tagDialog, viewport);
    }
    await expectNonblankLayout(page);
    await screenshotAndExpectPixels(
      page,
      'skill-manager-mobile-390x844-tags.png',
    );

    const constrainedViewport = { width: 390, height: 360 };
    await page.setViewportSize(constrainedViewport);
    const dialogHeader = tagDialog.locator('.dialog-header');
    const dialogFooter = tagDialog.locator('.new-tag-form');
    const tagList = tagDialog.locator('.tag-list');
    const [dialogHeaderBefore, dialogFooterBefore] = await Promise.all([
      dialogHeader.boundingBox(),
      dialogFooter.boundingBox(),
    ]);
    const listScrollState = await tagList.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      return {
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
        scrollTop: element.scrollTop,
      };
    });
    expect(listScrollState.scrollHeight).toBeGreaterThan(
      listScrollState.clientHeight,
    );
    expect(listScrollState.scrollTop).toBeGreaterThan(0);
    const [dialogHeaderAfter, dialogFooterAfter] = await Promise.all([
      dialogHeader.boundingBox(),
      dialogFooter.boundingBox(),
    ]);
    expect(
      Math.abs(dialogHeaderAfter!.y - dialogHeaderBefore!.y),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(dialogFooterAfter!.y - dialogFooterBefore!.y),
    ).toBeLessThanOrEqual(1);
    await expectTagDialogContract(tagDialog, constrainedViewport);
    await page.setViewportSize(viewport);

    await tagDialog.getByRole('button', { name: `删除 ${mobileLongTag}` }).click();
    await expect(
      tagDialog.getByText(`删除“${mobileLongTag}”后，0 个技能将移除此标签。`),
    ).toBeVisible();
    await tagDialog
      .getByRole('button', { name: `确认删除 ${mobileLongTag}` })
      .click();
    await tagDialog.getByRole('button', { name: '关闭标签管理' }).click();
    await expect(tagOpener).toBeFocused();

    await page.getByRole('button', { name: '列表视图' }).click();
    await page.getByRole('searchbox', { name: '搜索技能' }).fill(sharedTitle);
    const row = skillItem(page, sharedTitle);
    await row.getByRole('button', { name: sharedTitle }).click();
    const detail = page.getByRole('dialog', { name: `${sharedTitle} 详情` });
    await expectVisibleBox(detail);
    await expect(detail.getByRole('button', { name: '关闭详情' })).toBeFocused();
    await expectSkillFieldsDoNotOverlap(row, viewport);
    await expectDetailPanelContract(detail, viewport);
    const researchChip = detail.getByRole('button', {
      name: '移除标签 Research',
    });
    if ((await researchChip.count()) === 0) {
      await detail.getByRole('button', { name: '添加标签' }).click();
      const tagSearch = detail.getByRole('searchbox', { name: '搜索未选标签' });
      await tagSearch.fill('Research');
      await detail.getByRole('button', { name: '添加标签 Research' }).click();
      await detail.getByRole('button', { name: '保存' }).click();
    }
    await expect(researchChip).toBeVisible();
    const addTagButton = detail.getByRole('button', { name: '添加标签' });
    if ((await addTagButton.getAttribute('aria-expanded')) !== 'true') {
      await addTagButton.click();
    }
    await detail.getByRole('searchbox', { name: '搜索未选标签' }).fill('');
    const inventoryAfterResponse = await page.request.get('/api/inventory');
    expect(inventoryAfterResponse.ok()).toBe(true);
    const inventoryAfter = (await inventoryAfterResponse.json()) as InventoryResponse;
    const selectedTagCount = await detail.locator('.detail-tag-chip').count();
    const availableTagCount = await detail.locator('.detail-tag-option').count();
    expect(selectedTagCount + availableTagCount).toBe(inventoryAfter.tags.length);
    await expectNonblankLayout(page);
    await screenshotAndExpectPixels(
      page,
      'skill-manager-mobile-390x844-detail.png',
    );
  });
});
