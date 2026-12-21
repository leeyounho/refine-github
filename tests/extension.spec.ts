import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { baseURL, extension, fixture, open, optionsFor, popupFor, test } from './fixtures';

test('popup exposes reading settings and no page panel is injected', async ({ page, context }) => {
  await open(page);
  const popup = await popupFor(context);
  const options = await optionsFor(popup);
  await expect(popup.getByLabel('Enable extension')).toBeChecked();
  const reset = popup.locator('header').getByRole('button', { name: 'Reset' });
  await reset.focus();
  await popup.keyboard.press('Tab');
  await expect(popup.getByLabel('Enable extension')).toBeFocused();
  await expect(popup.getByLabel('Pull requests')).toHaveCount(0);
  await expect(popup.getByRole('radio', { name: 'Default' })).toBeChecked();
  await expect(popup.getByLabel('Focus', { exact: true })).not.toBeChecked();
  await expect(popup.getByRole('group', { name: 'Page width' }).locator('label')).toHaveText(['Default', 'Wide', 'Full width']);
  await expect(popup.getByLabel('Font size')).toHaveCount(0);
  await expect(options.getByLabel('Font size')).toHaveValue('default');
  await expect(options.getByLabel('Font size').locator('option')).toHaveText(
    ['GitHub default', ...Array.from({ length: 13 }, (_, index) => (index + 8) + ' px')],
  );
  await expect(popup.getByRole('heading')).toHaveCount(0);
  await expect(popup.getByRole('tab')).toHaveCount(0);
  await expect(popup.getByRole('searchbox')).toHaveCount(0);
  await expect(popup.getByText(/페이지 저장|링크 복사|Alt \+ Shift/)).toHaveCount(0);
  await expect(page.locator('#refine-github-root')).toHaveCount(0);
  await expect(page.locator('body')).toHaveCSS('padding-right', '0px');
  await popup.setViewportSize({ width: 290, height: 360 });
  expect(await popup.evaluate(() => document.documentElement.scrollWidth)).toBe(290);
  await popup.getByLabel('Enable extension').blur();
  await popup.locator('#app').screenshot({ path: 'artifacts/popup-simple.png' });
  await popup.getByRole('radio', { name: 'Default' }).focus();
  await popup.keyboard.press('ArrowRight');
  await expect(popup.getByRole('radio', { name: 'Wide' })).toBeChecked();
  await expect(popup.getByRole('radio', { name: 'Wide' })).toBeFocused();
});

test('preferences change actual page layout, synchronize across Issue Wiki PR, and persist', async ({ page, context }) => {
  await open(page);
  const wiki = await context.newPage(); await open(wiki, '/wiki/Guide');
  const pr = await context.newPage(); await open(pr, '/pull/7/files');
  const popup = await popupFor(context);
  const options = await optionsFor(popup);
  await popup.getByRole('radio', { name: 'Default' }).check();

  await popup.getByLabel('Focus', { exact: true }).check();
  await options.getByLabel('Font size').focus();
  await options.getByLabel('Font size').selectOption('20');
  await expect(options.getByLabel('Font size')).toBeFocused();
  for (const tab of [page, wiki, pr]) {
    await expect(tab.locator('.container-xl')).toHaveCSS('max-width', '1100px');
    await expect(tab.locator('.discussion-sidebar')).toBeHidden();
    await expect(tab.locator('.markdown-body')).toHaveCSS('font-size', '20px');
    await expect(tab.locator('pre')).toHaveCSS('font-size', '13px');
  }
  await page.reload(); await expect(page.locator('.markdown-body')).toHaveCSS('font-size', '20px');
  await options.reload(); await expect(options.getByLabel('Font size')).toHaveValue('20');
  await popup.getByRole('radio', { name: 'Full width' }).check(); await popup.getByLabel('Focus', { exact: true }).uncheck();
  await options.getByLabel('Font size').selectOption('8');
  await expect(page.locator('.container-xl')).toHaveCSS('max-width', 'none');
  await expect(page.locator('.discussion-sidebar')).toBeVisible();
  await expect(wiki.locator('.markdown-body')).toHaveCSS('font-size', '8px');
  await page.evaluate(() => { const article = document.createElement('article'); article.className = 'markdown-body'; article.textContent = 'Dynamically loaded comment'; document.querySelector('section')!.append(article); });
  await expect(page.locator('.markdown-body').last()).toHaveCSS('font-size', '8px');
});

test('settings reach already-open GitHub tabs after the extension reloads', async ({ page, context }) => {
  await open(page, '/discussions/3');
  const other = await context.newPage();
  await open(other, '/discussions/4');
  const popup = await popupFor(context);
  const options = await optionsFor(popup);
  await options.getByLabel('Font size').selectOption('20');
  await expect(other.locator('.markdown-body')).toHaveCSS('font-size', '20px');
  const draft = await context.newPage();
  await draft.goto(baseURL + '/edit/main/README.md');
  await draft.locator('main').evaluate(main => {
    main.innerHTML = '<div><textarea id="code-editor">Before reload</textarea></div>';
  });
  await options.getByLabel('Side-by-side Markdown preview').check();
  const pane = draft.locator('.refine-split-preview');
  await expect(pane).toHaveText('Before reload');
  const worker = context.waitForEvent('serviceworker');
  await popup.evaluate(() => setTimeout(() => chrome.runtime.reload(), 0));
  await worker;
  const controls = await popupFor(context);
  const reopenedOptions = await optionsFor(controls);
  await reopenedOptions.getByLabel('Font size').selectOption('13');
  await controls.getByRole('radio', { name: 'Full width' }).check();
  await draft.locator('textarea').fill('After reload');
  await expect(pane).toHaveText(['After reload']);
  await reopenedOptions.getByLabel('Side-by-side Markdown preview').uncheck();
  await expect(pane).toHaveCount(0);
  await expect(draft.locator('textarea')).toHaveValue('After reload');
  for (const tab of [page, other]) {
    await expect(tab.locator('.markdown-body')).toHaveCSS('font-size', '13px');
    await expect(tab.locator('.container-xl')).toHaveCSS('max-width', 'none');
  }
});

test('editor height follows settings on writing routes and preserves drafts', async ({ page, context }) => {
  const popup = await popupFor(context);
  const options = await context.newPage();
  await options.goto(new URL('options.html', popup.url()).href);
  const height = options.getByLabel('Editor height');
  await expect(height).toHaveValue('default');
  const form = '<textarea name="issue[body]" style="height:100px">draft</textarea><input name="title">';
  await page.route('https://github.com/acme/workspace/**', route => route.fulfill({
    contentType: 'text/html', body: '<main>' + form + '</main>',
  }));
  await page.goto(baseURL + '/issues/new');
  const draft = page.locator('textarea');
  await height.selectOption('480');
  await expect(draft).toHaveCSS('height', '480px');
  await expect(page.locator('html')).not.toHaveClass(/refine-wide/);
  await draft.fill('unfinished reply');
  await options.reload();
  await expect(height).toHaveValue('480');
  await popup.getByLabel('Enable extension').uncheck();
  await expect(draft).toHaveCSS('height', '100px');
  await popup.getByLabel('Enable extension').check();
  await expect(draft).toHaveCSS('height', '480px');
  await popup.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(draft).toHaveCSS('height', '100px');
  await expect(draft).toHaveValue('unfinished reply');
  await height.selectOption('320');
  await page.goto(baseURL + '/edit/main/README.md');
  await page.locator('main').evaluate(main => {
    main.innerHTML = '<div class="cm-editor"><div class="cm-content" contenteditable="true">file draft</div></div>';
  });
  await expect(page.locator('.cm-editor')).toHaveCSS('height', '320px');
  await page.evaluate(() => history.pushState({}, '', '/acme/workspace/settings'));
  await expect(page.locator('html')).not.toHaveClass(/refine-editor-height/);
});

