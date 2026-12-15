const STORAGE_KEY = 'auto_ledger_collapsible_v1';
const boundRoots = new WeakSet();

function escapeAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function readPreferences() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

export function collapsibleBodyId(id) {
  const safe = String(id || 'section').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
  return `collapsible-body-${safe}`;
}

export function isCollapsibleOpen(id, defaultOpen = false) {
  const preferences = readPreferences();
  return Object.prototype.hasOwnProperty.call(preferences, id)
    ? Boolean(preferences[id])
    : Boolean(defaultOpen);
}

export function setCollapsibleOpen(id, open) {
  if (!id) return Boolean(open);
  try {
    if (typeof localStorage !== 'undefined') {
      const preferences = readPreferences();
      // Only stable section/item IDs and booleans are stored—never amounts,
      // merchant names, form values or other financial/private data.
      preferences[id] = Boolean(open);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    }
  } catch (_) {
    // Storage can be unavailable in private browsing; toggling still works
    // for the current DOM even when the preference cannot be persisted.
  }
  return Boolean(open);
}

export function collapsibleToggleHtml(id, open, options = {}) {
  const customLabel = options.label || '';
  const ariaLabel = options.ariaLabel || `${open ? '收起' : '打開'}${options.title ? `「${options.title}」` : ''}`;
  const labelHtml = customLabel ? `<span data-collapse-label>${escapeAttr(customLabel)}</span>` : '';
  return `<button class="collapsible-toggle${customLabel ? ' has-label' : ''}" type="button" data-collapse-toggle="${escapeAttr(id)}" aria-expanded="${open ? 'true' : 'false'}" aria-controls="${escapeAttr(collapsibleBodyId(id))}" aria-label="${escapeAttr(ariaLabel)}">${labelHtml}<span class="collapsible-chevron" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></span></button>`;
}

export function collapsibleSection({
  id,
  title,
  subtitle = '',
  summary = '',
  badge = '',
  defaultOpen = false,
  className = '',
  bodyClass = '',
  headerActions = '',
  content = '',
  headingLevel = 3,
  toggleLabel = ''
} = {}) {
  const open = isCollapsibleOpen(id, defaultOpen);
  const level = Math.min(6, Math.max(2, Number(headingLevel) || 3));
  return `
    <section class="card collapsible-section ${escapeAttr(className)} ${open ? 'is-open' : 'is-closed'}" data-collapsible-id="${escapeAttr(id)}">
      <div class="collapsible-header">
        <div class="collapsible-heading">
          <h${level} class="card-title">${title}</h${level}>
          ${subtitle ? `<span class="card-subtitle">${subtitle}</span>` : ''}
          ${summary ? `<div class="collapsible-summary">${summary}</div>` : ''}
        </div>
        <div class="collapsible-header-actions">
          ${badge || ''}
          ${headerActions || ''}
          ${collapsibleToggleHtml(id, open, { title: String(title).replace(/<[^>]*>/g, ''), label: toggleLabel || undefined })}
        </div>
      </div>
      <div class="collapsible-body ${escapeAttr(bodyClass)}" id="${escapeAttr(collapsibleBodyId(id))}" ${open ? '' : 'hidden'}>
        ${content}
      </div>
    </section>
  `;
}

function updateToggleDom(section, open) {
  if (!section) return;
  section.classList.toggle('is-open', open);
  section.classList.toggle('is-closed', !open);
  const body = section.querySelector(':scope > .collapsible-body');
  if (body) body.hidden = !open;
  const toggle = section.querySelector(`[data-collapse-toggle="${CSS.escape(section.dataset.collapsibleId || '')}"]`);
  if (toggle) {
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    const label = toggle.querySelector('[data-collapse-label]');
    if (label && ['打開', '收起'].includes(label.textContent.trim())) {
      label.textContent = open ? '收起' : '打開';
    }
    const currentLabel = toggle.getAttribute('aria-label') || '';
    toggle.setAttribute('aria-label', currentLabel.replace(open ? /^打開/ : /^收起/, open ? '收起' : '打開'));
  }
}

export function openCollapsible(id, root = document, options = {}) {
  setCollapsibleOpen(id, true);
  if (!root || typeof root.querySelectorAll !== 'function') return null;
  const section = Array.from(root.querySelectorAll('[data-collapsible-id]'))
    .find((item) => item.dataset.collapsibleId === id);
  if (!section) return null;
  updateToggleDom(section, true);
  section.dispatchEvent(new CustomEvent('collapsible-toggle', {
    bubbles: true,
    detail: { id, open: true }
  }));
  if (options.scroll) {
    section.scrollIntoView({
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start'
    });
  }
  return section;
}

