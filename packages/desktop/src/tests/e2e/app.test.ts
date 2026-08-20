import { spawn, type ChildProcess } from 'node:child_process';
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { chromium, expect, type Browser, type Page, test } from '@playwright/test';
import { findLatestBuild, parseElectronApp } from 'electron-playwright-helpers';
import { z } from 'zod';

import packageJson from '../../../package.json';

const LIVE_FEED_URL = 'https://www.ruanyifeng.com/blog/atom.xml';
const LIVE_FEED_TITLE = '阮一峰的网络日志';
const CONTROLLED_REVISION_FEED_TITLE = '受控修订 Feed';
const CONTROLLED_REVISION_ENTRY_TITLE = '受控修订文章';
const CONTROLLED_DUPLICATE_FEED_TITLE = '受控重复 Feed';
const controlledRevisionSeedSchema = z
  .object({
    duplicateFeedTitle: z.string(),
    duplicateGroupCount: z.number().int().positive(),
    duplicateMemberCount: z.number().int().positive(),
    entryTitle: z.string(),
    feedTitle: z.string(),
    sequenceNumbers: z.array(z.number().int().positive()),
  })
  .strict();
const runtimeSettingsDocumentSchema = z
  .object({
    version: z.literal(1),
    preventSystemSleep: z.boolean(),
  })
  .strict();
const userDataDirectory = mkdtempSync(path.join(tmpdir(), 'agent-collab-packaged-e2e-'));
const pageErrors: string[] = [];

let packagedApp: ChildProcess;
let browser: Browser;
let page: Page;