test('Markdown split preview tracks a draft and restores the editor tabs', { tag: '@compat' }, async ({ page, context }) => {
  const options = await optionsFor(await popupFor(context));
  await page.goto(baseURL + '/edit/main/README.md');
  await page.locator('main').evaluate(main => {
    main.innerHTML = '<div><button>Edit</button><button>Preview</button></div><div><textarea id="code-editor"># Draft</textarea></div>';
  });
  const toggle = options.getByLabel('Side-by-side Markdown preview');
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  const editor = page.locator('#code-editor');
  const preview = page.getByRole('region', { name: 'Markdown preview' });
  await expect(preview.getByRole('heading', { name: 'Draft' })).toBeVisible();
  const left = (await editor.boundingBox())!, right = (await preview.boundingBox())!;
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width - 1);
  expect(right.y).toBe(left.y);
  await expect(page.getByRole('button', { name: 'Preview' })).toBeHidden();
  await editor.fill('**New text**');
  await expect(preview.locator('strong')).toHaveText('New text');
  await toggle.uncheck();
  await expect(preview).toHaveCount(0);
  await expect(editor).toHaveValue('**New text**');
  await expect(page.getByRole('button', { name: 'Preview' })).toBeVisible();
  const bundle = await build({
    stdin: { contents: `
      import { EditorView } from '@codemirror/view';
      const editor = document.querySelector('#code-editor');
      const view = new EditorView({
        doc: 'Paragraph\\n\\n'.repeat(600) + '# Complete draft',
        extensions: [EditorView.theme({ '&': { height: '240px' }, '.cm-scroller': { overflow: 'auto' } })],
        parent: editor.parentElement
      });
      editor.remove();
    `, resolveDir: process.cwd() }, bundle: true, write: false,
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await expect(page.locator('.cm-content')).not.toContainText('Complete draft');
  await toggle.check();
  await expect(preview.getByRole('heading', { name: 'Complete draft' })).toBeVisible();
  const middle = preview.locator('p').nth(300);
  await middle.evaluate(el => {
    const pane = el.parentElement!;
    pane.scrollTop += el.getBoundingClientRect().top - pane.getBoundingClientRect().top - pane.clientTop;
  });
  await expect.poll(() => page.locator('.cm-scroller').evaluate(el => el.scrollTop / el.scrollHeight)).toBeCloseTo(0.5, 1);
  await page.locator('.cm-content').press('Control+Home');
  await page.keyboard.insertText('# Start\n\n');
  await expect(preview.getByRole('heading', { name: 'Start' })).toBeVisible();
  // Enterprise can replace the editor with a version whose draft API is unavailable.
  await page.locator('.cm-editor').evaluate(editor => editor.replaceWith(editor.cloneNode(true)));
  await expect(preview).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Preview' })).toBeVisible();
  await page.evaluate(() => history.pushState({}, '', '/acme/workspace/edit/main/app.ts'));
  await expect(preview).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
});

for (const [route, field] of [
  ['/issues/42', 'data-testid="markdown-editor-textarea"'],
  ['/wiki/Guide/_edit', 'id="gollum-editor-body"'],
]) {
  test(`split preview follows the editor on ${route}`, async ({ page, context }) => {
    const options = await optionsFor(await popupFor(context));
    const toggle = options.getByLabel('Side-by-side Markdown preview');
    await toggle.check();
    await page.goto(baseURL + route);
    await page.locator('main').evaluate((main, attribute) => {
      main.innerHTML = '<input name="title"><div hidden><textarea ' + attribute + '># Draft</textarea></div>';
      const writePanel = main.querySelector('div')!;
      const panels = document.createElement('div');
      writePanel.before(panels);
      panels.append(writePanel);
      panels.insertAdjacentHTML('beforebegin', '<button>Write</button><button>Preview</button>');
      const [writeTab, previewTab] = main.querySelectorAll('button');
      previewTab.onclick = () => {
        panels.style.display = 'none';
        if (!main.querySelector('article')) main.insertAdjacentHTML('beforeend', '<article>Native preview</article>');
        main.querySelector('article')!.style.display = '';
      };
      writeTab.onclick = () => {
        main.querySelector('article')!.style.display = 'none';
        panels.style.display = '';
      };
      if (location.pathname.includes('/issues/')) {
        main.insertAdjacentHTML('afterbegin', '<div><textarea name="comment[body]">Reply</textarea></div>');
      }
    }, field);
    const editor = page.locator('textarea[' + field + ']');
    if (route.includes('/issues/')) await expect(page.locator('.refine-split-preview')).toHaveText('Reply');
    await editor.locator('..').evaluate(container => container.removeAttribute('hidden'));
    const preview = editor.locator('..').getByRole('region', { name: 'Markdown preview' });
    await expect(preview.getByRole('heading', { name: 'Draft' })).toBeVisible();
    const left = (await editor.boundingBox())!, right = (await preview.boundingBox())!;
    expect(right.x).toBeGreaterThanOrEqual(left.x + left.width - 1);
    expect(right.y).toBe(left.y);
    await editor.fill('**Changed**');
    await expect(preview.locator('strong')).toHaveText('Changed');
    for (const draft of ['First return', 'Second return']) {
      await page.getByRole('button', { name: 'Preview' }).click();
      await expect(page.getByText('Native preview')).toBeVisible();
      await expect(editor.locator('..').locator('.refine-split-preview')).toHaveCount(0);
      await page.getByRole('button', { name: 'Write' }).click();
      await expect(preview.locator('strong')).toHaveText('Changed');
      const sourceBox = (await editor.boundingBox())!, previewBox = (await preview.boundingBox())!;
      expect(previewBox.x).toBeGreaterThanOrEqual(sourceBox.x + sourceBox.width - 1);
      expect(previewBox.y).toBe(sourceBox.y);
      await editor.fill(draft);
      await expect(preview).toHaveText(draft);
      await editor.fill('**Changed**');
    }
    if (route.includes('/issues/')) await expect(page.locator('.refine-split-preview').first()).toHaveText('Reply');
    await toggle.uncheck();
    await expect(page.locator('.refine-split-preview')).toHaveCount(0);
    await expect(editor).toHaveValue('**Changed**');
  });
}

for (const kind of ['issue', 'wiki'] as const) {
  test(`the ${kind} side pane uses the host preview and its editor context`, async ({ page, context }) => {
    const options = await optionsFor(await popupFor(context));
    await options.getByLabel('Side-by-side Markdown preview').check();
    const wiki = kind === 'wiki';
    const endpoint = wiki ? baseURL + '/wiki/_preview' : 'https://github.com/preview';
    await page.route(endpoint, async route => {
      const body = await new Response(route.request().postDataBuffer(), {
        headers: { 'Content-Type': route.request().headers()['content-type'] },
      }).formData();
      expect(String(body.get('text')).replace(/\r\n/g, '\n')).toBe('## Tasks\n- [x] Done');
      if (wiki) {
        expect(body.get('authenticity_token')).toBe('wiki-preview-token');
      } else {
        expect(body.get('repository')).toBe('123');
        expect(body.get('issue')).toBe('456');
      }
      const label = body.get('wiki_format') ?? 'Issue';
      await route.fulfill({ contentType: 'text/html', body:
        '<div class="markdown-heading"><h2>Tasks</h2></div><ul><li><input type="checkbox" checked>Done</li></ul><p>' + label + '</p><a href="Other">Other</a>' });
    });
    await page.goto(baseURL + (wiki ? '/wiki/Guide/_edit' : '/issues/42'));
    await page.locator('main').evaluate((main, wiki) => {
      document.head.insertAdjacentHTML('beforeend', '<meta name="octolytics-dimension-repository_id" content="123">' +
        '<meta name="hovercard-subject-tag" content="issue:456">');
      main.innerHTML = wiki ?
        '<form data-preview-url="/acme/workspace/wiki/_preview"><input class="js-data-preview-url-csrf" value="wiki-preview-token">' +
        '<select id="wiki_format"><option>markdown</option><option>asciidoc</option></select><div><textarea id="gollum-editor-body"></textarea></div></form>' :
        '<div><textarea name="issue[body]"></textarea></div>';
    }, wiki);
    await page.locator('textarea').fill('## Tasks\n- [x] Done');
    const pane = page.getByRole('region', { name: 'Markdown preview' });
    await expect(pane.getByRole('checkbox')).toBeChecked();
    await expect(pane.locator('h2')).toHaveAttribute('data-refine-line', '0');
    await expect(pane.locator('p')).toHaveText(wiki ? 'markdown' : 'Issue');
    await expect(pane.getByRole('link')).toHaveAttribute('href', baseURL + (wiki ? '/wiki/Other' : '/issues/Other'));
    await expect(pane.getByRole('link')).toHaveAttribute('target', '_blank');
    if (wiki) {
      await page.locator('#wiki_format').selectOption('asciidoc');
      await expect(pane.locator('p')).toHaveText('asciidoc');
    }
    await page.unroute(endpoint);
    await page.route(endpoint, route => route.fulfill({ status: 503 }));
    await page.locator('textarea').fill('**Updated draft**');
    await expect(pane.locator('strong')).toHaveText('Updated draft');
    await expect(pane).toHaveAttribute('data-local-preview', /Local preview/);
    if (!wiki) {
      const retainedPreview = await page.evaluate(() => {
        history.pushState({}, '', './43');
        document.dispatchEvent(new Event('turbo:load'));
        return !!document.querySelector('.refine-split-preview');
      });
      expect(retainedPreview).toBe(false);
      // The new issue may render before the previous form has been removed.
      await page.locator('main').evaluate(main => {
        main.insertAdjacentHTML('beforeend', '<div id="new-form"><textarea name="body">New form</textarea></div>');
      });
      await expect(page.locator('#new-form .refine-split-preview')).toHaveText('New form');
      await expect(pane).toHaveCount(1);
      await page.locator('#new-form').evaluate(form => form.remove());
      await page.locator('textarea').fill('Next issue');
      await expect(pane).toHaveText('Next issue');
    }
  });
}

test('live updates do not block previews and form resets discard unsent drafts', async ({ page, context }) => {
  const options = await optionsFor(await popupFor(context));
  await options.getByLabel('Side-by-side Markdown preview').check();
  const sent: string[] = [];
  await page.route('https://github.com/preview', async route => {
    sent.push(route.request().postData() ?? '');
    await route.fulfill({ contentType: 'text/html', body: '<p>Rendered</p>' });
  });
  await page.goto(baseURL + '/issues/42');
  await page.locator('main').evaluate(main => {
    main.innerHTML = '<span></span><form><div><textarea name="issue[body]"></textarea></div></form>';
    const ticker = main.querySelector('span')!;
    const interval = setInterval(() => { ticker.textContent = String(performance.now()); }, 25);
    document.addEventListener('stop-ticker', () => clearInterval(interval), { once: true });
  });
  const pane = page.locator('.refine-split-preview');
  await expect(pane).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event('stop-ticker')));
  await page.locator('textarea').fill('Discard this');
  await expect(pane).toHaveText('Discard this');
  await page.locator('form').evaluate(form => form.reset());
  await expect(pane).toBeEmpty();
  await page.locator('textarea').fill('Keep this');
  await expect(pane).toHaveText('Rendered');
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain('Keep this');
});

