import type { SplitPreviewMode } from './model';
import { linkScroll } from './split-scroll';
import { fetchPreview, mapPreviewLines, nativePreviewRequest } from './native-preview';
import MarkdownIt from 'markdown-it';

let markdown: InstanceType<typeof MarkdownIt> | undefined;
const editorSelector = '.cm-editor:has(.cm-content[contenteditable="true"]), .CodeMirror, textarea#code-editor, textarea#code, textarea[aria-label="File content"]';
const issueSelector = 'textarea:is(.js-comment-field, .comment-form-textarea, [name="body"], [name$="[body]"], [data-testid="markdown-editor-textarea"], [aria-label="Markdown value"], #issue-body), .js-write-bucket textarea';
const wikiSelector = 'textarea:is(#wiki-body, #gollum-editor-body, [name="wiki[body]"], [name="gollum:body"])';
let mode: SplitPreviewMode;
let pathname = '';
interface Preview {
  host: HTMLElement;
  pane: HTMLElement;
  scroll: ReturnType<typeof linkScroll>;
  lastText?: string;
  context?: string;
  pending?: AbortController;
  timer?: number;
}
const previews = new Map<HTMLElement, Preview>();
// Turbo can change the URL while the previous issue's editor is still mounted.
const previousDrafts = new WeakMap<HTMLElement, { path: string; text: string }>();
const observedEditors = new Set<HTMLElement>();
// GitHub can show the same Write panel again without replacing any DOM nodes.
const editorSizes = new ResizeObserver(schedule);
let revision = 0;
let timer = 0;
const observer = new MutationObserver(records => {
  if (records.some(({ target }) => {
    const element = target instanceof Element ? target : target.parentElement;
    return !element?.closest('.refine-split-preview');
  })) schedule();
});

function schedule(): void {
  // Unrelated live updates must not keep postponing editor discovery.
  if (!mode || timer) return;
  timer = window.setTimeout(() => {
    timer = 0;
    void refresh();
  }, 100);
}

function cancelNative(preview: Preview): void {
  clearTimeout(preview.timer);
  preview.pending?.abort();
  preview.pending = undefined;
}

function removePreview(editor: HTMLElement): void {
  const preview = previews.get(editor);
  delete editor.dataset.refineEditor;
  editor.classList.remove('refine-split-source');
  if (!preview) return;
  cancelNative(preview);
  preview.scroll.destroy();
  preview.pane.remove();
  const { host } = preview;
  if (!host.querySelector(':scope > .refine-split-preview')) host.classList.remove('refine-split-host');
  previews.delete(editor);
}

function restoreTabs(): void {
  document.querySelectorAll('.refine-split-tab').forEach(tab => tab.classList.remove('refine-split-tab'));
}

// Reloading an unpacked extension replaces the script context but retains its DOM.
export function clearStalePreviews(): void {
  document.querySelectorAll('section.refine-split-preview[aria-label="Markdown preview"]').forEach(pane => pane.remove());
  document.querySelectorAll('.refine-split-host').forEach(host => host.classList.remove('refine-split-host'));
  document.querySelectorAll('.refine-split-source').forEach(editor => {
    editor.classList.remove('refine-split-source');
    editor.removeAttribute('data-refine-editor');
  });
  restoreTabs();
}

function editorTabs() {
  const controls = document.querySelectorAll<HTMLElement>('button, [role="tab"], [role="radio"]');
  const named = (tab: HTMLElement, name: string) => tab.textContent?.trim() === name || tab.getAttribute('aria-label') === name;
  for (const preview of controls) {
    if (!named(preview, 'Preview')) continue;
    const group = preview.closest('[role="tablist"], [role="radiogroup"]') ?? preview.parentElement?.parentElement;
    const edit = [...(group?.querySelectorAll<HTMLElement>('button, [role="tab"], [role="radio"]') ?? [])].find(tab => named(tab, 'Edit'));
    if (edit) return { edit, preview };
  }
}

