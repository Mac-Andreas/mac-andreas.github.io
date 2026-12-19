// Analytics (#analytics): three panes, chosen on the left, each with its own
// tabs on the right:
//   app      MacAndreas App (site/benchmarks.js)      #analytics-app[-<tab>]
//   tools    open.mp Launcher, the open.mp tools'    #analytics-tools[-<tab>]
//   players  SA-MP & open.mp Playerbase (servers.js)  #analytics-players, #dashboard[-<tab>]
// Older links still land: #benchmarks (the app's Privacy link) on app,
// #benchmarks-omp on tools, #dashboard and its sub-tabs on players.
//
// A pane shown gets data-active="true" (the scripts drawing into it watch
// that) and the charts in it are resized (a hidden canvas has no size).
(() => {
  const root = document.getElementById('analytics');
  if (!root) return;
  const side = root.querySelector('.an-side');
  const panes = [...root.querySelectorAll('.an-pane')];
  const PANES = ['app', 'tools', 'players'];

  // The pane a hash names (null: none of ours).
  function paneOf(hash) {
    const h = (hash || '').replace(/^#/, '');
    const m = h.match(/^analytics-(app|tools|players)\b/);
    if (m) return m[1];
    if (h === 'analytics') return null;
    if (/^benchmarks-omp\b/.test(h)) return 'tools';
    if (/^benchmarks\b/.test(h)) return 'app';
    if (/^dashboard\b/.test(h)) return 'players';
    return null;
  }

  let current = null;
  function show(pane, { push = false } = {}) {
    if (!PANES.includes(pane)) pane = current || 'app';
    side.querySelectorAll('.an-tab').forEach(b => {
      const on = b.dataset.pane === pane;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    panes.forEach(p => { p.dataset.active = String(p.dataset.pane === pane); });
    if (push) history.pushState(null, '', `#analytics-${pane}`);
    if (current !== pane) {
      current = pane;
      // (after layout: the shown pane's canvases have their size)
      requestAnimationFrame(() => {
        try { window.ChartKit && window.ChartKit.resizeAll(); } catch {}
        document.dispatchEvent(new CustomEvent('analytics:pane', { detail: { pane } }));
      });
    }
  }

  side.addEventListener('click', (e) => {
    const b = e.target.closest('.an-tab');
    if (b) show(b.dataset.pane, { push: true });
  });
  // Up and down (and left and right) move between the panes.
  side.addEventListener('keydown', (e) => {
    const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    if (!(e.key in keys)) return;
    e.preventDefault();
    const i = (PANES.indexOf(current) + keys[e.key] + PANES.length) % PANES.length;
    show(PANES[i], { push: true });
    side.querySelector(`.an-tab[data-pane="${PANES[i]}"]`)?.focus();
  });

  const fromHash = () => show(paneOf(location.hash) || current || 'app');
  window.addEventListener('hashchange', fromHash);
  window.AnalyticsPanes = { show, current: () => current };
  fromHash();
})();

// "On this page": the parts of the tab on screen, listed under the panes at
// the left; the one being read is marked as the page scrolls. Written again
// whenever the tab's content is (a short wait groups the changes).
(() => {
  const root = document.getElementById('analytics'), toc = root && root.querySelector('.an-toc');
  if (!toc) return;
  let parts = [], soon = 0;
  const text = (h) => { const c = h.cloneNode(true); c.querySelectorAll('.chart-tip').forEach(x => x.remove()); return c.textContent.replace(/\s+/g, ' ').trim(); };
  function list() {
    const pane = root.querySelector('.an-pane[data-active="true"]');
    const tab = pane && ([...pane.querySelectorAll('.dash-panel[data-active="true"]')].find(p => p.offsetParent) || pane);
    parts = tab ? [...tab.querySelectorAll('.ax-sec > .ax-head > h4, .chart-panel > h3, .trend-title')].filter(h => h.offsetParent) : [];
    const html = parts.length < 3 ? '' : `<p>On this page</p>${parts.map((h, i) => `<button type="button" data-i="${i}">${text(h).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</button>`).join('')}`;
    if (toc.dataset.html !== html) { toc.dataset.html = html; toc.innerHTML = html; }
    toc.hidden = !html;
    mark();
  }
  function mark() {
    if (toc.hidden) return;
    const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
    let on = end ? parts.length - 1 : 0;
    if (!end) parts.forEach((h, i) => { if (h.getBoundingClientRect().top < innerHeight * 0.3) on = i; });
    toc.querySelectorAll('button').forEach((b, i) => (i === on ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
  }
  const go = (el) => scrollTo({ top: el.getBoundingClientRect().top + scrollY - 84, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce' ? 'auto' : 'smooth' });
  toc.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && parts[b.dataset.i]) go(parts[b.dataset.i]); });
  // (a finding's link to its part: #og-games and the like are places on the page, not routes)
  root.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-jump]'); if (!a) return;
    e.preventDefault();
    const to = document.getElementById(a.dataset.jump); if (to) go(to);
  });
  addEventListener('scroll', mark, { passive: true });
  new MutationObserver((all) => {
    if (all.every(m => toc.contains(m.target) || (m.target.closest && m.target.closest('.chart-panel, .ax-tw')))) return;
    clearTimeout(soon); soon = setTimeout(list, 120);
  }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-active', 'hidden'] });
  list();
})();
