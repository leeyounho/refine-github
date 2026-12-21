import { expect } from '@playwright/test';
import { baseURL, open, optionsFor, popupFor, test } from './fixtures';

test('a restored editor has one current preview and disabling it restores the form', { tag: '@compat' }, async ({ page, context }) => {
  const options = await optionsFor(await popupFor(context));
  const split = options.getByLabel('Side-by-side Markdown preview');
  await split.check();
  await open(page);
  await page.locator('main').evaluate(main => {
    main.innerHTML = '<form><textarea name="body">First draft</textarea></form>';
  });
  const panes = page.locator('.refine-split-preview');
  await expect(panes).toHaveText(['First draft']);
  const cached = await page.locator('form').evaluate(form => form.outerHTML);
  // A restored subtree can include a copy of the extension's own rendered HTML.
  await page.locator('form').evaluate(form => {
    const restored = form.cloneNode(true) as HTMLFormElement;
    restored.querySelector('textarea')!.value = 'Restored draft';
    form.replaceWith(restored);
    document.dispatchEvent(new Event('turbo:render'));
  });
  await expect(panes).toHaveText(['Restored draft']);
  await split.uncheck();
  await expect(page.locator('.refine-split-host, .refine-split-source, .refine-split-preview')).toHaveCount(0);
  await expect(page.locator('textarea')).toHaveValue('Restored draft');
  // Back/forward can restore a snapshot captured before the switch was turned off.
  await page.locator('main').evaluate((main, html) => {
    main.innerHTML = html;
    document.dispatchEvent(new Event('turbo:render'));
  }, cached);
  await expect(page.locator('.refine-split-host, .refine-split-source, .refine-split-preview')).toHaveCount(0);
  await expect(page.locator('textarea')).toHaveValue('First draft');
});

for (const [from, to, field] of [
  ['/issues/42', '/issues/43', 'name="body"'],
  ['/edit/main/README.md', '/wiki/Guide/_edit', 'id="code-editor"'],
]) {
  test(`navigation from ${from} to ${to} does not send a retained draft for the new page`, { tag: '@compat' }, async ({ page, context }) => {
    const options = await optionsFor(await popupFor(context));
    await options.getByLabel('Side-by-side Markdown preview').check();
    const sent: string[] = [];
    await page.route('https://github.com/preview', async route => {
      const request = route.request();
      const body = await new Response(request.postDataBuffer(), {
        headers: { 'Content-Type': request.headers()['content-type'] },
      }).formData();
      sent.push(String(body.get('text')));
      await route.fulfill({ contentType: 'text/html', body: '<p>Rendered</p>' });
    });
    await page.goto(baseURL + from);
    await page.locator('main').evaluate((main, field) => {
      main.innerHTML = '<div id="old"><textarea ' + field + '>Old draft</textarea></div>';
      if (location.pathname.includes('/issues/')) {
        main.insertAdjacentHTML('beforeend', '<div id="collapsed" hidden><textarea name="body">Collapsed draft</textarea></div>');
      }
    }, field);
    const oldPane = page.locator('#old .refine-split-preview');
    if (from.startsWith('/issues/')) {
      await expect(oldPane).toHaveText('Rendered');
      // Switching to GitHub's Preview tab hides Write without removing the textarea.
      await page.locator('#old').evaluate(el => el.hidden = true);
      await expect(oldPane).toHaveCount(0);
    } else {
      await expect(oldPane).toHaveText('Old draft');
    }
    sent.length = 0;
    await page.evaluate(to => {
      history.pushState({}, '', '/acme/workspace' + to);
      document.getElementById('old')!.hidden = false;
      document.getElementById('collapsed')?.removeAttribute('hidden');
      const field = to.startsWith('/wiki/') ? 'id="gollum-editor-body"' : 'name="body"';
      document.querySelector('main')!.insertAdjacentHTML('beforeend',
        '<div id="new"><textarea ' + field + '>New draft</textarea></div>');
    }, to);
    await expect(page.locator('#new .refine-split-preview')).toHaveText('Rendered');
    expect(sent).toEqual(['New draft']);
    await expect(oldPane).toHaveCount(0);
    await page.locator('#old textarea').fill('Edited on new page');
    await expect(oldPane).toHaveText('Rendered');
    expect(sent).toEqual(['New draft', 'Edited on new page']);
  });
}
