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
