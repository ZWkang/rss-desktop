import { spawn, type ChildProcess } from 'node:child_process';
import { constants, existsSync, mkdtempSync, rmSync, accessSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { chromium, expect, type Browser, type Page, test } from '@playwright/test';
import { findLatestBuild, parseElectronApp } from 'electron-playwright-helpers';
import { z } from 'zod';

import packageJson from '../../../package.json';

const LIVE_FEED_URL = 'https://www.ruanyifeng.com/blog/atom.xml';
const LIVE_FEED_TITLE = '阮一峰的网络日志';
const SAVED_SEARCH_NAME = '阮一峰文章';
const SAVED_SEARCH_RENAMED_NAME = '阮一峰精选文章';
const TAG_NAME = '产品研究';
const TAG_RENAMED_NAME = '产品观察';
const RULE_NAME = '保留收件箱文章';
const SECOND_RULE_NAME = '备用收件箱规则';
const SECOND_RULE_RENAMED_NAME = '备用收件箱精选规则';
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
    await expect(page.getByRole('heading', { name: '信息管理' })).toBeVisible();
    await expect(page.getByText('暂无标签。创建第一个标签后即可整理文章。')).toBeVisible();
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
    await dialog.getByRole('button', { name: '查找订阅' }).click();
    await expect(page.getByRole('button', { name: `阅读来源 ${LIVE_FEED_TITLE}` })).toBeVisible({ timeout: 30_000 });
    const firstEntry = page.getByRole('button', { name: /^阅读条目 / }).first();
    await expect(firstEntry).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name: '选择一篇文章开始阅读' })).toBeVisible();
    const subscriptionToast = page.locator('[data-sonner-toast]', { hasText: LIVE_FEED_TITLE });
    await expect(subscriptionToast.getByText(/新增 \d+ 篇条目/)).toBeVisible();
    await subscriptionToast.getByRole('button', { name: '关闭提醒' }).click();
    await expect(subscriptionToast).not.toBeVisible();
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
    const savedSearchManager = page.getByRole('region', { name: '保存搜索' });
    await expect(savedSearchManager).toBeVisible();
    await savedSearchManager.getByRole('button', { name: '新建', exact: true }).click();
    const savedSearchEditor = page.getByRole('dialog', { name: '新建保存搜索' });
    await savedSearchEditor.getByRole('textbox', { name: '名称' }).fill(SAVED_SEARCH_NAME);
    await savedSearchEditor.getByRole('button', { name: '保存', exact: true }).click();
    await expect(savedSearchManager.getByText(SAVED_SEARCH_NAME, { exact: true })).toBeVisible();
    await expect(savedSearchManager.getByRole('button', { name: '打开结果' })).toHaveCount(0);
    await savedSearchManager.getByRole('button', { name: `编辑 ${SAVED_SEARCH_NAME}` }).click();
    const savedSearchUpdateEditor = page.getByRole('dialog', { name: '编辑保存搜索' });
    await savedSearchUpdateEditor.getByRole('textbox', { name: '名称' }).fill(SAVED_SEARCH_RENAMED_NAME);
    await savedSearchUpdateEditor.getByRole('button', { name: '保存', exact: true }).click();
    await expect(savedSearchManager.getByText(SAVED_SEARCH_RENAMED_NAME, { exact: true })).toBeVisible();
    await savedSearchManager.getByRole('button', { name: `删除 ${SAVED_SEARCH_RENAMED_NAME}` }).click();
    await page
      .getByRole('dialog', { name: `删除保存搜索“${SAVED_SEARCH_RENAMED_NAME}”` })
      .getByRole('button', { name: '确认删除' })
      .click();
    await expect(savedSearchManager.getByText(SAVED_SEARCH_RENAMED_NAME, { exact: true })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('p3-saved-search-management.png'), fullPage: true });

    const tagManager = page.getByRole('region', { name: '标签管理' });
    await expect(tagManager).toBeVisible();
    await tagManager.getByRole('textbox', { name: '新标签名称' }).fill(TAG_NAME);
    await tagManager.getByRole('button', { name: '创建', exact: true }).click();
    await expect(tagManager.getByText(TAG_NAME, { exact: true })).toBeVisible();
    await tagManager.getByRole('button', { name: `重命名 ${TAG_NAME}` }).click();
    await tagManager.getByRole('textbox', { name: `重命名 ${TAG_NAME}` }).fill(TAG_RENAMED_NAME);
    await tagManager.getByRole('button', { name: `保存 ${TAG_NAME}` }).click();
    await expect(tagManager.getByText(TAG_RENAMED_NAME, { exact: true })).toBeVisible();
    await tagManager.getByRole('button', { name: `删除 ${TAG_RENAMED_NAME}` }).click();
    await page
      .getByRole('dialog', { name: `删除标签“${TAG_RENAMED_NAME}”` })
      .getByRole('button', { name: '确认删除' })
      .click();
    await expect(tagManager.getByText(TAG_RENAMED_NAME, { exact: true })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('p3-tag-management.png'), fullPage: true });

    const ruleManager = page.getByRole('region', { name: '规则', exact: true });
    await expect(ruleManager).toBeVisible();
    await ruleManager.getByRole('button', { name: '创建第一条规则' }).click();
    const ruleEditor = page.getByRole('dialog', { name: '新建规则' });
    await ruleEditor.getByRole('textbox', { name: '名称' }).fill(RULE_NAME);
    await ruleEditor.getByRole('button', { name: '保存', exact: true }).press('Enter');
    await expect(ruleManager.getByText(new RegExp(`1\\. ${RULE_NAME}`))).toBeVisible();
    await ruleManager.getByRole('button', { name: '新建', exact: true }).click();
    const secondRuleEditor = page.getByRole('dialog', { name: '新建规则' });
    await secondRuleEditor.getByRole('textbox', { name: '名称' }).fill(SECOND_RULE_NAME);
    await secondRuleEditor.getByRole('button', { name: '保存', exact: true }).click();
    await expect(ruleManager.getByText(new RegExp(`2\\. ${SECOND_RULE_NAME}`))).toBeVisible();
    await ruleManager.getByRole('button', { name: `上移 ${SECOND_RULE_NAME}` }).click();
    await expect(ruleManager.getByText(new RegExp(`1\\. ${SECOND_RULE_NAME}`))).toBeVisible();
    await ruleManager.getByRole('checkbox', { name: `停用 ${SECOND_RULE_NAME}` }).click();
    await expect(ruleManager.getByRole('checkbox', { name: `启用 ${SECOND_RULE_NAME}` })).toBeVisible();
    await ruleManager.getByRole('button', { name: `编辑 ${SECOND_RULE_NAME}` }).click();
    const secondRuleUpdateEditor = page.getByRole('dialog', { name: '编辑规则' });
    await secondRuleUpdateEditor.getByRole('textbox', { name: '名称' }).fill(SECOND_RULE_RENAMED_NAME);
    await secondRuleUpdateEditor.getByRole('button', { name: '保存', exact: true }).click();
    await expect(ruleManager.getByText(new RegExp(`1\\. ${SECOND_RULE_RENAMED_NAME}`))).toBeVisible();
    await ruleManager.getByRole('button', { name: `删除 ${SECOND_RULE_RENAMED_NAME}` }).click();
    await page
      .getByRole('dialog', { name: `删除规则“${SECOND_RULE_RENAMED_NAME}”` })
      .getByRole('button', { name: '确认删除' })
      .click();
    await expect(ruleManager.getByText(SECOND_RULE_RENAMED_NAME, { exact: false })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('p3-rule-management.png'), fullPage: true });
    const contentRules = page.getByRole('region', { name: '内容规则' });
    await contentRules.getByRole('button', { name: '预览全部历史规则' }).click();
    const rulePreview = page.getByRole('dialog', { name: '规则评估预览' });
    await expect(rulePreview.getByText(/候选 \d+/)).toBeVisible({ timeout: 60_000 });
    await page.screenshot({ path: testInfo.outputPath('p3-rule-preview.png'), fullPage: true });
    await rulePreview.getByRole('button', { name: '关闭', exact: true }).first().click();
    await contentRules.getByRole('button', { name: '评估历史' }).click();
    const ruleHistory = page.getByRole('dialog', { name: '规则评估历史' });
    await expect(ruleHistory.getByText('Feed 变化').first()).toBeVisible();
    await expect(ruleHistory.getByText('成功', { exact: true }).first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('p3-rule-history.png'), fullPage: true });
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

type ControlledRevisionSeed = z.infer<typeof controlledRevisionSeedSchema>;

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