test.describe.serial('packaged local application', () => {
  test.beforeAll(async () => {
    ({ browser, packagedApp, page } = await launchPackagedApp(userDataDirectory));
    page.on('pageerror', (error) => pageErrors.push(error.message));
  });

  test.afterAll(async () => {
    await closePackagedApp(browser, packagedApp);
    rmSync(userDataDirectory, { recursive: true, force: true });
  });

  test('starts its bundled sidecar and renders the real empty subscription state', async () => {
    await expect(page.locator('html')).toHaveAttribute('data-platform', 'darwin');
    await expect(page.getByRole('group', { name: '窗口控制' })).toBeHidden();
    const titlebar = page.getByRole('banner', { name: '应用标题栏' });
    await expect(titlebar).toContainText('阅读器');
    await expect(titlebar).toContainText('收件箱');
    const sidebarBox = await page.getByTestId('app-sidebar').boundingBox();
    const entriesBox = await page.getByTestId('entries-pane').boundingBox();
    const articleBox = await page.getByTestId('article-pane').boundingBox();
    const titlebarBox = await titlebar.boundingBox();
    const sidebarBrandBox = await page.getByTestId('app-sidebar-brand').boundingBox();
    const titlebarContentBox = await page.getByTestId('titlebar-content').boundingBox();
    expect(sidebarBox).not.toBeNull();
    expect(entriesBox).not.toBeNull();
    expect(articleBox).not.toBeNull();
    expect(titlebarBox).not.toBeNull();
    expect(sidebarBrandBox).not.toBeNull();
    expect(titlebarContentBox).not.toBeNull();
    expect(titlebarBox?.x).toBe(0);
    expect(titlebarBox?.y).toBe(0);
    expect(titlebarBox?.height).toBe(36);
    // PingFang/Geist glyphs sit optically high inside their line box; the title receives a 1px visual correction.
    expect((titlebarContentBox?.y ?? 0) + (titlebarContentBox?.height ?? 0) / 2).toBe(19);
    expect(sidebarBox?.x).toBe(0);
    expect(sidebarBox?.y).toBe(36);
    expect(sidebarBox?.width).toBe(260);
    expect(entriesBox?.x).toBe(260);
    expect(entriesBox?.width).toBe(400);
    expect(articleBox?.x).toBe(660);
    expect(sidebarBrandBox?.y).toBeGreaterThanOrEqual(36);
    expect(titlebarContentBox?.x).toBeGreaterThanOrEqual(84);
    await expect(page.getByRole('heading', { level: 2, name: '还没有可阅读的条目' })).toBeVisible();
    const searchTrigger = page.getByRole('button', { name: '搜索全部文章' });
    await expect(searchTrigger).toBeDisabled();
    expect((await searchTrigger.boundingBox())?.height).toBe(32);
    expect(
      await searchTrigger.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          paddingLeft: style.paddingLeft,
          paddingRight: style.paddingRight,
        };
      }),
    ).toEqual({ fontSize: '13px', fontWeight: '400', paddingLeft: '10px', paddingRight: '10px' });
    await expect(searchTrigger.locator('svg')).toBeVisible();
    expect(await searchTrigger.locator('svg').boundingBox()).toMatchObject({ height: 14, width: 14 });
    await expect(searchTrigger.locator('kbd')).toHaveText('⌘K');
    await expect(page.getByRole('heading', { name: '搜索全部文章' })).toHaveCount(0);
    await expect(page.getByTestId('app-version')).toHaveText(`v${packageJson.version}`);
    await expect(page.getByTestId('app-platform')).toHaveText('macOS');
    await page.getByRole('button', { name: '设置' }).click();
    const appearanceHeading = page.getByRole('heading', { level: 1, name: '外观' });
    await expect(appearanceHeading).toBeVisible();
    const settingsFontFamily = await appearanceHeading.evaluate((element) => getComputedStyle(element).fontFamily);
    expect(settingsFontFamily.split(',').map((family) => family.trim().replaceAll('"', ''))).toEqual([
      'Geist Variable',
      'PingFang SC',
      'Hiragino Sans GB',
      'Microsoft YaHei',
      'Noto Sans CJK SC',
      'sans-serif',
    ]);
    await page.getByRole('button', { name: '阅读' }).click();
    await expect(page.getByRole('heading', { level: 1, name: '阅读' })).toBeVisible();
    const readingCard = page.getByRole('article').filter({
      has: page.getByRole('heading', { level: 2, name: '阅读' }),
    });
    await expect(readingCard).toBeVisible();
    await expect(readingCard.getByText('正在设计中')).toBeVisible();
    await expect(page.getByRole('heading', { includeHidden: true, name: '信息管理' })).toHaveCount(0);
    await expect(page.getByRole('heading', { includeHidden: true, name: '标签管理' })).toHaveCount(0);
    await page.getByRole('link', { name: '返回主页' }).click();
    await expect(page.getByRole('heading', { level: 2, name: '还没有可阅读的条目' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: '网站或 Feed URL' })).toHaveCount(0);
    expect(existsSync(path.join(userDataDirectory, 'agent-collab.sqlite'))).toBe(true);
    await page.getByRole('button', { name: '全部来源 0' }).click();
    await page.getByRole('button', { name: '数据菜单' }).click();
    await expect(page.getByRole('menuitem', { name: '导入 OPML' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: '导出 OPML' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: '恢复阅读数据' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: '导出阅读数据' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '收件箱 0' }).click();
    expect(pageErrors).toEqual([]);
  });

  test('discovers, subscribes, deduplicates, refreshes, and restores a live feed after a full restart', async ({
    browserName,
  }, testInfo) => {
    test.setTimeout(120_000);
    expect(browserName).toBe('chromium');
    await page.getByTestId('empty-add-feed').click();
    const dialog = page.getByRole('dialog', { name: '添加订阅' });
    await expect(dialog).toBeVisible();
    const input = dialog.getByRole('textbox', { name: '网站或 Feed URL' });
    await input.fill(LIVE_FEED_URL);
    await expect(input).toHaveValue(LIVE_FEED_URL);
    const subscriptionToast = page.locator('[data-sonner-toast]', { hasText: LIVE_FEED_TITLE });
    await dialog.getByRole('button', { name: '查找订阅' }).click();
    await expect(subscriptionToast.getByText(/新增 \d+ 篇条目/)).toBeVisible({ timeout: 30_000 });
    await subscriptionToast.getByRole('button', { name: '关闭提醒' }).click();
    await expect(subscriptionToast).not.toBeVisible();
    await expect(page.getByRole('button', { name: `阅读来源 ${LIVE_FEED_TITLE}` })).toBeVisible({ timeout: 30_000 });
    const firstEntry = page.getByRole('button', { name: /^阅读条目 / }).first();
    await expect(firstEntry).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name: '选择一篇文章开始阅读' })).toBeVisible();
    await firstEntry.click();
    await expect(page.getByTestId('article-pane').getByRole('heading', { level: 1 })).toBeVisible();
    await expect(
      page
        .getByTestId('article-pane')
        .getByText(/Feed HTML|Feed 文本|Feed 摘要|无正文/)
        .first(),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('article-pane').getByRole('button', { name: '管理文章标签' })).toBeVisible();

    await page.getByTestId('sidebar-add-feed').click();
    const duplicateDialog = page.getByRole('dialog', { name: '添加订阅' });
    const duplicateInput = duplicateDialog.getByRole('textbox', { name: '网站或 Feed URL' });
    await duplicateInput.fill(LIVE_FEED_URL);
    await expect(duplicateInput).toHaveValue(LIVE_FEED_URL);
    await duplicateDialog.getByRole('button', { name: '查找订阅' }).click();
    await expect(page.getByText('这个来源已经在订阅列表中')).toBeVisible({ timeout: 30_000 });

    await page.getByRole('button', { name: '刷新来源' }).click();
    const refreshNotice = page
      .locator('[data-sonner-toast] [data-title]')
      .filter({ hasText: /服务器确认没有更新|完成检查，没有内容变化|新增 \d+ 篇条目/ });
    await expect(refreshNotice).toBeVisible({ timeout: 30_000 });
    await expect(refreshNotice).not.toBeVisible({ timeout: 5_000 });
    await page.getByRole('button', { name: '全部来源 1' }).click();
    await expect(page.getByRole('heading', { name: 'Feed 默认标签' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('p1-feed-subscription.png'), fullPage: true });

    await closePackagedApp(browser, packagedApp);
    ({ browser, packagedApp, page } = await launchPackagedApp(userDataDirectory));
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await expect(page.getByRole('button', { name: `阅读来源 ${LIVE_FEED_TITLE}` })).toBeVisible({ timeout: 15_000 });
    const entriesPane = page.getByTestId('entries-pane');
    const inboxNavigation = page.getByRole('button', { name: /^收件箱 \d+$/ });
    const restoredEntries = entriesPane.getByRole('button', { name: /^阅读条目 / });
    await expect(restoredEntries.first()).toBeVisible({ timeout: 15_000 });
    const restoredEntryLabels = await restoredEntries.evaluateAll((entries) =>
      entries.map((entry) => entry.getAttribute('aria-label')),
    );
    expect(restoredEntryLabels.length).toBeGreaterThan(1);
    const targetEntryLabel = restoredEntryLabels[1];
    if (targetEntryLabel === null || !targetEntryLabel.startsWith('阅读条目 ')) {
      throw new Error('Restored target entry did not expose its searchable title');
    }
    const targetEntryTitle = targetEntryLabel.slice('阅读条目 '.length);
    await expect(entriesPane.getByRole('heading', { level: 1, name: '收件箱' })).toBeVisible();
    await expect(inboxNavigation).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: '选择一篇文章开始阅读' })).toBeVisible();
    const restoredSearchTrigger = page.getByRole('button', { name: '搜索全部文章' });
    await expect(restoredSearchTrigger).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath('p3-sidebar-search-trigger.png'), fullPage: true });
    await page.keyboard.press('Meta+K');
    await expect(page.getByRole('dialog', { name: '搜索全部文章' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '搜索全部文章' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '搜索全部文章' })).toHaveCount(0);
    await expect(restoredSearchTrigger).toBeFocused();
    await restoredSearchTrigger.click();
    const searchbox = page.getByRole('combobox', { name: '搜索全部文章' });
    await searchbox.fill(targetEntryTitle);
    const commandResult = page.getByRole('option', { name: targetEntryTitle });
    await expect(commandResult).toBeVisible({ timeout: 60_000 });
    await page.screenshot({ path: testInfo.outputPath('p3-search-command.png'), fullPage: true });
    await searchbox.press('Enter');
    await expect(page.getByRole('dialog', { name: '搜索全部文章' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '搜索全部文章' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '搜索全部文章' })).toBeFocused();
    await expect(entriesPane.getByRole('heading', { level: 1, name: '收件箱' })).toBeVisible();
    await expect(inboxNavigation).toHaveAttribute('aria-current', 'page');
    expect(
      await entriesPane
        .getByRole('button', { name: /^阅读条目 / })
        .evaluateAll((entries) => entries.map((entry) => entry.getAttribute('aria-label'))),
    ).toEqual(restoredEntryLabels);
    await expect(page.getByRole('heading', { name: /^搜索：/ })).toHaveCount(0);
    await expect(page.getByLabel(/搜索解释 排名 \d+/)).toHaveCount(0);
    await expect(page.getByTestId('article-pane').getByRole('heading', { level: 1 })).toHaveText(targetEntryTitle);
    await expect(entriesPane.getByRole('button', { name: targetEntryLabel })).toContainText('已读');
    await page.screenshot({ path: testInfo.outputPath('p3-global-search-direct-open.png'), fullPage: true });

    await page.getByRole('button', { name: '设置' }).click();
    await page.getByRole('button', { name: '阅读' }).click();
    await expect(page.getByRole('heading', { level: 1, name: '阅读' })).toBeVisible();
    const readingCard = page.getByRole('article').filter({
      has: page.getByRole('heading', { level: 2, name: '阅读' }),
    });
    await expect(readingCard).toBeVisible();
    await expect(readingCard.getByText('正在设计中')).toBeVisible();
    await expect(readingCard.getByText('即将上线')).toBeVisible();
    await expect(page.getByRole('heading', { includeHidden: true, name: '信息管理' })).toHaveCount(0);
    await expect(page.getByRole('region', { includeHidden: true, name: '保存搜索' })).toHaveCount(0);
    await expect(page.getByRole('region', { includeHidden: true, name: '标签管理' })).toHaveCount(0);
    await expect(page.getByRole('region', { includeHidden: true, name: '内容规则' })).toHaveCount(0);
    await expect(page.getByRole('region', { exact: true, includeHidden: true, name: '规则' })).toHaveCount(0);
    await expect(page.getByRole('button', { includeHidden: true, name: '预览全部历史规则' })).toHaveCount(0);
    await expect(page.getByRole('button', { includeHidden: true, name: '评估历史' })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('p3-reading-settings-coming-soon.png'), fullPage: true });
    expect(pageErrors).toEqual([]);
  });

  test('reads controlled revision history and independent duplicate members from app.asar after restart', async () => {
    await closePackagedApp(browser, packagedApp);
    const seeded = await seedControlledRevisionHistory(path.join(userDataDirectory, 'agent-collab.sqlite'));
    expect(seeded.feedTitle).toBe(CONTROLLED_REVISION_FEED_TITLE);
    expect(seeded.entryTitle).toBe(CONTROLLED_REVISION_ENTRY_TITLE);
    expect(seeded.sequenceNumbers).toEqual([3, 2, 1]);
    expect(seeded.duplicateFeedTitle).toBe(CONTROLLED_DUPLICATE_FEED_TITLE);
    expect(seeded.duplicateGroupCount).toBe(1);
    expect(seeded.duplicateMemberCount).toBe(2);

    ({ browser, packagedApp, page } = await launchPackagedApp(userDataDirectory));
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await openControlledRevisionHistory();
    await assertControlledRevisionHistory();
    await page.screenshot({ path: test.info().outputPath('p3-revision-history.png'), fullPage: true });
    await assertControlledDuplicateGroups({ expectedReadCount: 1, expectedUnreadCount: 1 });
    await page.screenshot({ path: test.info().outputPath('p3-near-duplicate-groups.png'), fullPage: true });
    const duplicateMember = page
      .getByRole('list', { name: `${CONTROLLED_REVISION_ENTRY_TITLE} 的全部成员` })
      .locator('article')
      .filter({ hasText: CONTROLLED_DUPLICATE_FEED_TITLE });
    await duplicateMember.getByRole('button', { name: '打开文章' }).click();
    await expect(duplicateMember.getByText('已读', { exact: true })).toBeVisible();
    await expect(page.getByTestId('article-pane').getByRole('heading', { level: 1 })).toHaveText(
      CONTROLLED_REVISION_ENTRY_TITLE,
    );

    await closePackagedApp(browser, packagedApp);
    ({ browser, packagedApp, page } = await launchPackagedApp(userDataDirectory));
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await openControlledRevisionHistory();
    await assertControlledRevisionHistory();
    await assertControlledDuplicateGroups({ expectedReadCount: 2, expectedUnreadCount: 0 });
    expect(pageErrors).toEqual([]);
  });
});