test('server-only markup preserves scroll anchors on subsequent blocks', async ({ page, context }) => {
  const options = await optionsFor(await popupFor(context));
  await options.getByLabel('Side-by-side Markdown preview').check();
  await page.route('https://github.com/preview', route => route.fulfill({
    contentType: 'text/html', body: '<details><summary>Details</summary></details><h2>Next</h2><p>Final</p>',
  }));
  await page.goto(baseURL + '/issues/42');
  await page.locator('main').evaluate(main => {
    main.innerHTML = '<div><textarea name="issue[body]"></textarea></div>';
    main.querySelector('textarea')!.value = '<details><summary>Details</summary></details>\n\n## Next\n\nFinal';
  });
  const pane = page.getByRole('region', { name: 'Markdown preview' });
  await expect(pane.locator('details')).toHaveCount(1);
  await expect(pane.locator('h2')).toHaveAttribute('data-refine-line', '2');
  await expect(pane.locator('p')).toHaveAttribute('data-refine-line', '4');
});

test('scroll aligns Markdown sections in both directions despite collapsed blank lines', async ({ page, context }) => {
  const options = await optionsFor(await popupFor(context));
  await options.getByLabel('Side-by-side Markdown preview').check();
  await page.goto(baseURL + '/wiki/Guide/_edit');
  await page.locator('main').evaluate(main => {
    main.innerHTML = '<div><textarea id="gollum-editor-body" style="height:140px;padding:0;line-height:20px"></textarea></div>';
    main.querySelector('textarea')!.value = '# Start' + '\n'.repeat(80) + '# Target\n\n' +
      Array.from({ length: 50 }, (_, i) => '## Section ' + i).join('\n\n');
  });
  const editor = page.locator('textarea');
  const pane = page.getByRole('region', { name: 'Markdown preview' });
  const heading = pane.getByRole('heading', { name: 'Target', exact: true });
  await expect(heading).toHaveCount(1);
  await editor.evaluate(el => { el.scrollTop = 80 * 20; });
  await expect.poll(() => heading.evaluate(el => {
    const pane = el.parentElement!;
    return Math.abs(el.getBoundingClientRect().top - pane.getBoundingClientRect().top - pane.clientTop);
  })).toBeLessThan(2);
  await pane.getByRole('heading', { name: 'Section 12', exact: true }).evaluate(el => {
    const pane = el.parentElement!;
    pane.scrollTop += el.getBoundingClientRect().top - pane.getBoundingClientRect().top - pane.clientTop;
  });
  await expect.poll(() => editor.evaluate(el => Math.abs(el.scrollTop - (82 + 12 * 2) * 20))).toBeLessThan(2);
  await editor.fill('Wrapped source text '.repeat(150) + '\n\n# After wrap\n\n' + 'More text\n\n'.repeat(40));
  const afterWrap = pane.getByRole('heading', { name: 'After wrap' });
  await expect(afterWrap).toHaveCount(1);
  for (const width of [1200, 760]) {
    await page.setViewportSize({ width, height: 800 });
    // Measure the wrapped prefix with a native textarea independent of the extension.
    await editor.evaluate(el => {
      const probe = el.cloneNode(false) as HTMLTextAreaElement;
      probe.removeAttribute('id');
      probe.style.cssText += ';position:fixed;visibility:hidden;border:0;height:0;overflow:hidden;box-sizing:content-box';
      probe.style.width = el.clientWidth + 'px';
      probe.value = el.value.split('# After wrap')[0] + 'X';
      document.body.append(probe);
      el.scrollTop = probe.scrollHeight - 20;
      probe.remove();
    });
    await expect.poll(() => afterWrap.evaluate(el => {
      const pane = el.parentElement!;
      return Math.abs(el.getBoundingClientRect().top - pane.getBoundingClientRect().top - pane.clientTop);
    })).toBeLessThan(2);
  }
});

