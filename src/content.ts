import { defaults, effectiveWidth, repositoryPage, readSettings, settingKeys, widthLimit, type Settings } from './model';
import { setOverview } from './overview';
import { clearStalePreviews, setSplitPreview } from './split-preview';
import { publicHost, sitesKey } from './sites';

(() => {
  const scope = globalThis as typeof globalThis & { refineGitHubLoaded?: boolean };
  if (scope.refineGitHubLoaded) return;
  scope.refineGitHubLoaded = true;
  clearStalePreviews();
  let settings: Settings = { ...defaults }, ready = false;
  let enabledHosts: string[] = [];
  let currentURL = '';

  function apply(): void {
    if (!chrome.runtime?.id) return;
    currentURL = location.href;
    const page = ready && settings.enabled ? repositoryPage(currentURL, enabledHosts) : undefined;
    const editor = page?.editor;
    setSplitPreview(settings.splitPreview ? editor : undefined);
    const type = page?.type;
    const active = type !== undefined;
    const width = page?.widthType ? effectiveWidth(settings, page.widthType) : 'default';
    const limit = widthLimit(width);
    const html = document.documentElement;
    const resizeEditor = !!page?.supportsEditorHeight && settings.editorHeight !== 'default';
    html.classList.toggle('refine-editor-height', resizeEditor);
    if (resizeEditor) html.style.setProperty('--refine-editor-height', settings.editorHeight + 'px');
    else html.style.removeProperty('--refine-editor-height');
    html.classList.toggle('refine-active', active);
    html.classList.toggle('refine-enterprise', !!page && location.hostname !== publicHost);
    html.classList.toggle('refine-wide', width !== 'default');
    html.classList.toggle('refine-editor-width', !!editor && width !== 'default');
    html.classList.toggle('refine-capped', limit !== undefined);
    if (limit !== undefined) html.style.setProperty('--refine-layout-limit', limit + 'px');
    else html.style.removeProperty('--refine-layout-limit');
    html.classList.toggle('refine-document', type === 'markdown');
    html.classList.toggle('refine-blob', !!page?.isBlob);
    setOverview(type === 'markdown' && !page?.isBlob && width !== 'default');
    html.classList.toggle('refine-diff', type === 'diff');
    html.classList.toggle('refine-focus', active && type !== 'markdown' && type !== 'diff' && settings.focus);
    const customFont = active && settings.fontSize !== 'default';
    html.classList.toggle('refine-custom-font', customFont);
    if (customFont) html.style.setProperty('--refine-font-size', `${settings.fontSize}px`);
    else html.style.removeProperty('--refine-font-size');
  }
  // Same-document history changes can occur before GitHub updates the DOM.
  if (window.navigation) {
    window.navigation.addEventListener('currententrychange', apply);
  } else {
    const observer = new MutationObserver(() => { if (currentURL !== location.href) apply(); });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('popstate', apply);
  }
  // Cached DOM can reappear while the split preview observer is switched off.
  function restorePage(): void {
    if (!chrome.runtime?.id) return;
    clearStalePreviews();
    apply();
  }
  for (const event of ['turbo:load', 'turbo:render', 'pjax:end']) document.addEventListener(event, restorePage);
  let latestLoad = 0;
  async function load(): Promise<void> {
    if (!chrome.runtime?.id) return;
    const request = ++latestLoad;
    try {
      const data = await chrome.storage.local.get([...settingKeys, sitesKey]);
      if (request !== latestLoad) return;
      settings = readSettings(data);
      enabledHosts = Array.isArray(data[sitesKey]) ? data[sitesKey] : [];
      ready = true;
    }
    catch { return; }
    apply();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (sitesKey in changes || settingKeys.some(key => key in changes))) void load();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void load();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) void load(); });
  void load();
})();
