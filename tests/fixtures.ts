import { test as base, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const extension = resolve('dist');
export const baseURL = 'https://github.com/acme/workspace';
export const fixture = `<!doctype html><html lang="en"><head><title>GitHub reading settings</title><style>
body{margin:0;font:14px/1.6 system-ui}main{padding:28px}.container-xl{max-width:1100px;margin:auto}.Layout{display:grid;grid-template-columns:minmax(0,1fr) 190px;gap:28px}.markdown-body{font-size:14px;padding:20px;border:1px solid #ddd}pre{font-size:13px}
</style></head><body><main id="repo-content-pjax-container"><div class="container-xl"><h1>GitHub page</h1><div class="Layout"><section><article class="markdown-body"><h2>Overview</h2><p>Read issues, documentation, and code reviews comfortably.</p></article><pre>Code diff stays at its original size.</pre></section><aside class="discussion-sidebar Layout-sidebar">Assignees and labels</aside></div></div></main></body></html>`;

export const test = base.extend<{ context: BrowserContext; page: Page }>({
  context: async ({}, use) => {
    const profile = await mkdtemp(join(tmpdir(), 'refine-github-test-'));
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'msedge', headless: true, viewport: { width: 1440, height: 1000 },
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
      ignoreDefaultArgs: ['--disable-extensions'],
    });
    await context.route('https://github.com/**', route => route.fulfill({ contentType: 'text/html', body: fixture }));
    try { await use(context); } finally { await context.close(); await rm(profile, { recursive: true, force: true }); }
  },
  page: async ({ context }, use) => { const page = await context.newPage(); await use(page); },
});
export async function open(page: Page, path = '/issues/42') {
  await page.goto(baseURL + path); await expect(page.locator('html')).toHaveClass(/refine-active/);
}
export async function popupFor(context: BrowserContext): Promise<Page> {
  const page = await context.newPage(); await page.goto('edge://extensions-internals');
  const json = JSON.parse(await page.locator('body').innerText());
  const records = Array.isArray(json) ? json : json.extensions;
  const extension = records.find((entry: { name: string }) => entry.name === 'Refine GitHub');
  expect(extension).toBeTruthy();
  await page.goto(`chrome-extension://${extension.id}/popup.html`);
  await expect(page.getByRole('group', { name: 'Page width' })).toBeVisible(); return page;
}

export async function optionsFor(popup: Page): Promise<Page> {
  const options = await popup.context().newPage();
  await options.goto(new URL('options.html', popup.url()).href);
  return options;
}