test('editor width follows page overrides and shared settings with and without split preview', async ({ page, context }) => {
  const options = await optionsFor(await popupFor(context));
  const split = options.getByLabel('Side-by-side Markdown preview');
  await options.evaluate(() => chrome.storage.local.set({
    'refine:width': 'wide', 'refine:width:issues': 960, 'refine:width:wiki': 1024,
  }));
  await page.setViewportSize({ width: 1920, height: 900 });
  for (const [path, field, limit] of [
    ['/issues/42', 'name="issue[body]"', 960],
    ['/issues/new', 'name="issue[body]"', 960],
    ['/wiki/Guide/_edit', 'id="gollum-editor-body"', 1024],
    ['/wiki/_new', 'id="gollum-editor-body"', 1024],
    ['/edit/main/README.md', 'id="code-editor"', 1600],
  ] as const) {
    await split.uncheck();
    await page.goto(baseURL + path);
    await page.locator('main').evaluate((main, attribute) => {
      main.style.padding = '0';
      main.innerHTML = '<div data-width="large" style="max-width:800px;margin:auto"><form>' +
        '<textarea style="width:100%;box-sizing:border-box" ' + attribute + '>draft</textarea></form></div>';
    }, field);
    const editor = page.locator('textarea');
    await expect(editor).toHaveCSS('width', limit + 'px');
    await split.check();
    await expect(editor).toHaveCSS('width', limit / 2 + 'px');
    await expect(page.getByRole('region', { name: 'Markdown preview' })).toBeVisible();
  }
  await options.evaluate(() => chrome.storage.local.set({ 'refine:width': 'full' }));
  await expect(page.locator('form')).toHaveCSS('width', '1920px');
  await options.evaluate(() => chrome.storage.local.set({ 'refine:width': 'default' }));
  await expect(page.locator('form')).toHaveCSS('width', '800px');
  await expect(page.locator('textarea')).toHaveValue('draft');
});

test('Reset restores fresh-install settings on open pages and after reopening the popup', async ({ page, context }) => {
  await open(page);
  const popup = await popupFor(context);
  const options = await optionsFor(popup);
  await popup.evaluate(() => chrome.storage.local.set({
    'refine:width': 'wide', 'refine:wide': true, 'refine:focus': true, 'refine:fontSize': 20,
  }));
  await expect(page.locator('.markdown-body')).toHaveCSS('font-size', '20px');
  await popup.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(popup.getByRole('radio', { name: 'Default' })).toBeChecked();
  await expect(page.locator('.markdown-body')).toHaveCSS('font-size', '14px');
  await expect(page.locator('.container-xl')).toHaveCSS('max-width', '1100px');
  await expect(page.locator('.discussion-sidebar')).toBeVisible();
  await popup.reload();
  await expect(popup.getByRole('radio', { name: 'Default' })).toBeChecked();
  await expect(popup.getByLabel('Focus', { exact: true })).not.toBeChecked();
  await expect(options.getByLabel('Font size')).toHaveValue('default');
});

test('page widths inherit, override, persist and reset independently', async ({ page, context }) => {
  await open(page, '/issues');
  const pr = await context.newPage(); await open(pr, '/pulls');
  const wiki = await context.newPage(); await open(wiki, '/wiki');
  const popup = await popupFor(context);
  const optionsOpened = context.waitForEvent('page');
  await popup.getByRole('link', { name: 'Page options' }).click();
  const options = await optionsOpened;
  const shared = options.getByRole('slider', { name: 'Shared page width' });
  const pulls = options.getByLabel('Pull requests');
  const wikiWidth = options.getByLabel('Wiki', { exact: true });
  await shared.press('ArrowRight');
  await pulls.press('End');
  await wikiWidth.press('ArrowRight');
  await expect(page.locator('.container-xl')).toHaveCSS('max-width', '960px');
  await expect(pr.locator('.container-xl')).toHaveCSS('max-width', 'none');
  await expect(wiki.locator('.container-xl')).toHaveCSS('max-width', '1100px');
  await page.evaluate(() => history.pushState({}, '', '/acme/workspace/pull/7/files'));
  await expect(page.locator('.container-xl')).toHaveCSS('max-width', 'none');
  await options.reload();
  await expect(pulls).toHaveAttribute('aria-valuetext', 'Full width');
  await expect(wikiWidth).toHaveAttribute('aria-valuetext', 'Default');
  await options.locator('#app').screenshot({ path: 'artifacts/page-options.png' });
  await options.setViewportSize({ width: 320, height: 640 });
  expect(await options.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await pulls.press('Home');
  await expect(pr.locator('.container-xl')).toHaveCSS('max-width', '960px');
  await shared.press('End');
  await expect(pulls).toHaveAttribute('aria-valuetext', 'Use shared · Full width');
  await expect(pr.locator('.container-xl')).toHaveCSS('max-width', 'none');
  await expect(wiki.locator('.container-xl')).toHaveCSS('max-width', '1100px');
  const all = popup.getByRole('group', { name: 'Page width' });
  await expect(all.getByRole('radio', { checked: true })).toHaveCount(0);
  await all.getByRole('radio', { name: 'Full width' }).check();
  await expect(wikiWidth).toHaveValue('0');
  await expect(wiki.locator('.container-xl')).toHaveCSS('max-width', 'none');
  await popup.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(wikiWidth).toHaveValue('0');
  await expect(pr.locator('.container-xl')).toHaveCSS('max-width', '1100px');
});

test('Discussions and Wiki have independent widths and can return to the shared setting', async ({ page, context }) => {
  const popup = await popupFor(context);
  const options = await context.newPage();
  await options.goto(new URL('options.html', popup.url()).href);
  const wiki = await context.newPage();
  await open(wiki, '/wiki/Layout-example');
  await popup.getByRole('radio', { name: 'Wide' }).check();
  const discussions = options.getByRole('slider', { name: 'Discussions' });
  await discussions.press('End');
  for (const path of ['/discussions', '/discussions/categories/ideas', '/discussions/42']) {
    await open(page, path);
    await expect(page.locator('.container-xl')).toHaveCSS('max-width', 'none');
    await expect(wiki.locator('.container-xl')).toHaveCSS('max-width', '1600px');
  }
  await options.reload();
  await expect(discussions).toHaveAttribute('aria-valuetext', 'Full width');
  await discussions.press('Home');
  await expect(page.locator('.container-xl')).toHaveCSS('max-width', '1600px');
  await page.goto(baseURL + '/discussions/new');
  await expect(page.locator('html')).not.toHaveClass(/refine-active/);
});

test('a delayed popup refresh cannot overwrite a more recent width', async ({ context }) => {
  const popup = await popupFor(context);
  await popup.evaluate(() => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    document.addEventListener('release-query', release, { once: true });
    let first = true;
    Object.defineProperty(chrome.tabs, 'query', { value: async (info: chrome.tabs.QueryInfo) => {
      if (first) {
        first = false;
        document.body.dataset.queryPending = 'true';
        await gate;
      }
      return query(info);
    } });
  });
  await popup.evaluate(() => chrome.storage.local.set({ 'refine:width': 'wide' }));
  await expect(popup.locator('body')).toHaveAttribute('data-query-pending', 'true');
  await popup.evaluate(() => chrome.storage.local.set({ 'refine:width': 'full' }));
  const shared = popup.getByRole('group', { name: 'Page width' });
  await expect(shared.getByRole('radio', { name: 'Full width' })).toBeChecked();
  await popup.evaluate(() => document.dispatchEvent(new Event('release-query')));
  // A later API round trip lets the released query finish before inspecting the UI.
  await popup.evaluate(() => chrome.tabs.query({ active: true }));
  await expect(shared.getByRole('radio', { name: 'Full width' })).toBeChecked();
});