test.describe.serial('packaged appearance preferences', () => {
  const appearancePageErrors: string[] = [];
  let appearanceBrowser: Browser;
  let appearanceApp: ChildProcess;
  let appearancePage: Page;
  let appearanceUserDataDirectory: string;

  test.beforeAll(async () => {
    appearanceUserDataDirectory = mkdtempSync(path.join(tmpdir(), 'agent-collab-appearance-e2e-'));
    await seedControlledRevisionHistory(path.join(appearanceUserDataDirectory, 'agent-collab.sqlite'));
    ({
      browser: appearanceBrowser,
      packagedApp: appearanceApp,
      page: appearancePage,
    } = await launchPackagedApp(appearanceUserDataDirectory));
    appearancePage.on('pageerror', (error) => appearancePageErrors.push(error.message));
  });

  test.afterAll(async () => {
    await closePackagedApp(appearanceBrowser, appearanceApp);
    rmSync(appearanceUserDataDirectory, { recursive: true, force: true });
  });

  test('applies and restores confirmed values across preview and real workspace', async ({ browserName }, testInfo) => {
    test.setTimeout(120_000);
    expect(browserName).toBe('chromium');
    await appearancePage.getByRole('button', { name: '设置' }).click();
    await expect(appearancePage.getByRole('heading', { level: 1, name: '外观' })).toBeVisible();
    const root = appearancePage.locator('html');
    const preview = appearancePage.getByRole('region', { name: '实时预览' });
    const slider = appearancePage.getByRole('slider', { name: '正文字号' });
    const fontSizeRow = appearancePage.getByText('只调整文章阅读正文的基准字号。').locator('..').locator('..');
    const fontSizeControl = appearancePage.locator('[data-slot="slider"]').locator('..');
    await expect(preview).toHaveCSS('position', 'sticky');
    await expect(fontSizeControl).toHaveCSS('width', '224px');

    const originalViewport = await appearancePage.evaluate(() => ({ height: innerHeight, width: innerWidth }));
    await appearancePage.setViewportSize({ height: Math.max(600, originalViewport.height), width: 920 });
    await expect(preview).toHaveCSS('position', 'static');
    const narrowRowBox = await fontSizeRow.boundingBox();
    const narrowLabelBox = await fontSizeRow.locator(':scope > div').first().boundingBox();
    const narrowControlBox = await fontSizeControl.boundingBox();
    if (narrowRowBox === null || narrowLabelBox === null || narrowControlBox === null) {
      throw new Error('Narrow appearance layout did not expose the font-size row geometry');
    }
    expect(narrowControlBox.width).toBe(224);
    expect(narrowControlBox.x).toBeGreaterThan(narrowLabelBox.x + narrowLabelBox.width);
    expect(narrowControlBox.x + narrowControlBox.width).toBeLessThanOrEqual(narrowRowBox.x + narrowRowBox.width);
    await appearancePage.screenshot({
      path: testInfo.outputPath('appearance-narrow-font-size-control.png'),
      fullPage: true,
    });
    await appearancePage.setViewportSize(originalViewport);
    await expect(preview).toHaveCSS('position', 'sticky');

    await appearancePage.getByRole('button', { name: '浅色' }).click();
    await appearancePage.getByRole('radio', { name: '冷蓝' }).click();
    await expect(root).toHaveAttribute('data-accent', 'cool-blue');
    expect(await rootAppearanceTokens(appearancePage)).toMatchObject({
      primary: '#365e91',
      primaryForeground: '#fff',
      ring: '#365e91',
    });
    await expect(preview.getByText('强调链接')).toHaveCSS('color', 'rgb(54, 94, 145)');
    await dismissToasts(appearancePage);
    await appearancePage.screenshot({
      path: testInfo.outputPath('appearance-light-normal-17-default.png'),
      fullPage: true,
    });

    await appearancePage.getByRole('switch', { name: '高对比度' }).click();
    await expect(root).toHaveAttribute('data-high-contrast', 'true');
    expect(await rootAppearanceTokens(appearancePage)).toMatchObject({
      border: '#8a857d',
      card: '#e8e1d6',
      input: '#8a857d',
      mutedForeground: '#4f4d48',
      primary: '#365e91',
    });

    await slider.focus();
    await slider.press('Home');
    await expect(slider).toHaveAttribute('aria-valuenow', '14');
    await appearancePage.getByRole('radio', { name: '紧凑' }).click();
    await expect(root).toHaveAttribute('data-density', 'compact');
    await expect(preview.locator('.appearance-preview-body')).toHaveCSS('font-size', '14px');
    await expect(preview.locator('.appearance-preview-list-row').first()).toHaveCSS('padding-top', '12px');
    await appearancePage.screenshot({
      path: testInfo.outputPath('appearance-light-high-14-compact.png'),
      fullPage: true,
    });

    const sliderRoot = appearancePage.locator('[data-slot="slider"]');
    const sliderBox = await sliderRoot.boundingBox();
    const thumbBox = await slider.boundingBox();
    if (sliderBox === null || thumbBox === null) throw new Error('Appearance slider did not expose draggable geometry');
    await appearancePage.mouse.move(thumbBox.x + thumbBox.width / 2, thumbBox.y + thumbBox.height / 2);
    await appearancePage.mouse.down();
    await appearancePage.mouse.move(sliderBox.x + sliderBox.width - 1, sliderBox.y + sliderBox.height / 2);
    await appearancePage.mouse.up();
    await expect(slider).toHaveAttribute('aria-valuenow', '24');
    await appearancePage.getByRole('radio', { name: '默认' }).click();
    await expect(preview.locator('.appearance-preview-body')).toHaveCSS('font-size', '24px');
    await expect(preview.locator('.appearance-preview-list-row').first()).toHaveCSS('padding-top', '16px');
    await appearancePage.screenshot({
      path: testInfo.outputPath('appearance-light-high-24-default.png'),
      fullPage: true,
    });

    await appearancePage.getByRole('radio', { name: '宽松' }).click();
    await expect(preview.locator('.appearance-preview-list-row').first()).toHaveCSS('padding-top', '20px');
    await appearancePage.getByRole('button', { name: '深色' }).click();
    await expect(root).toHaveClass(/dark/);
    expect(await rootAppearanceTokens(appearancePage)).toMatchObject({
      border: '#777066',
      card: '#2c2925',
      input: '#777066',
      mutedForeground: '#cfc8bc',
      primary: '#84a9d8',
      primaryForeground: '#101820',
      ring: '#84a9d8',
    });
    await dismissToasts(appearancePage);
    await appearancePage.screenshot({
      path: testInfo.outputPath('appearance-dark-high-24-relaxed.png'),
      fullPage: true,
    });

    await appearancePage.getByRole('link', { name: '返回主页' }).click();
    const entry = appearancePage
      .getByTestId('entries-pane')
      .getByRole('button', { name: /^阅读条目 / })
      .first();
    await expect(entry).toBeVisible({ timeout: 15_000 });
    await entry.click();
    await expect(appearancePage.locator('.entry-article')).toBeVisible({ timeout: 30_000 });
    await expect(appearancePage.locator('.entry-article')).toHaveCSS('font-size', '24px');
    await expect(entry).toHaveCSS('padding-top', '20px');
    await expect(appearancePage.locator('.reader-content-card')).toHaveCSS('padding-top', '60px');
    await expect(appearancePage.locator('.reader-content-card')).toHaveCSS('padding-bottom', '120px');
    const workspaceColumns = await Promise.all([
      appearancePage.getByTestId('app-sidebar').boundingBox(),
      appearancePage.getByTestId('entries-pane').boundingBox(),
      appearancePage.getByTestId('article-pane').boundingBox(),
    ]);
    expect(workspaceColumns.map((box) => box?.width)).toEqual([260, 400, 520]);

    await closePackagedApp(appearanceBrowser, appearanceApp);
    ({
      browser: appearanceBrowser,
      packagedApp: appearanceApp,
      page: appearancePage,
    } = await launchPackagedApp(appearanceUserDataDirectory));
    appearancePage.on('pageerror', (error) => appearancePageErrors.push(error.message));
    const restoredRoot = appearancePage.locator('html');
    await expect(restoredRoot).toHaveAttribute('data-accent', 'cool-blue');
    await expect(restoredRoot).toHaveAttribute('data-high-contrast', 'true');
    await expect(restoredRoot).toHaveAttribute('data-density', 'relaxed');
    await expect(restoredRoot).toHaveClass(/dark/);
    expect(await restoredRoot.evaluate((element) => element.style.getPropertyValue('--reader-font-size'))).toBe('24px');
    expect(await rootAppearanceTokens(appearancePage)).toMatchObject({
      border: '#777066',
      primary: '#84a9d8',
      primaryForeground: '#101820',
      ring: '#84a9d8',
    });
    await appearancePage.getByRole('button', { name: /^全部来源 \d+$/ }).click();
    const sourceRow = appearancePage.locator('.source-list-item').first();
    await expect(sourceRow).toBeVisible();
    await expect(sourceRow).toHaveCSS('padding-top', '20px');
    expect(appearancePageErrors).toEqual([]);
  });
});

