/* One menu for the whole desk.

   A session's right-click menu in the agents panel and the model picker in
   the header are the same piece: the panel's glass, its lit hairline and
   brackets, a header that says what the menu is about, and the keys on the
   right. The system's own lists (a <select>'s white drop-down, the browser's
   context menu) look like another program on a screen that is otherwise all
   one surface, which is why neither is used.

   window.JarvisMenu.show({ x, y | anchor, title, meta, role, items, onClose })
     items: [{ label, sub?, key?, icon?, checked?, disabled?, note?, run }] or { sep: true }
   Only one menu is open at a time; showing another closes the first. */
(function () {
  'use strict';

  const ICONS = {
    rename: '<path d="M2 12h3l7-7-3-3-7 7z"/><path d="M8 3l3 3"/>',
    window: '<rect x="1.5" y="2.5" width="11" height="9" rx="1"/><path d="M1.5 5h11"/>',
  };
  let current = null;

  function el(tag, cls, parent) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (parent) parent.appendChild(node);
    return node;
  }

  function close(back) {
    if (!current) return;
    const { box, anchor, onClose, restore } = current;
    current = null;
    box.remove();
    document.removeEventListener('pointerdown', onOutside, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onAway);
    window.removeEventListener('blur', onAway);
    document.removeEventListener('scroll', onScroll, true);
    if (anchor) anchor.setAttribute('aria-expanded', 'false');
    /* Back to where the keyboard was, unless the user clicked somewhere else. */
    if (back && restore && restore.isConnected) restore.focus({ preventScroll: true });
    if (typeof onClose === 'function') onClose();
  }

  function onOutside(e) {
    if (!current) return;
    if (current.box.contains(e.target)) return;
    /* A press on the button that opened it closes it here; that button's own
       click, a moment later, asks closedBy() and does not open it again. */
    const anchor = current.anchor;
    close(false);
    if (anchor && anchor.contains(e.target)) anchor._menuClosedAt = performance.now();
  }

  function onAway() { close(false); }
  /* Opening a session's menu selects it, and selecting scrolls its row into
     view: that scroll is the menu's own doing and must not close it. */
  function onScroll() { if (current && performance.now() - current.at > 500) close(false); }

  function items() {
    return current ? [...current.box.querySelectorAll('.jm-i:not([aria-disabled="true"])')] : [];
  }

  function move(step) {
    const list = items();
    if (!list.length) return;
    const at = list.indexOf(document.activeElement);
    list[(at + step + list.length) % list.length].focus({ preventScroll: true });
  }

  function onKey(e) {
    if (!current) return;
    const key = e.key;
    let used = true;
    if (key === 'Escape') close(true);
    else if (key === 'ArrowDown') move(1);
    else if (key === 'ArrowUp') move(-1);
    else if (key === 'Home') move(-items().indexOf(document.activeElement));
    else if (key === 'End') { const list = items(); if (list.length) list[list.length - 1].focus(); }
    else if (key === 'Tab') { close(false); used = false; }
    else {
      /* A key shown beside an item runs it: F2 for Rename, 1-3 for a model. */
      const hit = current.items.find((item) => item && !item.sep && !item.disabled && item.key && item.key.toLowerCase() === key.toLowerCase());
      if (hit) run(hit); else used = false;
    }
    if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
  }

  function run(item) {
    close(true);
    if (typeof item.run === 'function') item.run();
  }

  function place(box, opts) {
    const pad = 8;
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    let x = opts.x;
    let y = opts.y;
    if (opts.anchor && (x === undefined || y === undefined)) {
      const r = opts.anchor.getBoundingClientRect();
      x = r.left + r.width / 2 - w / 2;
      y = r.bottom + 8;
    }
    x = Math.max(pad, Math.min(x, window.innerWidth - w - pad));
    /* Below the pointer when it fits, above it when it does not. */
    if (y + h > window.innerHeight - pad) y = Math.max(pad, (opts.anchor ? opts.anchor.getBoundingClientRect().top : y) - h - 8);
    box.style.left = Math.round(x) + 'px';
    box.style.top = Math.round(y) + 'px';
    box.style.transformOrigin = (opts.x !== undefined ? 'top left' : 'top center');
  }

  function show(opts) {
    close(false);
    const box = el('div', 'jm', document.body);
    box.setAttribute('role', opts.role === 'listbox' ? 'listbox' : 'menu');
    if (opts.title) {
      box.setAttribute('aria-label', opts.title);
      const head = el('div', 'jm-h', box);
      el('b', '', head).textContent = opts.title;
      if (opts.meta) el('span', '', head).textContent = opts.meta;
    }
    const list = opts.items || [];
    list.forEach((item) => {
      if (!item) return;
      if (item.sep) { el('div', 'jm-sep', box); return; }
      const b = el('button', 'jm-i' + (item.sub || item.note ? ' two' : '') + (item.checked ? ' on' : ''), box);
      b.type = 'button';
      b.setAttribute('role', opts.role === 'listbox' ? 'option' : 'menuitem');
      if (opts.role === 'listbox') b.setAttribute('aria-selected', String(!!item.checked));
      if (item.disabled) b.setAttribute('aria-disabled', 'true');
      const lead = el('span', 'jm-lead', b);
      if (item.checked) el('span', 'jm-chk', lead);
      else if (item.icon && ICONS[item.icon]) lead.innerHTML = '<svg viewBox="0 0 14 14" aria-hidden="true">' + ICONS[item.icon] + '</svg>';
      const text = el('span', 'jm-t', b);
      el('span', '', text).textContent = item.label;
      const small = item.disabled && item.note ? item.note : item.sub;
      if (small) el('small', '', text).textContent = small;
      if (item.key) el('kbd', '', b).textContent = item.key;
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!item.disabled) run(item);
      });
    });
    const restore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    current = { box, items: list, anchor: opts.anchor || null, onClose: opts.onClose, restore, at: performance.now() };
    if (opts.anchor) opts.anchor.setAttribute('aria-expanded', 'true');
    place(box, opts);
    document.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onAway);
    window.addEventListener('blur', onAway);
    document.addEventListener('scroll', onScroll, true);
    const first = box.querySelector('.jm-i.on:not([aria-disabled="true"])') || items()[0];
    if (first) first.focus({ preventScroll: true });
  }

  /* Whether a click on `anchor` is the one that just closed its own menu. */
  function closedBy(anchor) {
    return !!anchor && typeof anchor._menuClosedAt === 'number' && performance.now() - anchor._menuClosedAt < 400;
  }

  window.JarvisMenu = { show, close: () => close(true), isOpen: () => !!current, closedBy };
})();