export function bindCollapsibles(root = document, onToggle = null) {
  if (!root || typeof root.addEventListener !== 'function') return;
  if (boundRoots.has(root)) {
    if (typeof onToggle === 'function') root.__collapsibleOnToggle = onToggle;
    return;
  }
  boundRoots.add(root);
  if (typeof onToggle === 'function') root.__collapsibleOnToggle = onToggle;
  root.addEventListener('click', (event) => {
    if (event.__autoLedgerCollapsibleHandled) return;
    let toggle = event.target.closest?.('[data-collapse-toggle]');
    let section = null;
    let id = '';

    if (toggle) {
      if (root !== document && !root.contains(toggle)) return;
      id = toggle.dataset.collapseToggle;
      section = toggle.closest('[data-collapsible-id]');
      if (!id || !section || section.dataset.collapsibleId !== id) return;
    } else {
      const header = event.target.closest?.('.collapsible-header, .collapsible-card-summary, .collapsible-inline-toggle-row, .recurring-summary-row, .statement-head');
      if (!header || (root !== document && !root.contains(header))) return;
      // Ignore clicks on nested interactive controls inside headers (e.g. "調整預算", "+ 新增", inputs)
      const interactive = event.target.closest?.('a, button, input, select, textarea, label');
      if (interactive) return;
      section = header.closest('[data-collapsible-id]');
      if (!section || (root !== document && !root.contains(section))) return;
      if (header.closest('[data-collapsible-id]') !== section) return;
      id = section.dataset.collapsibleId;
      if (!id) return;
      toggle = section.querySelector(`[data-collapse-toggle="${CSS.escape(id)}"]`);
      if (!toggle) return;
    }

    event.__autoLedgerCollapsibleHandled = true;
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    setCollapsibleOpen(id, open);
    updateToggleDom(section, open);
    section.dispatchEvent(new CustomEvent('collapsible-toggle', {
      bubbles: true,
      detail: { id, open }
    }));
    if (typeof root.__collapsibleOnToggle === 'function') {
      root.__collapsibleOnToggle({ id, open, section, toggle });
    }
    if (open && typeof window !== 'undefined') {
      // Chart.js canvases created while hidden need a resize once visible.
      requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    }
  });
}

export function enhanceCollapsibleCards(root, configs = []) {
  if (!root || typeof root.querySelector !== 'function') return;
  for (const config of configs) {
    const card = config.selector ? root.querySelector(config.selector) : null;
    if (!card || card.dataset.collapsibleId) continue;
    const open = isCollapsibleOpen(config.id, config.defaultOpen);
    card.classList.add('collapsible-section', open ? 'is-open' : 'is-closed');
    card.dataset.collapsibleId = config.id;

    let header = card.querySelector(':scope > .card-header');
    if (!header) {
      header = document.createElement('div');
      header.className = 'card-header';
      card.prepend(header);
    }
    header.classList.add('collapsible-header');
    const heading = header.firstElementChild;
    if (heading && !heading.classList.contains('collapsible-toggle')) {
      heading.classList.add('collapsible-heading');
    }

    if (config.summary) {
      const summary = document.createElement('div');
      summary.className = 'collapsible-summary collapsible-card-summary';
      summary.innerHTML = config.summary;
      header.after(summary);
    }

    const body = document.createElement('div');
    body.className = 'collapsible-body';
    body.id = collapsibleBodyId(config.id);
    body.hidden = !open;
    const movable = Array.from(card.childNodes).filter((node) => node !== header && !node.classList?.contains('collapsible-card-summary'));
    movable.forEach((node) => body.appendChild(node));
    card.appendChild(body);

    const title = header.querySelector('.card-title')?.textContent?.trim() || config.title || '';
    const actions = document.createElement('div');
    actions.className = 'collapsible-header-actions';
    // Keep existing header actions visible beside the toggle. The first
    // heading block stays in place; later direct children are actions/badges.
    Array.from(header.children).slice(1).forEach((child) => actions.appendChild(child));
    actions.insertAdjacentHTML('beforeend', collapsibleToggleHtml(config.id, open, { title }));
    header.appendChild(actions);
  }
}