test.describe.serial('packaged runtime settings', () => {
  const runtimePageErrors: string[] = [];
  let runtimeBrowser: Browser;
  let runtimeApp: ChildProcess;
  let runtimePage: Page;
  let runtimeUserDataDirectory: string;

  test.beforeAll(async () => {
    runtimeUserDataDirectory = mkdtempSync(path.join(tmpdir(), 'agent-collab-runtime-settings-e2e-'));
    ({
      browser: runtimeBrowser,
      packagedApp: runtimeApp,
      page: runtimePage,
    } = await launchPackagedApp(runtimeUserDataDirectory));
    runtimePage.on('pageerror', (error) => runtimePageErrors.push(error.message));
  });

  test.afterAll(async () => {
    await closePackagedApp(runtimeBrowser, runtimeApp);
    rmSync(runtimeUserDataDirectory, { recursive: true, force: true });
  });

  test('defaults off, persists an enabled preference, and restores both states across full restarts', async () => {
    test.setTimeout(120_000);
    const settingsPath = path.join(runtimeUserDataDirectory, 'runtime-settings.json');
    expect(existsSync(settingsPath)).toBe(false);

    await openGeneralSettings(runtimePage);
    let runtimeSwitch = runtimePage.getByRole('switch', { name: '运行时防止系统休眠' });
    await expect(runtimeSwitch).toBeEnabled();
    await expect(runtimeSwitch).toHaveAttribute('aria-checked', 'false');

    const enabledToast = runtimePage.locator('[data-sonner-toast]', { hasText: '已开启运行时防止系统休眠' });
    await runtimeSwitch.click();
    await expect(enabledToast).toBeVisible();
    await expect(runtimeSwitch).toHaveAttribute('aria-checked', 'true');
    await expect
      .poll(() => (existsSync(settingsPath) ? readRuntimeSettingsDocument(settingsPath) : null))
      .toEqual({ version: 1, preventSystemSleep: true });

    await closePackagedApp(runtimeBrowser, runtimeApp);
    ({
      browser: runtimeBrowser,
      packagedApp: runtimeApp,
      page: runtimePage,
    } = await launchPackagedApp(runtimeUserDataDirectory));
    runtimePage.on('pageerror', (error) => runtimePageErrors.push(error.message));
    await openGeneralSettings(runtimePage);
    runtimeSwitch = runtimePage.getByRole('switch', { name: '运行时防止系统休眠' });
    await expect(runtimeSwitch).toBeEnabled();
    await expect(runtimeSwitch).toHaveAttribute('aria-checked', 'true');

    const disabledToast = runtimePage.locator('[data-sonner-toast]', { hasText: '已关闭运行时防止系统休眠' });
    await runtimeSwitch.click();
    await expect(disabledToast).toBeVisible();
    await expect(runtimeSwitch).toHaveAttribute('aria-checked', 'false');
    await expect
      .poll(() => (existsSync(settingsPath) ? readRuntimeSettingsDocument(settingsPath) : null))
      .toEqual({ version: 1, preventSystemSleep: false });

    await closePackagedApp(runtimeBrowser, runtimeApp);
    ({
      browser: runtimeBrowser,
      packagedApp: runtimeApp,
      page: runtimePage,
    } = await launchPackagedApp(runtimeUserDataDirectory));
    runtimePage.on('pageerror', (error) => runtimePageErrors.push(error.message));
    await openGeneralSettings(runtimePage);
    await expect(runtimePage.getByRole('switch', { name: '运行时防止系统休眠' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(runtimePageErrors).toEqual([]);
  });
});

type ControlledRevisionSeed = z.infer<typeof controlledRevisionSeedSchema>;

async function openGeneralSettings(targetPage: Page): Promise<void> {
  await targetPage.getByRole('button', { name: '设置' }).click();
  await targetPage.getByRole('button', { name: '通用' }).click();
  await expect(targetPage.getByRole('heading', { level: 1, name: '通用' })).toBeVisible();
}

function readRuntimeSettingsDocument(filePath: string): z.infer<typeof runtimeSettingsDocumentSchema> {
  return runtimeSettingsDocumentSchema.parse(JSON.parse(readFileSync(filePath, 'utf8')));
}

async function seedControlledRevisionHistory(databasePath: string): Promise<ControlledRevisionSeed> {
  const repositoryRoot = path.resolve(process.cwd(), '../..');
  const seedScript = path.join(repositoryRoot, 'packages/server/src/testing/seed-controlled-revision-history.ts');
  const child = spawn('bun', [seedScript, databasePath], {
    cwd: repositoryRoot,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = await collectChildOutput(child, 'Controlled revision seed');
  const lines = output.stdout.trim().split('\n');
  const serialized = lines.at(-1);
  if (serialized === undefined || serialized.length === 0) {
    throw new Error(`Controlled revision seed returned no result: ${output.stderr}`);
  }
  return controlledRevisionSeedSchema.parse(JSON.parse(serialized));
}

async function openControlledRevisionHistory(): Promise<void> {
  await expect(page.getByRole('button', { name: `阅读来源 ${CONTROLLED_REVISION_FEED_TITLE}` })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole('button', { name: `阅读来源 ${CONTROLLED_REVISION_FEED_TITLE}` }).click();
  const entry = page.getByRole('button', { name: `阅读条目 ${CONTROLLED_REVISION_ENTRY_TITLE}` });
  await expect(entry).toBeVisible({ timeout: 15_000 });
  await entry.click();
  await expect(page.getByTestId('article-pane').getByRole('heading', { level: 1 })).toHaveText(
    CONTROLLED_REVISION_ENTRY_TITLE,
  );
  await page.getByRole('button', { name: '查看修订历史' }).click();
  await expect(page.getByRole('dialog', { name: '修订历史' })).toBeVisible();
}

async function assertControlledRevisionHistory(): Promise<void> {
  const dialog = page.getByRole('dialog', { name: '修订历史' });
  const revisionList = dialog.getByRole('list', { name: '版本列表' });
  await expect(revisionList.getByRole('button', { name: '查看版本 3' })).toContainText('当前');
  await expect(revisionList.getByRole('button', { name: '查看版本 2' })).toBeVisible();
  await expect(revisionList.getByRole('button', { name: '查看版本 1' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: CONTROLLED_REVISION_ENTRY_TITLE })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '与前一版本的差异' })).toBeVisible();
  await expect(dialog.locator('del')).toHaveText('Bet');
  await expect(dialog.locator('ins')).toHaveText('Alph');
  await expect(
    dialog.getByRole('region', { name: CONTROLLED_REVISION_ENTRY_TITLE }).getByText(/^Alpha /),
  ).toBeVisible();
}

async function assertControlledDuplicateGroups(options: {
  expectedReadCount: number;
  expectedUnreadCount: number;
}): Promise<void> {
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '近重复' }).click();
  const region = page.getByRole('region', { name: '重复文章聚合' });
  await expect(region).toBeVisible();
  await expect(region.getByText('最新世代', { exact: true })).toBeVisible();
  await expect(region.getByText('精确重复', { exact: true })).toBeVisible();
  await expect(region.getByText('2 个来源', { exact: true })).toBeVisible();
  await region.getByRole('button', { name: `展开或收起重复组：${CONTROLLED_REVISION_ENTRY_TITLE}` }).click();
  const members = region.getByRole('list', { name: `${CONTROLLED_REVISION_ENTRY_TITLE} 的全部成员` });
  await expect(members.locator('article')).toHaveCount(2);
  await expect(members.getByText('代表项', { exact: true })).toHaveCount(1);
  await expect(members.getByText('已读', { exact: true })).toHaveCount(options.expectedReadCount);
  await expect(members.getByText('未读', { exact: true })).toHaveCount(options.expectedUnreadCount);
  await expect(members.getByText(CONTROLLED_REVISION_FEED_TITLE, { exact: false }).first()).toBeVisible();
  await expect(members.getByText(CONTROLLED_DUPLICATE_FEED_TITLE, { exact: false }).first()).toBeVisible();
  await expect(members.getByText(/^正文摘要 /)).toHaveCount(2);
  await expect(members.getByText('匹配分数 100%', { exact: false })).toHaveCount(2);
}

async function rootAppearanceTokens(targetPage: Page): Promise<{
  border: string;
  card: string;
  input: string;
  mutedForeground: string;
  primary: string;
  primaryForeground: string;
  ring: string;
}> {
  return targetPage.locator('html').evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      border: style.getPropertyValue('--border').trim(),
      card: style.getPropertyValue('--card').trim(),
      input: style.getPropertyValue('--input').trim(),
      mutedForeground: style.getPropertyValue('--muted-foreground').trim(),
      primary: style.getPropertyValue('--primary').trim(),
      primaryForeground: style.getPropertyValue('--primary-foreground').trim(),
      ring: style.getPropertyValue('--ring').trim(),
    };
  });
}