test('a successful retry clears a save error in the popup', async ({ context }) => {
  const popup = await popupFor(context);
  await popup.evaluate(() => {
    const local = chrome.storage.local;
    const original = local.set;
    Object.defineProperty(local, 'set', { configurable: true, value: async () => {
      Object.defineProperty(local, 'set', { configurable: true, value: original });
      throw new Error('Temporary write failure');
    } });
  });
  const shared = popup.getByRole('group', { name: 'Page width' });
  await shared.getByRole('radio', { name: 'Wide' }).click();
  await expect(popup.getByRole('status')).toContainText('Could not save');
  await expect(shared.getByRole('radio', { name: 'Default' })).toBeChecked();
  await shared.getByRole('radio', { name: 'Wide' }).click();
  await expect.poll(() => popup.evaluate(async () => (await chrome.storage.local.get('refine:width'))['refine:width'])).toBe('wide');
  await expect(popup.getByRole('status')).toBeHidden();
});

test('a stored numeric 1600 uses the same width as Wide in settings and on the page', async ({ page, context }) => {
  const popup = await popupFor(context);
  await popup.evaluate(() => chrome.storage.local.set({
    'refine:wide': true, 'refine:width': 1600, 'refine:width:pulls': 1600,
  }));
  await page.setViewportSize({ width: 2400, height: 900 });
  await open(page);
  const options = await optionsFor(popup);
  await expect(page.locator('.container-xl')).toHaveCSS('width', '1600px');
  await expect(options.getByLabel('Shared page width')).toHaveAttribute('aria-valuetext', '1600 px');
  await expect(options.getByLabel('Pull requests')).toHaveAttribute('aria-valuetext', '1600 px');
  await options.getByLabel('Shared page width').press('End');
  await expect(page.locator('.container-xl')).toHaveCSS('max-width', 'none');
  await open(page, '/compare/a...b');
  await expect(page.locator('.container-xl')).toHaveCSS('width', '1600px');
  await expect(options.getByLabel('Compare & commits')).toHaveAttribute('aria-valuetext', 'Use PR · 1600 px');
});

test('width modes on an ultrawide screen preserve the legacy preference', async ({ page, context }) => {
  await page.setViewportSize({ width: 2560, height: 1000 });
  await open(page);
  const popup = await popupFor(context);
  const options = await optionsFor(popup);
  const width = popup.getByRole('group', { name: 'Page width' });
  const container = page.locator('.container-xl');
  for (const legacy of [false, true]) {
    await popup.evaluate(value => chrome.storage.local.set({ 'refine:wide': value }), legacy);
    await expect(width.getByRole('radio', { checked: true })).toHaveValue(legacy ? 'full' : 'default');
  }
  for (const [mode, pixels] of [['default', 1100], ['wide', 1600], ['full', 2504]] as const) {
    await width.locator('input[value=' + mode + ']').check();
    await expect(container).toHaveCSS('width', pixels + 'px');
  }
  await options.getByLabel('Font size').selectOption('13');
  await options.reload();
  await expect(options.getByLabel('Font size')).toHaveValue('13');
  await expect(page.locator('.markdown-body')).toHaveCSS('font-size', '13px');
});

test('client-side navigation removes styling from unsupported pages and editors', async ({ page, context }) => {
  await open(page);
  const popup = await popupFor(context);
  const options = await optionsFor(popup);
  await options.getByLabel('Font size').selectOption('16');
  for (const path of ['/branches', '/issues/new', '/wiki/_new', '/wiki/Guide/_edit']) {
    await page.evaluate(path => { history.pushState({}, '', '/acme/workspace' + path); document.dispatchEvent(new Event('turbo:load')); }, path);
    await expect(page.locator('html')).not.toHaveClass(/refine-active|refine-wide|refine-focus/);
    await expect(page.locator('.container-xl')).toHaveCSS('max-width', '1100px');
    await expect(page.locator('.markdown-body')).toHaveCSS('font-size', '14px');
  }
  await page.evaluate(() => { history.pushState({}, '', '/acme/workspace/pull/7'); document.dispatchEvent(new Event('turbo:load')); });
  await expect(page.locator('.markdown-body')).toHaveCSS('font-size', '16px');
  await page.evaluate(() => { history.pushState({}, '', '/acme/workspace/wiki/Guide'); document.querySelector('main')!.append(document.createElement('div')); });
  await expect(page.locator('html')).toHaveClass(/refine-active/);
});

test('README width and font follow settings inside the signed-in repository pane', async ({ page, context }) => {
  await page.route(baseURL, route => route.fulfill({ contentType: 'text/html', body: `
    <style>[data-width="large"] { max-width: 800px } .markdown-body { font-size: 14px }</style>
    <main id="ui-service-main-content"><div id="repos-split-pane-content">
      <div data-width="large"><article class="markdown-body"><p>README</p></article></div>
    </div></main>` }));
  await page.goto(baseURL);
  const article = page.locator('article');
  const popup = await popupFor(context);
  const options = await optionsFor(popup);
  await options.getByLabel('Font size').selectOption('20');
  await popup.getByRole('radio', { name: 'Full width' }).check();
  await expect(article.locator('p')).toHaveCSS('font-size', '20px');
  await expect.poll(() => article.evaluate(el => el.clientWidth)).toBeGreaterThan(800);
  await popup.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(article.locator('p')).toHaveCSS('font-size', '14px');
  await expect(article).toHaveCSS('width', '800px');
});

test('a centered wide README clears the full repository sidebar as its sections resize', { tag: '@compat' }, async ({ page, context }) => {
  await page.route(baseURL, route => route.fulfill({ contentType: 'text/html', body: `
    <style>
      .container-xl { display: flex; max-width: 1100px; margin: auto; gap: 16px }
      [data-component="SplitPageLayout.Content"] { flex: 1; min-width: 0 }
      #folders-and-files { height: 80px }
      aside { width: 240px }
      aside section { padding: 20px }
    </style>
    <main id="repos-split-pane-content"><div data-component="SplitPageLayout" class="container-xl">
      <div data-component="SplitPageLayout.Content"><div id="folders-and-files">Files</div>
        <div><div><div class="js-snippet-clipboard-copy-unpositioned"><article class="markdown-body">README</article></div></div></div>
      </div>
      <aside><div hidden data-component="PageLayout.HorizontalDivider"></div>
        <div data-component="SplitPageLayout.Pane"><section>About</section><section>Releases</section><section>Packages</section><section>Contributors</section></div>
      </aside>
    </div></main>` }));
  await page.goto(baseURL);
  const popup = await popupFor(context);
  await popup.getByRole('radio', { name: 'Full width' }).check();
  const panel = page.locator('.refine-overview-readme');
  const clearance = () => panel.evaluate(el => el.getBoundingClientRect().top -
    document.querySelector('aside section:last-child')!.getBoundingClientRect().bottom);
  await expect.poll(clearance).toBe(16);
  await page.locator('aside section').first().evaluate(el => { el.style.height = '320px'; });
  await expect.poll(clearance).toBe(16);
  await page.locator('aside section').first().evaluate(el => { el.style.height = ''; });
  await expect.poll(clearance).toBe(16);
  const box = await panel.boundingBox();
  expect(box!.x + box!.width / 2).toBeCloseTo(page.viewportSize()!.width / 2, 0);
  // A replacement split layout may no longer carry Primer's container-xl class.
  await page.locator('.container-xl').evaluate(layout => {
    const replacement = layout.cloneNode(true) as HTMLElement;
    replacement.removeAttribute('class');
    replacement.style.cssText = 'display:flex;max-width:1100px;margin:auto;gap:16px';
    const readme = replacement.querySelector('.refine-overview-readme')!;
    readme.removeAttribute('class');
    readme.removeAttribute('style');
    layout.replaceWith(replacement);
  });
  await expect(panel).toHaveCount(1);
  await expect.poll(clearance).toBe(16);
  await popup.getByRole('radio', { name: 'Default' }).check();
  await expect(panel).toHaveCount(0);
});

