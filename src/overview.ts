// The repository overview shares a column with the file list. Only its README
// should expand, and it must clear any sidebar content that extends below the list.
let overview = document.querySelector<HTMLElement>('.refine-overview-readme');
let frame = 0;
const sizes = new ResizeObserver(schedule);
const changes = new MutationObserver(schedule);

export function setOverview(enabled: boolean): void {
  if (enabled) {
    changes.observe(document.documentElement, { childList: true, subtree: true });
    schedule();
  } else {
    changes.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
    clearOverview();
  }
}

function schedule(): void {
  if (!frame) frame = requestAnimationFrame(layout);
}

function clearOverview(): void {
  sizes.disconnect();
  overview?.classList.remove('refine-overview-readme');
  for (const key of ['--refine-pane-width', '--refine-pane-offset', '--refine-sidebar-clearance']) {
    overview?.style.removeProperty(key);
  }
  overview = null;
}

function findOverview() {
  // Use the nearest layout, since a repository can be nested in another split pane.
  const split = document.getElementById('folders-and-files')?.closest('[data-component="SplitPageLayout"]');
  const article = split?.querySelector('.js-snippet-clipboard-copy-unpositioned > article.markdown-body');
  const classic = !article
    ? document.querySelector<HTMLElement>('.Layout-main #readme:is(.markdown-body, :has(.markdown-body))')
    : null;
  const panel = classic ?? article?.parentElement?.parentElement;
  const container = classic?.closest('.Layout-main') ?? split;
  const pane = container?.closest('#repos-split-pane-content, #repo-content-pjax-container, main, [role="main"]');
  const column = article?.closest('[data-component="SplitPageLayout.Content"]');
  const sidebar = classic?.closest('.Layout')?.querySelector(':scope > .Layout-sidebar') ??
    column?.parentElement?.querySelector('[data-component="SplitPageLayout.Pane"]');
  return { panel, pane, sidebar, files: container?.querySelector('table') };
}

function layout(): void {
  frame = 0;
  if (!chrome.runtime?.id) {
    changes.disconnect();
    sizes.disconnect();
    return;
  }
  const { panel, pane, sidebar, files } = findOverview();
  if (overview !== panel || !pane) clearOverview();
  if (!panel?.parentElement || !pane) return;
  overview = panel;
  const bounds = pane.getBoundingClientRect();
  const parent = panel.parentElement.getBoundingClientRect();
  panel.style.setProperty('--refine-pane-width', Math.max(0, bounds.width - 32) + 'px');
  panel.classList.add('refine-overview-readme');

  // Measure the actual panel origin, including padding and borders on its parent.
  const rect = panel.getBoundingClientRect();
  const left = bounds.left + (bounds.width - rect.width) / 2;
  const offset = parseFloat(panel.style.getPropertyValue('--refine-pane-offset')) || 0;
  panel.style.setProperty('--refine-pane-offset', offset + left - rect.left + 'px');

  const previous = parseFloat(panel.style.getPropertyValue('--refine-sidebar-clearance')) || 0;
  let gap = 0;
  // Measure the contents, since the sidebar itself can stretch to match the README.
  for (const block of sidebar?.children ?? []) {
    sizes.observe(block);
    const aside = block.getBoundingClientRect();
    const besideColumn = aside.left >= parent.right || aside.right <= parent.left;
    if (aside.height && aside.width && besideColumn && left + rect.width > aside.left && left < aside.right) {
      gap = Math.max(gap, Math.ceil(aside.bottom + 16 - (rect.top - previous)));
    }
  }
  panel.style.setProperty('--refine-sidebar-clearance', gap + 'px');
  sizes.observe(pane);
  sizes.observe(panel.parentElement);
  if (files) sizes.observe(files);
}