async function dismissToasts(targetPage: Page): Promise<void> {
  const closeButtons = targetPage.locator('[data-sonner-toast]').getByRole('button', { name: '关闭提醒' });
  const count = await closeButtons.count();
  for (let index = count - 1; index >= 0; index -= 1) await closeButtons.nth(index).click();
  await expect(targetPage.locator('[data-sonner-toast]')).toHaveCount(0);
}

async function launchPackagedApp(userDataPath: string): Promise<{
  browser: Browser;
  packagedApp: ChildProcess;
  page: Page;
}> {
  const appInfo = parseElectronApp(findLatestBuild());
  if (!appInfo.asar) {
    throw new Error('Electron 端到端测试要求使用已打包的 app.asar 产物。');
  }
  accessSync(path.join(appInfo.resourcesDir, 'agent-collab-bun'), constants.X_OK);
  accessSync(path.join(appInfo.resourcesDir, 'agent-collab-server.js'), constants.R_OK);
  accessSync(
    path.join(appInfo.resourcesDir, 'search-resources', 'model', 'onnx', 'model_quantized.onnx'),
    constants.R_OK,
  );
  accessSync(
    path.join(appInfo.resourcesDir, 'search-resources', 'wasm', 'ort-wasm-simd-threaded.asyncify.wasm'),
    constants.R_OK,
  );

  const packagedApp = spawn(appInfo.executable, [`--user-data-dir=${userDataPath}`, '--remote-debugging-port=0'], {
    env: { ...process.env, PATH: '/usr/bin:/bin' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const cdpUrl = await waitForDevToolsUrl(packagedApp);
  const browser = await chromium.connectOverCDP(cdpUrl);
  const context = browser.contexts()[0];
  if (context === undefined) {
    throw new Error('Packaged Electron application did not expose a browser context');
  }

  let page = context.pages()[0];
  const deadline = Date.now() + 15_000;
  while (page === undefined && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    page = context.pages()[0];
  }
  if (page === undefined) {
    throw new Error('Packaged Electron application did not create a renderer page');
  }
  await page.waitForLoadState('domcontentloaded');
  return { browser, packagedApp, page };
}

function waitForDevToolsUrl(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let stderr = '';
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for packaged Electron CDP endpoint: ${stderr}`));
    }, 15_000);
    const onData = (chunk: Buffer): void => {
      stderr += chunk.toString('utf8');
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match?.[1] !== undefined) {
        cleanup();
        resolve(match[1]);
      }
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      cleanup();
      reject(
        new Error(
          `Packaged Electron exited before CDP was ready (code=${String(code)}, signal=${String(signal)}): ${stderr}`,
        ),
      );
    };
    const cleanup = (): void => {
      clearTimeout(timeout);
      child.stderr?.off('data', onData);
      child.off('exit', onExit);
    };
    child.stderr?.on('data', onData);
    child.once('exit', onExit);
  });
}

async function closePackagedApp(activeBrowser: Browser, child: ChildProcess): Promise<void> {
  let browserCloseError: unknown;
  try {
    await activeBrowser.close();
  } catch (error) {
    browserCloseError = error;
  }

  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    if (!(await waitForProcessExit(child, 5_000))) {
      child.kill('SIGKILL');
      if (!(await waitForProcessExit(child, 5_000))) {
        throw new Error('Packaged Electron application did not exit after SIGKILL');
      }
    }
  }

  if (browserCloseError !== undefined) {
    throw new Error('Failed to close the packaged Electron CDP session', { cause: browserCloseError });
  }
}

function waitForProcessExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      child.off('exit', onExit);
      resolve(false);
    }, timeoutMs);
    const onExit = (): void => {
      clearTimeout(timeout);
      resolve(true);
    };
    child.once('exit', onExit);
  });
}

function collectChildOutput(child: ChildProcess, label: string): Promise<{ stderr: string; stdout: string }> {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code !== 0) {
        reject(new Error(`${label} failed (code=${String(code)}, signal=${String(signal)}): ${stderr}`));
        return;
      }
      resolve({ stderr, stdout });
    });
  });
}