test('documents and diffs follow options and restore preferences across OFF and ON', async ({ page, context }) => {
  const popup = await popupFor(context);
  const options = await context.newPage();
  await options.goto(new URL('options.html', popup.url()).href);
  await options.getByLabel('Pull requests').press('ArrowRight');
  await options.getByLabel('Pull requests').press('ArrowRight');
  await options.getByLabel('README & Markdown').press('End');
  await options.getByLabel('Font size').selectOption('19');
  for (const path of ['', '/tree/main', '/tree/main/docs', '/blob/main/docs/Guide.MD']) {
    await open(page, path);
    await expect(page.locator('article')).toHaveCSS('font-size', '19px');
    await expect(page.locator('article')).toHaveCSS('max-width', 'none');
    await expect(page.locator('.container-xl')).toHaveCSS('max-width', '1100px');
  }
  const diff = await context.newPage();
  await open(diff, '/compare/v1...v2');
  await expect(diff.locator('.container-xl')).toHaveCSS('max-width', '960px');
  await diff.evaluate(() => history.pushState({}, '', '/acme/workspace/commit/012abcd'));
  await options.getByLabel('Compare & commits').press('End');
  await expect(diff.locator('.container-xl')).toHaveCSS('max-width', 'none');
  await popup.getByLabel('Enable extension').uncheck();
  await expect(page.locator('article')).toHaveCSS('font-size', '14px');
  await expect(diff.locator('.container-xl')).toHaveCSS('max-width', '1100px');
  await popup.reload();
  await expect(popup.getByLabel('Enable extension')).not.toBeChecked();
  await popup.getByLabel('Enable extension').check();
  await expect(diff.locator('.container-xl')).toHaveCSS('max-width', 'none');
  await expect(page.locator('article')).toHaveCSS('font-size', '19px');
  await page.goto(baseURL + '/blob/main/app.ts');
  await expect(page.locator('html')).not.toHaveClass(/refine-active/);
  await open(page, '/blob/main/guide.md');
  const article = page.locator('article');
  await expect.poll(() => article.evaluate(el =>
    el.getBoundingClientRect().width - el.parentElement!.getBoundingClientRect().width)).toBe(0);
  for (const path of ['/notifications/subscriptions', '/site_admin/stats', '/enterprises/acme']) {
    await page.goto('https://github.com' + path);
    await expect(page.locator('html')).not.toHaveClass(/refine-active/);
  }
});

test('history-only navigation updates reading styles for wiki articles and editors', async ({ page, context }) => {
  await open(page);
  const popup = await popupFor(context);
  const options = await optionsFor(popup);
  await options.getByLabel('Font size').selectOption('16');
  const body = page.locator('.markdown-body');
  await page.evaluate(() => history.pushState({}, '', 'https://github.com/acme/workspace/wiki/_new'));
  await expect(body).toHaveCSS('font-size', '14px');
  for (const title of ['new', 'edit']) {
    await page.evaluate(title => history.replaceState({}, '', './' + title), title);
    await expect(body).toHaveCSS('font-size', '16px');
    await page.evaluate(title => history.replaceState({}, '', './' + title + '/_edit'), title);
    await expect(body).toHaveCSS('font-size', '14px');
    await page.evaluate(() => history.replaceState({}, '', '../_new'));
  }
  await page.goBack();
  await expect(body).toHaveCSS('font-size', '16px');
});

test('PR files and changes follow the PR setting across layout replacements', { tag: '@compat' }, async ({ page, context }) => {
  await page.setViewportSize({ width: 2400, height: 900 });
  await open(page, '/pull/7/files');
  const popup = await popupFor(context);
  await page.locator('main').evaluate(main => {
    main.style.padding = '0 32px';
    main.innerHTML = '<div id="files_bucket"><div class="Layout"><div class="Layout-main">Diff</div>' +
      '<aside class="Layout-sidebar">File tree</aside></div></div>';
  });
  const files = page.locator('#files_bucket');
  await expect(files).toHaveCSS('width', '2336px');
  await popup.evaluate(() => chrome.storage.local.set({ 'refine:width:pulls': 960, 'refine:width:diff': 1024 }));
  await expect(files).toHaveCSS('width', '960px');
  expect((await files.boundingBox())!.x).toBe(720);
  await expect(page.locator('aside')).toBeVisible();
  await expect(page.locator('.Layout-main')).toHaveCSS('width', '742px');
  await page.evaluate(() => {
    history.pushState({}, '', '/acme/workspace/pull/7/changes');
    document.querySelector('main')!.innerHTML =
      '<div id="diff-comparison-viewer-container" style="max-width:1280px">Changes</div>';
  });
  const viewer = page.locator('#diff-comparison-viewer-container');
  await expect(viewer).toHaveCSS('width', '960px');
  for (const [mode, width] of [['Wide', 1600], ['Full width', 2336], ['Default', 1280]] as const) {
    await popup.getByRole('radio', { name: mode, exact: true }).check();
    await expect(viewer).toHaveCSS('width', width + 'px');
  }
});

test('issue content and Focus survive renamed classes and a wrapped thread', { tag: '@compat' }, async ({ page, context }) => {
  await open(page);
  const popup = await popupFor(context);
  await page.locator('main').evaluate(main => {
    main.innerHTML = `<div data-testid="issue-artifacts-panel-layout">
      <section style="max-width:1120px;margin:auto;box-sizing:border-box;padding:0 24px">
        <div style="display:grid;grid-template-columns:1fr 240px">
          <div><div data-testid="issue-viewer-issue-container">Thread</div></div>
          <aside data-testid="issue-viewer-metadata-container">Labels</aside>
        </div>
      </section>
    </div>`;
  });
  const thread = page.getByText('Thread', { exact: true });
  await expect(thread).toHaveCSS('width', '832px');
  await popup.getByRole('radio', { name: 'Full width' }).check();
  await expect(thread).toHaveCSS('width', '1116px');
  await popup.getByLabel('Focus', { exact: true }).check();
  await expect(thread).toHaveCSS('width', '1368px');
  await popup.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(thread).toHaveCSS('width', '832px');
});

