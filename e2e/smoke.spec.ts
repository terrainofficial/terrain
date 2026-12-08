import { expect, test } from '@playwright/test';

test('server is healthy and sends security headers', async ({ request }) => {
  const r = await request.get('/api/health');
  expect(r.ok()).toBeTruthy();
  const h = r.headers();
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['content-security-policy']).toBeTruthy();
});

test('a new visitor can finish onboarding and use the app locally', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/app');
  await expect(page.getByRole('dialog', { name: 'Welcome to Terrain' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('dialog', { name: 'Welcome to Terrain' })).toHaveCount(0);
  await expect(page.getByText('Local only')).toBeVisible();
  expect(errors).toEqual([]);
});

test('personal context items can be added and survive a reload', async ({ page }) => {
  await page.goto('/app/context');
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.locator('[role=dialog] textarea').fill('Prefers short answers');
  await page.locator('[role=dialog]').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Prefers short answers')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Prefers short answers')).toBeVisible();
});

test('settings, GitHub and MCP pages render in local mode', async ({ page }) => {
  await page.goto('/app/settings');
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await page.goto('/app/github');
  await expect(page.getByText('Sign in to use GitHub')).toBeVisible();
  await page.goto('/app/mcp');
  await expect(page.getByRole('heading', { name: 'MCP', exact: true })).toBeVisible();
});

test('API rejects unauthenticated access to proxies and exports', async ({ request }) => {
  for (const path of ['/api/github/user', '/api/export', '/api/sessions']) {
    expect((await request.get(path)).status()).toBe(401);
  }
});

test('workspace dialog offers the local folder control', async ({ page }) => {
  await page.goto('/app/workspaces');
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('button', { name: 'Edit' }).first().click();
  await expect(page.getByText('Local folder')).toBeVisible();
  // Headless Chromium exposes the File System Access API, so the connect button shows.
  await expect(page.getByRole('button', { name: 'Connect folder…' })).toBeVisible();
});

test('icons and manifest are served', async ({ request }) => {
  for (const p of ['/manifest.webmanifest', '/icons/icon-192.png', '/icons/maskable-512.png', '/favicon.ico']) expect((await request.get(p)).ok(), p).toBeTruthy();
});

test('a prompt handed over from the website is kept, not sent', async ({ page }) => {
  await page.goto('/app?prompt=Triage%20my%20issues');
  await page.waitForURL(/\/app\/agents/);
  expect(await page.evaluate(() => sessionStorage.getItem('terrain.handoff'))).toBe('Triage my issues');
});