async function refresh(): Promise<void> {
  if (!chrome.runtime?.id) { setSplitPreview(undefined); return; }
  const request = ++revision;
  const selector = mode === 'issue' ? issueSelector : mode === 'wiki' ? wikiSelector + ', ' + editorSelector : editorSelector;
  const candidates = new Set([...document.querySelectorAll<HTMLElement>(selector)].filter(editor =>
    !(editor instanceof HTMLTextAreaElement && editor.closest('.CodeMirror, .cm-editor'))));
  for (const editor of observedEditors) {
    if (!candidates.has(editor)) {
      editorSizes.unobserve(editor);
      observedEditors.delete(editor);
    }
  }
  for (const editor of candidates) {
    if (!observedEditors.has(editor)) {
      editorSizes.observe(editor);
      observedEditors.add(editor);
    }
  }
  const editors = [...candidates].filter(editor => editor.getClientRects().length && !editor.closest('[hidden]'));
  for (const [editor, { pane, host }] of previews) {
    if (!editors.includes(editor) || pane.parentElement !== host || editor.parentElement !== host) removePreview(editor);
  }
  const tabs = mode === 'file' ? editorTabs() : undefined;
  if (!editors.length) {
    restoreTabs();
    if (tabs?.preview.matches('[aria-selected="true"], [aria-pressed="true"], [aria-checked="true"]')) tabs.edit.click();
    return;
  }
  for (const editor of editors) {
    const host = editor.parentElement!;
    if (!(editor instanceof HTMLTextAreaElement)) editor.dataset.refineEditor ??= crypto.randomUUID();
    const text: unknown = editor instanceof HTMLTextAreaElement ? editor.value :
      await chrome.runtime.sendMessage({ type: 'read-markdown-editor', editorId: editor.dataset.refineEditor }).catch(() => null);
    if (request !== revision || !editor.isConnected || editor.parentElement !== host) return;
    if (typeof text !== 'string') { removePreview(editor); continue; }
    const old = previousDrafts.get(editor);
    if (old && old.path !== pathname && old.text === text) continue;
    previousDrafts.delete(editor);
    if (!editor.classList.contains('refine-split-source')) editor.classList.add('refine-split-source');
    let preview = previews.get(editor);
    if (!preview) {
      const pane = document.createElement('section');
      pane.className = 'refine-split-preview markdown-body';
      pane.setAttribute('aria-label', 'Markdown preview');
      pane.tabIndex = 0;
      editor.after(pane);
      preview = { host, pane, scroll: linkScroll(editor, pane) };
      previews.set(editor, preview);
    }
    if (!host.classList.contains('refine-split-host')) host.classList.add('refine-split-host');
    const native = nativePreviewRequest(editor, mode);
    const context = JSON.stringify([location.pathname, native?.url.href, native?.fields.toString()]);
    if (text !== preview.lastText || context !== preview.context) {
      cancelNative(preview);
      delete preview.pane.dataset.localPreview;
      render(preview.pane, text);
      preview.scroll.updated(text);
      preview.lastText = text;
      preview.context = context;
      if (!native && mode !== 'file' && text.trim()) {
        preview.pane.dataset.localPreview = 'GitHub preview unavailable · Local preview';
      }
      if (native && text.trim()) {
        preview.timer = window.setTimeout(() => void updateNative(editor, preview, native, text), 400);
      }
    }
  }
  if (tabs && previews.size) {
    for (const tab of [tabs.edit, tabs.preview]) tab.classList.add('refine-split-tab');
  } else {
    restoreTabs();
  }
}

async function updateNative(editor: HTMLElement, preview: Preview,
  native: NonNullable<ReturnType<typeof nativePreviewRequest>>, text: string): Promise<void> {
  const controller = new AbortController();
  preview.pending = controller;
  // The form may be reset, hidden or removed before the next scheduled refresh.
  const current = () => !controller.signal.aborted && chrome.runtime?.id &&
    editor.parentElement === preview.host && editor.getClientRects().length &&
    (!(editor instanceof HTMLTextAreaElement) || editor.value === text);
  try {
    if (!current()) return;
    const result = await fetchPreview(native, text, controller.signal);
    if (!current()) return;
    resolveLinks(result);
    mapPreviewLines(preview.pane, result);
    preview.pane.replaceChildren(result);
    preview.scroll.updated(text);
  } catch {
    if (current()) preview.pane.dataset.localPreview = 'GitHub preview unavailable · Local preview';
  } finally {
    if (preview.pending === controller) preview.pending = undefined;
  }
}

function render(pane: HTMLElement, text: string): void {
  const template = document.createElement('template');
  markdown ??= new MarkdownIt({ html: false, linkify: true });
  const tokens = markdown.parse(text, {});
  for (const token of tokens) {
    if (!token.map || token.hidden || token.type === 'inline') continue;
    token.attrSet('data-refine-line', String(token.map[0]));
    token.attrSet('data-refine-end', String(token.map[1]));
  }
  template.innerHTML = markdown.renderer.render(tokens, markdown.options, {});
  resolveLinks(template.content);
  pane.replaceChildren(template.content);
}

function resolveLinks(content: DocumentFragment): void {
  const file = new URL(location.href);
  file.search = file.hash = '';
  if (mode === 'wiki') file.pathname = file.pathname.replace(/\/_edit\/?$/, '').replace(/\/_new\/?$/, '/');
  file.pathname = file.pathname.replace(/^(\/[^/]+\/[^/]+)\/edit\//, '$1/blob/');
  for (const link of content.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const href = link.getAttribute('href')!;
    if (!URL.canParse(href, file)) { link.removeAttribute('href'); continue; }
    link.href = new URL(href, file).href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  file.pathname = file.pathname.replace(/^(\/[^/]+\/[^/]+)\/blob\//, '$1/raw/');
  for (const image of content.querySelectorAll<HTMLImageElement>('img[src]')) {
    const src = image.getAttribute('src')!;
    if (!URL.canParse(src, file)) { image.removeAttribute('src'); continue; }
    image.src = new URL(src, file).href;
  }
}

export function setSplitPreview(active: SplitPreviewMode): void {
  const nextPath = location.pathname.replace(/\/$/, '');
  if (active === mode && pathname === nextPath) { if (active) schedule(); return; }
  if (pathname !== nextPath && (mode === 'issue' || mode === 'wiki')) {
    for (const [editor, preview] of previews) {
      const text = editor instanceof HTMLTextAreaElement ? editor.value : preview.lastText;
      if (text) previousDrafts.set(editor, { path: pathname, text });
    }
  }
  mode = active;
  revision++;
  clearTimeout(timer);
  timer = 0;
  pathname = nextPath;
  editorSizes.disconnect();
  observedEditors.clear();
  for (const editor of previews.keys()) removePreview(editor);
  restoreTabs();
  if (active) {
    observer.observe(document.documentElement, {
      subtree: true, childList: true, characterData: true,
      attributeFilter: active === 'issue' ? ['hidden', 'class', 'data-preview-url'] : ['hidden', 'data-preview-url'],
    });
    document.addEventListener('input', schedule, true);
    document.addEventListener('change', schedule, true);
    document.addEventListener('reset', schedule, true);
    schedule();
  } else {
    observer.disconnect();
    document.removeEventListener('input', schedule, true);
    document.removeEventListener('change', schedule, true);
    document.removeEventListener('reset', schedule, true);
  }
}