test('classic README can be the Markdown body under a main landmark without PJAX', { tag: '@compat' }, async ({ page, context }) => {
  await open(page, '');
  const popup = await popupFor(context);
  await page.locator('main').evaluate(main => {
    main.removeAttribute('id');
    main.innerHTML = `<div class="container-xl"><div class="Layout"><div class="Layout-main" style="padding-left:24px">
      <div id="files">Files</div><article id="readme" class="markdown-body">README</article>
    </div><aside class="Layout-sidebar"><div style="height:180px">About</div></aside></div></div>`;
  });
  const readme = page.locator('#readme');
  const fileWidth = await page.locator('#files').evaluate(el => el.clientWidth);
  await popup.evaluate(() => chrome.storage.local.set({ 'refine:width': 'full', 'refine:fontSize': 19 }));
  await expect(readme).toHaveClass(/refine-overview-readme/);
  await expect(readme).toHaveCSS('font-size', '19px');
  await expect.poll(() => readme.evaluate(el => el.getBoundingClientRect().width)).toBe(1408);
  await expect.poll(() => readme.evaluate(el => el.getBoundingClientRect().left)).toBe(16);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);
  expect(await page.locator('#files').evaluate(el => el.clientWidth)).toBe(fileWidth);
  expect((await readme.boundingBox())!.y).toBeGreaterThanOrEqual((await page.locator('aside div').boundingBox())!.y + 180);
  await popup.evaluate(() => chrome.storage.local.set({ 'refine:width:markdown': 960 }));
  await expect.poll(() => readme.evaluate(el => el.getBoundingClientRect().width)).toBe(960);
  await expect.poll(() => readme.evaluate(el => el.getBoundingClientRect().left)).toBe(240);
  await popup.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(readme).not.toHaveClass(/refine-overview-readme/);
  await expect(readme).toHaveCSS('font-size', '14px');
  await expect.poll(() => readme.evaluate(el => el.getBoundingClientRect().width)).toBe(fileWidth);
});

test('classic repository layouts keep files and conversations visible', { tag: '@compat' }, async ({ page, context }) => {
  const popup = await popupFor(context);
  const options = await optionsFor(popup);
  await popup.getByRole('radio', { name: 'Full width' }).check();
  await options.getByLabel('Font size').selectOption('19');
  await open(page, '');
  await page.locator('main').evaluate(main => {
    main.innerHTML = `<div class="container-xl"><div class="Layout">
      <div class="Layout-main"><table><tr><td>Files</td></tr></table>
        <div id="readme"><div class="markdown-body">README</div></div>
      </div><aside class="Layout-sidebar"><div style="height:200px">About</div></aside>
    </div></div>`;
  });
  await expect(page.locator('#readme')).toHaveClass(/refine-overview-readme/);
  await expect(page.locator('.markdown-body')).toHaveCSS('font-size', '19px');
  await expect(page.locator('.container-xl')).toHaveCSS('width', '1100px');
  await expect.poll(() => page.locator('#readme').evaluate(el =>
    Math.floor(el.getBoundingClientRect().top - document.querySelector('aside div')!.getBoundingClientRect().bottom))).toBe(16);
  await open(page, '/blob/main/Guide.md');
  await page.locator('main').evaluate(main => {
    main.innerHTML = '<div class="container" style="width:980px"><div class="file"><div class="markdown-body">Guide</div></div></div>';
  });
  await expect(page.locator('.container')).toHaveCSS('width', '1384px');
  await expect(page.locator('.markdown-body')).toHaveCSS('font-size', '19px');
  // A standalone file can use the same #readme structure as the repository overview.
  await page.locator('.container').evaluate(container => {
    container.innerHTML = '<div class="Layout-main"><div id="readme"><div class="markdown-body">Guide</div></div></div>';
  });
  await expect(page.locator('#readme')).toHaveCSS('width', '1384px');
  await expect(page.locator('#readme')).not.toHaveClass(/refine-overview-readme/);
  await open(page, '/pull/7');
  await page.locator('main').evaluate(main => {
    main.innerHTML = '<div id="discussion_bucket"><div class="col-md-9" style="width:75%">Thread</div><div id="pr-conversation-sidebar">Labels</div></div>';
  });
  await popup.getByLabel('Focus', { exact: true }).check();
  await expect(page.locator('#pr-conversation-sidebar')).toBeHidden();
  await expect(page.locator('.col-md-9')).toHaveCSS('width', '1384px');
  await popup.getByLabel('Focus', { exact: true }).uncheck();
  await expect(page.locator('#pr-conversation-sidebar')).toBeVisible();
});

test('classic Wiki preview reads sibling controls from the editor form', { tag: '@compat' }, async ({ page, context }) => {
  const options = await optionsFor(await popupFor(context));
  await options.getByLabel('Editor height').selectOption('320');
  await options.getByLabel('Side-by-side Markdown preview').check();
  await page.route(baseURL + '/wiki/preview/', async route => {
    const headers = route.request().headers();
    const body = await new Response(route.request().postDataBuffer(), {
      headers: { 'Content-Type': headers['content-type'] },
    }).formData();
    expect(headers['x-requested-with']).toBe('XMLHttpRequest');
    expect(body.get('authenticity_token')).toBe('preview-token');
    await route.fulfill({ contentType: 'text/html', body: '<p>' + body.get('path') + ' ' + body.get('wiki_format') + '</p>' });
  });
  await page.goto(baseURL + '/wiki/Guide/_edit');
  await page.locator('main').evaluate(main => {
    main.innerHTML = `<form><input name="authenticity_token" value="save-token">
      <input type="hidden" class="js-path" value="Guide">
      <input class="js-data-preview-url-csrf" value="preview-token">
      <select id="gollum-editor-format"><option>asciidoc</option><option>markdown</option></select>
      <div data-preview-url="/acme/workspace/wiki/preview/"><textarea name="gollum:body">Draft</textarea></div></form>`;
  });
  await expect(page.locator('textarea')).toHaveCSS('height', '320px');
  await expect(page.locator('.refine-split-preview')).toHaveText('Guide asciidoc');
  await page.locator('select').selectOption('markdown');
  await expect(page.locator('.refine-split-preview')).toHaveText('Guide markdown');
});

