import path from 'node:path';

import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test';
import { findLatestBuild, parseElectronApp } from 'electron-playwright-helpers';

import packageJson from '../../../package.json';

let electronApp: ElectronApplication;
let page: Page;
const pageErrors: string[] = [];

test.beforeAll(async () => {
  const latestBuild = findLatestBuild();
  const appInfo = parseElectronApp(latestBuild);
  if (!appInfo.asar) {
    throw new Error('Electron 端到端测试要求使用已打包的 app.asar 产物。');
  }

  electronApp = await electron.launch({
    args: [path.join(appInfo.resourcesDir, 'app.asar')],
  });
  page = await electronApp.firstWindow();
  page.on('pageerror', (error) => pageErrors.push(error.message));
});

test.afterAll(async () => {
  await electronApp.close();
});

test('loads real application metadata through Electron IPC', async () => {
  const testInfo = test.info();

  await expect(page.getByRole('heading', { level: 1, name: 'Agent Collab' })).toBeVisible();
  await expect(page.getByTestId('app-version')).toHaveText(packageJson.version);
  await expect(page.getByTestId('app-platform')).not.toHaveText('');
  await expect(page.getByText('RSS 阅读主链尚未接入')).toBeVisible();
  await expect(page.getByTestId('foundation-boundary')).toContainText('P0 FOUNDATION · RSS FLOW NOT CONNECTED');
  await page.screenshot({ path: testInfo.outputPath('rss-foundation.png'), fullPage: true });
  expect(pageErrors).toEqual([]);
});