test('enterprise access is scoped to one host, survives reset and can be removed', { tag: '@compat' }, async ({ page, context }) => {
  const host = 'git.corp.test';
  const issueURL = 'https://' + host + '/acme/workspace/issues/42';
  await context.route('https://*.corp.test/**', route => route.fulfill({ contentType: 'text/html', body: fixture }));
  await page.goto(issueURL);
  const other = await context.newPage();
  await other.goto(issueURL.replace(host, 'other.corp.test'));
  const popup = await popupFor(context);
  const options = await optionsFor(popup);
  // The test opens popup.html as a tab. Supply the URL that activeTab provides to a toolbar popup.
  await popup.addInitScript(url => {
    Object.defineProperty(chrome.tabs, 'query', { value: async () => [{ url }] });
  }, issueURL);
  await popup.reload();
  const enable = popup.getByRole('button', { name: 'Enable on this site' });
  await expect(popup.getByText(host, { exact: true })).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/refine-active/);
  await popup.evaluate(() => {
    Object.defineProperty(chrome.permissions, 'request', { value: async () => false, configurable: true });
  });
  await enable.click();
  await expect(popup.getByRole('status')).toHaveText('Site access was not granted.');
  await expect(page.locator('html')).not.toHaveClass(/refine-active/);
  await popup.reload();
  const observer = await context.newPage();
  await observer.addInitScript(url => {
    Object.defineProperty(chrome.tabs, 'query', { value: async () => [{ url }] });
  }, issueURL);
  await observer.goto(popup.url());
  await expect(observer.getByRole('button', { name: 'Enable on this site' })).toBeVisible();
  // Headless Edge has no clickable native permission prompt. Grant the requested
  // host through its extension manager in this disposable profile.
  const manager = await context.newPage();
  await manager.goto('edge://extensions');
  const extensionId = new URL(popup.url()).hostname;
  await manager.evaluate(async ({ id, pattern }) => {
    const managerApi = chrome as typeof chrome & {
      developerPrivate: { addHostPermission(id: string, pattern: string): Promise<void> };
    };
    await managerApi.developerPrivate.addHostPermission(id, pattern);
  }, { id: extensionId, pattern: 'https://' + host + '/*' });
  await enable.click();
  const disable = popup.getByRole('button', { name: 'Disable on this site' });
  await expect(disable).toBeVisible();
  await expect(observer.getByRole('button', { name: 'Disable on this site' })).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/refine-active/);
  await expect(other.locator('html')).not.toHaveClass(/refine-active/);
  // A legacy shell can constrain the repository before the main landmark.
  await page.locator('main').evaluate(main => {
    const shell = document.createElement('div');
    shell.className = 'container-xl';
    const wrapper = document.createElement('div');
    wrapper.setAttribute('role', 'main');
    wrapper.id = 'repo-content-pjax-container';
    const container = main.querySelector<HTMLElement>('.container-xl')!;
    container.className = 'container';
    container.style.width = '980px';
    wrapper.append(container);
    shell.append(wrapper);
    main.replaceWith(shell);
  });
  const container = page.locator('[role="main"] .container');
  await page.setViewportSize({ width: 2200, height: 1000 });
  await popup.getByRole('radio', { name: 'Wide' }).check();
  await expect(container).toHaveCSS('width', '1600px');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(container).toHaveCSS('width', '1440px');
  await popup.getByRole('radio', { name: 'Full width' }).check();
  await expect(container).toHaveCSS('width', '1440px');
  await popup.getByRole('radio', { name: 'Default' }).check();
  await expect(container).toHaveCSS('width', '980px');
  await options.getByLabel('Font size').selectOption('19');
  await expect(page.locator('.markdown-body')).toHaveCSS('font-size', '19px');
  await page.reload();
  await expect(page.locator('.markdown-body')).toHaveCSS('font-size', '19px');
  // Nested Primer and React wrappers can each constrain the thread, even without an editor.
  await page.setViewportSize({ width: 2200, height: 1000 });
  await page.locator('main').evaluate(main => {
    main.style.padding = '0';
    main.innerHTML = `<div data-width="large" style="max-width:1280px;margin:auto">
      <div style="max-width:1120px;margin:auto">
        <div style="display:grid;grid-template-columns:1fr 220px">
          <div data-testid="issue-viewer-issue-container"><div id="issue-body-viewer">Thread</div></div>
          <aside data-testid="issue-viewer-metadata-container">Labels</aside>
        </div>
      </div>
    </div>`;
  });
  const thread = page.locator('#issue-body-viewer');
  await expect(thread).toHaveCSS('width', '900px');
  const focus = popup.getByLabel('Focus', { exact: true });
  await focus.check();
  await expect(page.locator('aside')).toBeHidden();
  await expect(thread).toHaveCSS('width', '1120px');
  await focus.uncheck();
  await expect(thread).toHaveCSS('width', '900px');
  for (const [mode, pixels] of [['Wide', 1368], ['Full width', 1968], ['Default', 900]] as const) {
    await popup.getByRole('radio', { name: mode, exact: true }).check();
    await expect(thread).toHaveCSS('width', pixels + 'px');
  }
  const enterpriseEndpoint = 'https://' + host + '/preview';
  await page.route(enterpriseEndpoint, route => route.fulfill({ contentType: 'text/html', body: '<p>Enterprise preview</p>' }));
  await options.getByLabel('Side-by-side Markdown preview').check();
  await page.locator('main').evaluate(main => {
    main.innerHTML = '<div><textarea name="issue[body]">Private draft</textarea></div>';
  });
  const preview = page.getByRole('region', { name: 'Markdown preview' });
  await expect(preview).toHaveText('Enterprise preview');
  const repoEndpoint = 'https://' + host + '/acme/workspace/preview';
  await page.route(repoEndpoint, route => route.fulfill({ contentType: 'text/html', body: '<p>Repository preview</p>' }));
  await page.locator('textarea').evaluate(el => el.parentElement!.dataset.previewUrl = '/acme/workspace/preview');
  await expect(preview).toHaveText('Repository preview');
  await page.locator('textarea').evaluate(el => delete el.parentElement!.dataset.previewUrl);
  await page.unroute(enterpriseEndpoint);
  await page.route(enterpriseEndpoint, route => route.fulfill({ json: { error: 'Sign in required' } }));
  await page.locator('textarea').fill('**Offline draft**');
  await expect(preview).toHaveAttribute('data-local-preview', /Local preview/);
  await expect(preview.locator('strong')).toHaveText('Offline draft');
  await page.locator('textarea').evaluate(el => el.parentElement!.dataset.previewUrl = 'https://github.com/preview');
  await page.locator('textarea').fill('Unrecognized endpoint');
  await expect(preview).toHaveText('Unrecognized endpoint');
  await expect(preview).toHaveAttribute('data-local-preview', /Local preview/);
  await page.goto(issueURL.replace('/issues/42', '/issues/new'));
  await expect(page.locator('html')).not.toHaveClass(/refine-active/);
  await page.goto(issueURL.replace('/issues/42', '/wiki/Guide'));
  await expect(page.locator('.markdown-body')).toHaveCSS('font-size', '19px');
  await popup.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(page.locator('.markdown-body')).toHaveCSS('font-size', '14px');
  await options.getByLabel('Side-by-side Markdown preview').check();
  await page.goto(issueURL);
  await page.locator('main').evaluate(main => {
    main.innerHTML = '<div><textarea name="issue[body]">Keep this draft</textarea></div>';
  });
  await expect(preview).toBeVisible();
  await disable.click();
  await expect(enable).toBeVisible();
  await expect(observer.getByRole('button', { name: 'Enable on this site' })).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/refine-active/);
  await expect(preview).toHaveCount(0);
  await expect(page.locator('textarea')).toHaveValue('Keep this draft');
  expect(await popup.evaluate(() => chrome.permissions.getAll())).not.toMatchObject({
    origins: expect.arrayContaining(['https://git.corp.test/*']),
  });
  await page.reload();
  await expect(page.locator('.markdown-body')).toHaveCSS('font-size', '14px');
});

test('popup stays light with a dark system theme and the manifest packages only local resources', async ({ page, context }) => {
  const popup = await popupFor(context); await popup.emulateMedia({ colorScheme: 'dark' });
  await expect(popup.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(popup.locator('body')).toHaveCSS('color', 'rgb(31, 35, 40)');
  await popup.setViewportSize({ width: 290, height: 360 }); await popup.screenshot({ fullPage: true, path: 'artifacts/popup-simple-dark.png' });
  const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'));
  expect(manifest.manifest_version).toBe(3); expect(manifest.permissions).toEqual(['storage', 'activeTab', 'scripting']);
  expect(manifest.optional_host_permissions).toEqual(['https://*/*']);
  expect(manifest.content_scripts[0].matches).toEqual(['https://github.com/*']);
  for (const file of [manifest.background.service_worker, manifest.action.default_popup, ...Object.values(manifest.icons), ...manifest.content_scripts[0].js, ...manifest.content_scripts[0].css]) {
    expect((await readFile(join(extension, file as string))).length).toBeGreaterThan(0);
  }
  await open(page);
});
