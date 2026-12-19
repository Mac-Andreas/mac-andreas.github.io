// Live server dashboard — open.mp + SA-MP.
//
// Reads ONE public endpoint, https://api.open.mp/servers, directly from the
// browser (no key, no CORS issue, no Supabase). It's a live snapshot only —
// the open.mp project itself exposes no history/stats endpoint, so trends are
// built from a self-recorded + Wayback-imported history file
// (data/server-history.json). Server geolocation for the map uses geojs.io
// (HTTPS, free, no key).
//
// Four sub-tabs inside #dashboard:
//   • Live Servers — KPIs, top servers (with value labels), searchable table
//   • Trends       — player/server history + %-change over 1/3/6/12mo/5yr + cards
//   • Breakdown    — distributions + summary cards
//   • Geography    — borderless dark map (all / open.mp / SA-MP toggle)
//
// Colour convention (per request): open.mp = PURPLE, SA-MP = ORANGE.
(() => {
  const OMP_API = 'https://api.open.mp/servers';
  const HISTORY_URL = 'data/server-history.json';

  // Cache/refresh the live snapshot at most once per hour so we don't hammer
  // api.open.mp on every visit. (The Actions recorder also runs hourly.)
  const POLL_MS = 60 * 60 * 1000;

  // Trends range buttons. "Weekly" is the default (_trendRange); "All" spans
  // the full 2010→today archive. `ck` = the matching ChartKit slider preset.
  const RANGES = [
    { key: 'all',  label: 'All',       days: 365 * 50, ck: 'All', noun: 'archive' }, // full archive: SACNR 2010 → today
    { key: 'day',  label: 'Daily',     days: 1,   ck: '1D', noun: 'day' },
    { key: 'week', label: 'Weekly',    days: 7,   ck: '1W', noun: 'week' },   // rolling 7 days (default)
    { key: 'mo',   label: 'Monthly',   days: 30,  ck: '1M', noun: 'month' },
    { key: 'qtr',  label: 'Quarterly', days: 91,  ck: '3M', noun: 'quarter' },
    { key: 'half', label: 'Half-yr',   days: 182, ck: '6M', noun: '6 months' },
    { key: 'yr',   label: 'Yearly',    days: 365, ck: '1Y', noun: 'year' },
  ];

  // Colours: all from ChartKit.palette (site/chart-kit.js), the one place a
  // chart colour is named.
  //   • SA-MP → ember, open.mp → violet, each other platform its own hue from
  //     the same series, the same in every chart
  //   • a chart of one series that is no platform → the neutral ink
  const KP = window.ChartKit.palette;
  const C = {
    bg: KP.ground, border: KP.grid, text: KP.ink, muted: KP.axis, sand: KP.sand,
    ember: KP.ember, info: KP.sky, good: KP.green, bad: KP.ember,
    purple: KP.violet, green: KP.green,
  };
  const OMP = KP.violet;   // open.mp
  const SAMP = KP.ember;   // SA-MP
  const BLUE = KP.neutral; // one series, no platform
  const BLUES = KP.series; // slices that are categories
  // open.mp's own slices (its versions): its hue, the newest the fullest.
  const PURPLES = KP.ramp(KP.violet, 8);
  // A level, low to high (how full a server is).
  const GREEN_RED = KP.fill;
  const PALETTE = BLUES;  // default generic palette

  const tabsEl   = document.getElementById('dash-tabs');
  const panelsEl = document.getElementById('dash-panels');
  if (!tabsEl || !panelsEl) return;

  // ── Embed mode (?embed=dashboard) ────────────────────────────────────────
  // When embedded via the Embed tab's iframe snippet, strip the site chrome
  // (hero/nav/footer) and show ONLY the #dashboard section, then pin a small
  // "powered by Mac-Andreas" credit beneath it. The whole dashboard still works
  // (tabs, live data) inside the iframe.
  const EMBED = new URLSearchParams(location.search).has('embed');
  if (EMBED) {
    document.body.classList.add('embed-mode');
    // Hide the Embed tab inside an embed (the snippet/preview is meaningless and
    // its preview iframe would nest recursively).
    const embedTabBtn = tabsEl.querySelector('[data-tab="embed"]');
    if (embedTabBtn) embedTabBtn.style.display = 'none';
    const dash = document.getElementById('dashboard');
    if (dash && !document.querySelector('.embed-credit')) {
      const credit = document.createElement('p');
      credit.className = 'embed-credit';
      credit.innerHTML = 'Live data · <a href="https://mac-andreas.github.io/#dashboard" target="_blank" rel="noopener">Mac-Andreas Usage Dashboard ↗</a>';
      dash.appendChild(credit);
    }
  }

  // ── state ───────────────────────────────────────────────────────────────
  let _servers = null, _error = null, _activeTab = 'live', _pollTimer = null;
  // (?trend=day|week|mo|qtr|half|yr|all opens Trends on that range: for a
  // link to a range, and for pictures of each)
  const _trendAsked = new URLSearchParams(location.search).get('trend');
  let _history = null, _trendRange = RANGES.some(r => r.key === _trendAsked) ? _trendAsked : 'week', _mapFilter = 'all';
  let _serverMap = null, _geoLoaded = false;
  const _rendered = new Set();

  const fmt = (n) => Number.isFinite(+n) ? (+n).toLocaleString() : '—';
  const pctOf = (part, whole) => whole ? Math.round(part / whole * 100) : 0;

  // ── data ────────────────────────────────────────────────────────────────
  async function fetchServers() {
    const res = await fetch(OMP_API);
    if (!res.ok) throw new Error(`api.open.mp returned HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('Unexpected API response shape');
    return data;
  }

  async function fetchHistory() {
    try {
      const res = await fetch(HISTORY_URL, { cache: 'no-cache' });
      if (!res.ok) return [];
      const obj = await res.json();
      const pts = Array.isArray(obj?.points) ? obj.points : [];
      return pts.slice().sort((a, b) => (a.t || '').localeCompare(b.t || ''));
    } catch { return []; }
  }

  function cachedServers() {
    try {
      const { at, data } = JSON.parse(sessionStorage.getItem('ma_servers') || 'null') || {};
      if (!at || Date.now() - at > POLL_MS) return null;
      return Array.isArray(data) ? data : null;
    } catch { return null; }
  }
  function cacheServers(data) {
    try { sessionStorage.setItem('ma_servers', JSON.stringify({ at: Date.now(), data })); } catch {}
  }

  function totals(servers) {
    const omp  = servers.filter(s => s.omp);
    const samp = servers.filter(s => !s.omp);
    const sum  = (a) => a.reduce((x, s) => x + (s.pc || 0), 0);
    return {
      servers, omp, samp,
      totalServers: servers.length, totalPlayers: sum(servers),
      ompServers: omp.length, ompPlayers: sum(omp),
      sampServers: samp.length, sampPlayers: sum(samp),
      activeServers: servers.filter(s => (s.pc || 0) > 0).length,
    };
  }

  // ── what the tabs are written with ───────────────────────────────────────
  // The page's pieces (site/ui.js) and the reading of each server's free text
  // (site/classify.js): its genre and its language.
  const UI = window.MAUI, CL = window.MAClassify;
  const pctS = (part, whole) => (whole ? UI.pct(part / whole) : '—');
  // Every server once, with what the tables need: its name and gamemode as
  // readable text, its genre and language, how full it is, its rank by
  // players and its share of all players. Worked out once a snapshot.
  let _rowsOf = null, _rows = null;
  function rows() {
    if (_rowsOf === _servers && _rows) return _rows;
    const all = totals(_servers).totalPlayers;
    _rows = _servers.map((s) => {
      const g = CL.genre(s), l = CL.language(s), pc = s.pc || 0, pm = s.pm || 0;
      return {
        ip: s.ip, name: CL.clean(s.hn) || '(no name)', gm: CL.clean(s.gm) || '(none)', pc, pm,
        fill: pm ? pc / pm : null, omp: !!s.omp, platform: s.omp ? 'open.mp' : 'SA-MP', version: (s.vn || 'unknown').replace(/^omp\s+/, ''),
        locked: !!s.pa, genre: g.genre, genreBy: g.by, lang: l.label, langs: l.list, langRaw: l.raw || '(none)', share: all ? pc / all : null,
      };
    }).sort((a, b) => b.pc - a.pc);
    _rows.forEach((r, i) => { r.rank = i + 1; });
    _rowsOf = _servers;
    return _rows;
  }
  // Groups of rows by a key, each with its servers and players, largest first.
  function groups(list, keyOf, by = 'players') {
    const m = new Map();
    for (const r of list) for (const k of [].concat(keyOf(r))) {
      const g = m.get(k) || { name: k, servers: 0, players: 0 };
      g.servers++; g.players += r.pc; m.set(k, g);
    }
    const S = list.length, P = list.reduce((a, r) => a + r.pc, 0);
    return [...m.values()].map(g => ({ ...g, serverShare: S ? g.servers / S : null, playerShare: P ? g.players / P : null, each: g.servers ? g.players / g.servers : null }))
      .sort((a, b) => b[by] - a[by] || b.servers - a.servers);
  }
  // The columns such a group has: servers and players, each with its share.
  const GROUP_COLS = [
    { k: 'servers', t: 'Servers', num: true, r: g => fmt(g.servers) }, { k: 'serverShare', t: 'Share', num: true, r: g => UI.pct(g.serverShare) },
    { k: 'players', t: 'Players', num: true, r: g => fmt(g.players) }, { k: 'playerShare', t: 'Share', num: true, r: g => UI.pct(g.playerShare) },
  ];
  const EACH_COL = { k: 'each', t: 'Players per server', num: true, r: g => UI.fmt(g.each, 1) };
  // One switch, the same everywhere a view differs only by what is counted:
  // Servers or Players. Remembered by name; choosing draws the tab again.
  const _measure = {};
  const measure = (name, first = 'players') => _measure[name] || first;
  const measureSwitch = (name, first = 'players') => UI.seg(`measure:${name}`, [['servers', 'Servers'], ['players', 'Players']], measure(name, first), 'Count');
  panelsEl.addEventListener('click', (e) => {
    const b = e.target.closest('.seg[data-seg^="measure:"] button');
    if (!b) return;
    _measure[b.parentElement.dataset.seg.slice(8)] = b.dataset.v;
    renderTab(_activeTab);
  });
  // The mode changed (Settings): what is drawn here by hand is drawn again.
  document.addEventListener('ma:theme', () => { if (_servers && ['breakdown', 'othergames'].includes(_activeTab)) renderTab(_activeTab); if (_geoCache) drawMarkers(); });

  // ── like for like ─────────────────────────────────────────────────────────
  // Players swing by half over a day, and the recordings were not always made
  // at the same hours (until 5 December 2026 one a day, soon after midnight
  // GMT; since then several through the day). So a change compares the same
  // hours: the last week against the week that ended `days` before, each
  // four-hour band (GMT) both have counting once. { now, then, change, n },
  // or null where either week has under three snapshots in those bands.
  const DAY_MS = 86_400_000;
  const bandOf = (t) => Math.floor(new Date(t).getUTCHours() / 4);
  function weekAverages(pts, end, slack = 0) {
    const m = new Map();
    for (const q of pts) if (q.y != null && q.t <= end + slack && q.t > end - 7 * DAY_MS - slack) { const g = m.get(bandOf(q.t)) || { sum: 0, n: 0 }; g.sum += q.y; g.n++; m.set(bandOf(q.t), g); }
    return m;
  }
  function likeForLike(pts, days) {
    const last = pts.length ? pts[pts.length - 1].t : 0;
    return sameBands(weekAverages(pts, last), weekAverages(pts, last - days * DAY_MS, days > 200 ? 14 * DAY_MS : 0), 1);
  }
  function sameBands(a, b, least) {
    const both = [...a.keys()].filter(k => b.has(k) && a.get(k).n >= least && b.get(k).n >= least);
    const count = (m) => both.reduce((x, k) => x + m.get(k).n, 0), mean = (m) => both.reduce((x, k) => x + m.get(k).sum / m.get(k).n, 0) / both.length;
    if (!both.length || count(a) < 3 || count(b) < 3) return null;
    const now = mean(a), then = mean(b);
    return then > 0 ? { now, then, change: now / then - 1, n: [count(a), count(b)] } : null;
  }
  const changeText = (c) => (c == null ? '<span class="ax-dash">–</span>' : Math.abs(c) < 0.0005 ? 'no change' : `<span class="${c > 0 ? 'ax-up' : 'ax-down'}">${c > 0 ? '▲' : '▼'} ${UI.pct(Math.abs(c))}</span>`);

  // ── chart factory ─────────────────────────────────────────────────────────
  // Every chart is drawn by ChartKit (site/chart-kit.js), which gives each one
  // the same Customize + Export controls (and, on time-series lines, type chips
  // and a date-range slider) and remembers each chart's appearance.
  const CK = window.ChartKit;
  function destroy(id) { if (CK) CK.destroy(id); }

  // Browser zoom changes window.devicePixelRatio but fires no resize event, which
  // is what left Chart.js canvases at a stale scale (tooltip/crosshair landing on
  // the wrong point + a momentary glitch). Watch DPR via a matchMedia query that
  // re-arms after every change, and resize all live charts when it shifts.
  (function watchZoom() {
    let last = window.devicePixelRatio || 1;
    const resizeAll = () => { if (CK) CK.resizeAll(); };
    const arm = () => {
      const mq = matchMedia(`(resolution: ${last}dppx)`);
      const onChange = () => {
        const now = window.devicePixelRatio || 1;
        if (now !== last) { last = now; resizeAll(); }
        arm(); // re-arm for the new ratio
      };
      mq.addEventListener ? mq.addEventListener('change', onChange, { once: true })
                          : mq.addListener(onChange);
    };
    arm();
    // Belt-and-braces: a debounced window resize also re-syncs (covers zoom paths
    // that DO emit resize, and normal layout reflows).
    let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(resizeAll, 150); });
  })();

  // Bar with value labels at the end of each bar. `color` is one hex (uniform
  // bars) or an array (per bar). opts: { valueTitle, categoryTitle, valueFormat }.
  function barChart(id, labels, data, color = BLUE, horizontal = false, opts = {}) {
    return CK ? CK.bar(id, { labels, values: data, colors: color, horizontal, ...opts }) : null;
  }

  // Horizontal STACKED bar. `datasets` = [{ key, label, data:[per-category], color }].
  // Used by the cross-game charts: one "San Andreas" bar stacks SA-MP + open.mp
  // (+ MTA:SA); other platforms are single-segment bars. Row totals at the end.
  function stackedBar(id, labels, datasets, opts = {}) {
    return CK ? CK.stacked(id, { labels, datasets, horizontal: true, ...opts }) : null;
  }

  // opts: { showValues=true, outside=false }.
  //  • outside:true → labels sit OUTSIDE the ring and read "value (pct%)" —
  //    used for the 2-slice open.mp-vs-SA-MP donuts.
  //  • otherwise   → compact in-ring labels on dark slice fills.
  function doughnut(id, labels, data, colors = PALETTE, opts = {}) {
    return CK ? CK.doughnut(id, { labels, values: data, colors, ...opts }) : null;
  }

  // Time-series line. `series` = [{ key, label, color, points:[{ t:ms, y, est? }] }].
  // opts: { xLabel, yLabel, range: '1D'|'1W'|'1M'|'3M'|'6M'|'1Y'|'All', defaults }.
  function lineChart(id, series, opts = {}) {
    return CK ? CK.line(id, { series, ...opts }) : null;
  }

  // ── sub-tabs ───────────────────────────────────────────────────────────────
  tabsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (btn) activate(btn.dataset.tab);
  });
  function activate(tab) {
    if (!['live', 'trends', 'analysis', 'breakdown', 'geography', 'othergames', 'sources', 'embed'].includes(tab)) tab = 'live';
    _activeTab = tab;
    tabsEl.querySelectorAll('.dash-tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    panelsEl.querySelectorAll('.dash-panel').forEach(p => p.dataset.active = String(p.dataset.tab === tab));
    renderTab(tab);
  }

  // Deep-link a sub-tab via #dashboard-geography etc. (shareable + testable).
  function tabFromHash() {
    const m = (location.hash || '').match(/^#dashboard-(live|trends|analysis|breakdown|geography|othergames|sources|embed)$/);
    return m ? m[1] : null;
  }
  window.addEventListener('hashchange', () => { const t = tabFromHash(); if (t) activate(t); });

  // The time zone changed (Settings): the tab on screen written again in it.
  document.addEventListener('ma:timezone', () => { if (_servers || ['othergames', 'sources', 'embed'].includes(_activeTab)) renderTab(_activeTab); });

  // ── boot ────────────────────────────────────────────────────────────────────
  panelsEl.innerHTML = `
    <section class="dash-panel" data-tab="live"      data-active="true"></section>
    <section class="dash-panel" data-tab="trends"    data-active="false"></section>
    <section class="dash-panel" data-tab="analysis"   data-active="false"></section>
    <section class="dash-panel" data-tab="breakdown" data-active="false"></section>
    <section class="dash-panel" data-tab="geography"  data-active="false"></section>
    <section class="dash-panel" data-tab="othergames" data-active="false"></section>
    <section class="dash-panel" data-tab="sources"    data-active="false"></section>
    <section class="dash-panel" data-tab="embed"      data-active="false"></section>`;
  // Honour a deep-linked sub-tab on first load — deferred to the next tick so
  // every `const` helper defined below this IIFE block (skeleton, kpi, canvas…)
  // is initialised before activate()→renderTab() can reference them (avoids a
  // temporal-dead-zone crash on the deep-link path). The same tick paints the
  // active tab's LOADING state immediately, so the panel is never blank while the
  // open.mp fetch is in flight (previously it only rendered after the await).
  setTimeout(() => {
    const t = tabFromHash();
    if (t && t !== _activeTab) activate(t);
    else renderTab(_activeTab);
  }, 0);
  // Also deferred: with a cached snapshot load() renders synchronously, which
  // would otherwise run before the helper consts below (kpi, canvas…) exist.
  setTimeout(load, 0);

  async function load() {
    const cached = cachedServers();
    if (cached) { _servers = cached; _error = null; }
    else {
      try { _servers = await fetchServers(); cacheServers(_servers); _error = null; }
      catch (err) { console.error('[dashboard] fetch failed', err); _error = err.message || String(err); }
    }
    // Re-render any tab that overlays the long-term SA history once it loads
    // (trends + the all-platform lines on benchmarking & analysis).
    fetchHistory().then(h => { _history = h; if (['trends', 'othergames', 'analysis'].includes(_activeTab)) renderTab(_activeTab); });
    updateHomeCard();
    _geoLoaded = false;
    renderTab(_activeTab);

    if (_pollTimer) clearInterval(_pollTimer);
    _pollTimer = setInterval(async () => {
      try {
        _servers = await fetchServers(); cacheServers(_servers); _error = null;
        updateHomeCard();
        if (_activeTab !== 'geography') renderTab(_activeTab);
      } catch (err) { console.warn('[dashboard] poll failed', err); }
    }, POLL_MS);
  }

  // Function declaration (hoisted) so an early hash-driven activate() that calls
  // renderTab during boot can't hit a temporal-dead-zone on `panel`.
  function panel(tab) { return panelsEl.querySelector(`.dash-panel[data-tab="${tab}"]`); }

  function renderTab(tab) {
    const el = panel(tab);
    if (!el) return;
    // Benchmarking + Sources read committed data, not the live open.mp list —
    // render them even while the open.mp fetch is pending/failed.
    if (tab === 'othergames') return renderOtherGames(el);
    if (tab === 'sources')    return renderSources(el);
    if (tab === 'embed')      return renderEmbed(el);
    if (_error && !_servers) { el.innerHTML = `<div class="dash-error">Couldn't reach <code>api.open.mp</code> — ${_error}</div>`; return; }
    if (!_servers) { el.innerHTML = skeleton(); return; }
    if (tab === 'live')      return renderLive(el);
    if (tab === 'trends')    return renderTrends(el);
    if (tab === 'breakdown') return renderBreakdown(el);
    if (tab === 'geography') return renderGeography(el);
    if (tab === 'analysis')  return renderAnalysis(el);
  }

  // Loading state — a spinner + message, shown while the live open.mp snapshot is
  // being fetched (replaces the old blank/skeleton flash).
  const skeleton = () => `
    <div class="dash-loading">
      <div class="dash-spinner" aria-hidden="true"></div>
      <div class="dash-loading-text">Loading data — please wait…</div>
      <div class="dash-loading-sub">Fetching the live open.mp + SA-MP server list.</div>
    </div>`;

  function updateHomeCard() {
    const el = document.getElementById('home-players-count');
    if (el && _servers) el.textContent = fmt(totals(_servers).totalPlayers);
  }

  // ══ TAB: Live Servers ═══════════════════════════════════════════════════════
  // How many are playing now, and every server as one table (rank, genre,
  // language, players and slots, platform, share): sorted by a header, found
  // by typing.
  function renderLive(el) {
    const t = totals(_servers), list = rows();
    el.innerHTML = `
      ${UI.stats([
        [fmt(t.totalPlayers), 'Players online', 'in the latest hourly snapshot'],
        [fmt(t.ompPlayers), 'On open.mp servers', `${pctS(t.ompPlayers, t.totalPlayers)} of players`],
        [fmt(t.sampPlayers), 'On SA-MP servers', `${pctS(t.sampPlayers, t.totalPlayers)} of players`],
        [fmt(t.totalServers), 'Servers listed', `${fmt(t.activeServers)} with someone playing`],
        [fmt(t.ompServers), 'open.mp servers', `${pctS(t.ompServers, t.totalServers)} of servers`],
        [fmt(t.sampServers), 'SA-MP servers', `${pctS(t.sampServers, t.totalServers)} of servers`],
      ])}
      ${UI.section('Servers', 'Which servers are the largest and what is each one? Every server on the open.mp list; search by name, gamemode, genre, language, version or address.',
        UI.table([
          { k: 'rank', t: '#', num: true, r: r => fmt(r.rank) },
          { k: 'name', t: 'Server', cls: 'ax-clip', r: r => `<span title="${esc(r.name)}\n${esc(r.gm)}\n${esc(r.ip)}">${esc(r.name)}</span>` },
          { k: 'genre', t: 'Genre' }, { k: 'lang', t: 'Language' },
          { k: 'pc', t: 'Players', num: true, r: r => fmt(r.pc) }, { k: 'pm', t: 'Slots', num: true, r: r => fmt(r.pm) },
          { k: 'fill', t: 'Full', num: true, r: r => UI.pct(r.fill) },
          { k: 'platform', t: 'Platform' }, { k: 'version', t: 'Version', cls: 'ax-low', r: r => `<span class="ax-code">${esc(r.version)}</span>` },
          { k: 'share', t: 'Share of players', num: true, r: r => UI.pct(r.share) },
        ], list, { sortKey: 'pc', limit: 25, label: 'Servers', search: r => `${r.name} ${r.gm} ${r.genre} ${r.lang} ${r.langRaw} ${r.platform} ${r.version} ${r.ip}` }),
        UI.search('Search servers', 'Search servers'))}`;
    UI.fill(el);
  }

  // ══ TAB: Trends ═════════════════════════════════════════════════════════════
  function renderTrends(el) {
    if (!_rendered.has('trends')) {
      el.innerHTML = `
        <div class="chart-toolbar dash-table-toolbar">
          <h3 class="trend-title">Player &amp; Server <span class="dim">trends</span> ${tip('Built from real archived snapshots: SACNR Monitor SA-MP totals (yearly, 2010→2022) + api.open.mp/servers via the Internet Archive (2023→), refreshed hourly. Defaults to the last week; pick “All” for the full 2010→today timeline. % cards compare the newest point with one period ago. Each chart also has its own date slider.')}</h3>
          <div class="dash-controls" id="trend-range-btns">
            ${RANGES.map(r => `<button class="btn-range${r.key === _trendRange ? ' active' : ''}" data-range="${r.key}">${r.label}</button>`).join('')}
          </div>
        </div>
        <div class="kpi-row" id="trend-kpis"></div>
        <div class="chart-grid">
          <div class="chart-panel"><h3>Players <span class="dim">online</span> ${tip('Total concurrent players across all listed servers over time.')}</h3>${canvas('trend-players', 300)}</div>
          <div class="chart-panel"><h3>Servers <span class="dim">listed</span> ${tip('Total number of servers in the master list over time.')}</h3>${canvas('trend-servers', 300)}</div>
        </div>
        <div class="chart-panel">
          <h3>open.mp vs SA-MP <span class="dim">players over time</span> ${tip('How the player base splits between open.mp (purple) and legacy SA-MP (orange). Watch open.mp climb as SA-MP declines.')}</h3>${canvas('trend-split', 300)}
        </div>
        <p class="dash-note" id="trend-note" style="margin-top:14px"></p>
        <div id="trend-tables"></div>`;
      el.querySelector('#trend-range-btns').addEventListener('click', (e) => {
        const b = e.target.closest('[data-range]'); if (!b) return;
        _trendRange = b.dataset.range;
        el.querySelectorAll('.btn-range').forEach(x => x.classList.toggle('active', x === b));
        drawTrends();
      });
      _rendered.add('trends');
    }
    drawTrends();
  }

  function drawTrends() {
    const note = document.getElementById('trend-note');
    if (_history == null) { if (note) note.textContent = 'Loading history…'; return; }
    const range = RANGES.find(r => r.key === _trendRange) || RANGES[0];
    const cutoff = Date.now() - range.days * 86_400_000;
    const pts = _history.filter(p => new Date(p.t).getTime() >= cutoff);

    // Charts get the FULL history; the range button sets each chart's date
    // window (its own slider can then fine-tune it). The axis follows the
    // window (ChartKit.time.axis): hours, weekdays, days, months or years.
    if (_history.length >= 2) {
      const T = (p) => Date.parse(p.t);
      const lineOpts = (yLabel) => ({ yLabel, range: range.ck });
      lineChart('trend-players', [{ key: 'total', label: 'Total players', color: BLUE, points: _history.map(p => ({ t: T(p), y: p.p, est: !!p.est })) }],
        lineOpts('Players online'));
      lineChart('trend-servers', [{ key: 'total', label: 'Total servers', color: BLUE, points: _history.map(p => ({ t: T(p), y: p.s, est: !!p.est })) }],
        lineOpts('Servers listed'));
      // open.mp only existed from 2023 — before that op=0. Drop those leading
      // zeros so the purple line simply begins where open.mp data starts.
      lineChart('trend-split', [
        { key: 'omp',  label: 'open.mp players', color: OMP,  points: _history.filter(p => p.op > 0).map(p => ({ t: T(p), y: p.op, est: !!p.est })) },
        { key: 'samp', label: 'SA-MP players',   color: SAMP, points: _history.map(p => ({ t: T(p), y: p.sp, est: !!p.est })) },
      ], { ...lineOpts('Players online'), stack: true });
    }

    if (pts.length < 2) {
      const k = document.getElementById('trend-kpis'); if (k) k.innerHTML = '';
      if (note) note.textContent = 'Not enough recorded in this range yet. It fills in as snapshots are taken.';
      return;
    }

    // The cards: the latest figure, and the change over the period, like for
    // like (likeForLike: the same hours of the day). Over a day: the snapshot
    // nearest the same time yesterday, if one is within three hours. "All"
    // shows the figures alone.
    const b = pts[pts.length - 1], days = range.days, all = _trendRange === 'all';
    const series = (f) => _history.filter(p => p[f] != null).map(p => ({ t: Date.parse(p.t), y: p[f] }));
    const compare = (f) => {
      if (all) return null;
      const list = series(f), last = list[list.length - 1];
      if (days > 1) return likeForLike(list, days);
      const near = list.reduce((best, q) => (Math.abs(q.t - (last.t - DAY_MS)) < Math.abs((best ? best.t : 0) - (last.t - DAY_MS)) ? q : best), null);
      return near && Math.abs(near.t - (last.t - DAY_MS)) <= 3 * 3_600_000 && near.y ? { now: last.y, then: near.y, change: last.y / near.y - 1 } : null;
    };
    const since = { day: 'the same time yesterday', week: 'the week before', mo: 'a month before', qtr: 'three months before', half: 'six months before', yr: 'a year before' }[_trendRange] || '';
    const kpiEl = document.getElementById('trend-kpis');
    if (kpiEl) kpiEl.innerHTML = [['Total players', 'p'], ['open.mp players', 'op'], ['SA-MP players', 'sp'], ['Total servers', 's'], ['open.mp servers', 'os'], ['SA-MP servers', 'ss']].map(([label, f]) => {
      const c = compare(f);
      const line = all ? '' : c ? `<span class="kpi-delta">${changeText(c.change)} <span class="dim">against ${since}</span></span><span class="kpi-when">${days > 1 ? `week’s average ${fmt(Math.round(c.now))}, was ${fmt(Math.round(c.then))}` : `was ${fmt(c.then)}`}</span>`
        : `<span class="kpi-delta dim">Nothing recorded to compare with ${since}</span>`;
      return `<div class="kpi-card"><div class="kpi-label">${label}</div><div class="kpi-value">${fmt(b[f])}</div>${line}</div>`;
    }).join('');

    drawTrendTables();
    if (note) note.innerHTML = `${all ? 'SACNR Monitor’s SA-MP totals (yearly, 2010 to 2022), then archived open.mp snapshots. open.mp and SA-MP are told apart from 2023 on; earlier years are all SA-MP. ' : 'A change compares the last week with the week that ended that long before, over the same hours of the day. '}${RECORDED}`;
  }
  const RECORDED = 'Until 5 December 2026 each day was recorded once, soon after midnight GMT; since then several times, so charts read higher from that day on: the afternoon and evening are busier.';

  // The history as tables: each month (average, peak, low, change), then the
  // week's and the day's shape. Days and hours are in the zone times are shown
  // in. The history has about one snapshot a day before the hourly recorder
  // and a handful a day since, so each row says how many it stands on.
  function drawTrendTables() {
    const box = document.getElementById('trend-tables');
    if (!box || !_history || _history.length < 2) return;
    const T = window.ChartKit.time, now = Date.now(), DAY = 86_400_000;
    const pts = _history.filter(p => !p.est && p.p != null).map(p => ({ t: Date.parse(p.t), p: p.p, s: p.s })).filter(p => Number.isFinite(p.t));
    const bucket = (list, keyOf, nameOf) => {
      const m = new Map();
      for (const p of list) { const k = keyOf(p); const g = m.get(k) || { key: k, name: nameOf(p), n: 0, sum: 0, peak: -Infinity, low: Infinity, servers: 0 }; g.n++; g.sum += p.p; g.servers += p.s || 0; g.peak = Math.max(g.peak, p.p); g.low = Math.min(g.low, p.p); m.set(k, g); }
      return [...m.values()].map(g => ({ ...g, avg: g.sum / g.n, avgServers: g.servers / g.n }));
    };
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
    const months = bucket(pts.filter(p => now - p.t < 400 * DAY), p => { const q = T.parts(p.t); return q.y * 12 + q.m - 1; }, p => { const q = T.parts(p.t); return `${MON[q.m - 1]} ${q.y}`; })
      .sort((a, b) => a.key - b.key);
    // (the change: the same hours of the day in both months, three snapshots or more in each band)
    const bands = (g) => { const m = new Map(); for (const p of pts) { const q = T.parts(p.t); if (q.y * 12 + q.m - 1 !== g.key) continue; const k = bandOf(p.t), c = m.get(k) || { sum: 0, n: 0 }; c.sum += p.p; c.n++; m.set(k, c); } return m; };
    months.forEach((g, i) => { const prev = months[i - 1], c = prev && prev.key === g.key - 1 ? sameBands(bands(g), bands(prev), 3) : null; g.change = c ? c.change : null; });
    const recent = pts.filter(p => now - p.t < 180 * DAY);
    const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], FULL = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
    const week = bucket(recent, p => WD.indexOf(T.parts(p.t).wd), p => FULL[T.parts(p.t).wd]).sort((a, b) => a.key - b.key);
    const band = (h) => Math.floor(h / 4);
    const day = bucket(recent, p => band(T.parts(p.t).h), p => { const b = band(T.parts(p.t).h) * 4; return T.band(b, b + 4); }).sort((a, b) => a.key - b.key);
    const top = Math.max(...week.map(g => g.avg), ...day.map(g => g.avg), 1);
    const cols = (first) => [
      first,
      { k: 'avg', t: 'Average players', num: true, r: g => fmt(Math.round(g.avg)) },
      { t: '', cls: 'ax-barcell', r: g => UI.bar(g.avg / top) },
      { k: 'peak', t: 'Peak', num: true, r: g => fmt(g.peak) }, { k: 'low', t: 'Low', num: true, cls: 'ax-opt', r: g => fmt(g.low) },
      { k: 'n', t: 'Snapshots', num: true, cls: 'ax-opt', r: g => fmt(g.n), tip: 'How many recorded snapshots the row stands on.' },
    ];
    box.innerHTML = `
      ${UI.section('Month by month', 'How each month compares with the one before. The change is over the same hours of the day, so December’s extra afternoon snapshots don’t count as growth.',
        UI.table([
          { k: 'key', t: 'Month', r: g => esc(g.name) },
          { k: 'avg', t: 'Average players', num: true, r: g => fmt(Math.round(g.avg)) },
          { k: 'change', t: 'Change', num: true, r: g => changeText(g.change), tip: 'Against the month before, over the same hours of the day.' },
          { k: 'peak', t: 'Peak', num: true, r: g => fmt(g.peak) }, { k: 'low', t: 'Low', num: true, cls: 'ax-opt', r: g => fmt(g.low) },
          { k: 'avgServers', t: 'Average servers', num: true, cls: 'ax-opt', r: g => fmt(Math.round(g.avgServers)) },
          { k: 'n', t: 'Snapshots', num: true, cls: 'ax-opt', r: g => fmt(g.n), tip: 'How many recorded snapshots the month stands on.' },
        ], months, { sortKey: 'key', label: 'Month by month', empty: 'Not enough history yet. Each month will be listed here with its average, peak and low.' }))}
      <div class="ax-grid">
        ${UI.section('By day of the week', 'Which days are busiest: players by weekday over the last 180 days.',
          UI.table(cols({ k: 'key', t: 'Day', r: g => esc(g.name) }), week, { sortKey: 'key', desc: false, label: 'Players by day of the week', empty: 'Not enough history yet.' }))}
        ${UI.section('By time of day', `When in the day players are on: four-hour bands in ${esc(T.label())}, the last 180 days. Most snapshots were taken soon after midnight GMT, so the other bands stand on few.`,
          UI.table(cols({ k: 'key', t: 'Hours', r: g => esc(g.name) }), day, { sortKey: 'key', desc: false, label: 'Players by time of day', empty: 'Not enough history yet.' }))}
      </div>`;
    UI.fill(box);
  }

  // ══ TAB: Structure (was Breakdown) ═════════════════════════════════════════
  // How the player base is spread over the servers: how much the largest
  // hold, the long tail of small and empty ones, how full they are, which
  // versions they run, how many are locked.
  const SIZE_BANDS = [['Empty', 0, 0], ['1 to 9', 1, 9], ['10 to 49', 10, 49], ['50 to 99', 50, 99], ['100 to 499', 100, 499], ['500 and more', 500, Infinity]];
  const FILL_BANDS = [['Empty', -1, 0], ['Under a quarter', 0, 0.25], ['A quarter to half', 0.25, 0.5], ['Half to three quarters', 0.5, 0.75], ['Three quarters or more', 0.75, 0.9999], ['Full', 0.9999, Infinity]];
  let _curve = null;
  function renderBreakdown(el) {
    const t = totals(_servers), list = rows(), P = t.totalPlayers, S = t.totalServers;
    const active = list.filter(r => r.pc > 0);
    const full = list.filter(r => r.pm && r.pc >= r.pm);
    const locked = list.filter(r => r.locked);
    const median = active.length ? active[Math.floor((active.length - 1) / 2)].pc : 0;
    // Concentration: the share of players the largest n servers hold.
    const sets = [['All servers', list, 'neutral'], ['open.mp', list.filter(r => r.omp), 'violet'], ['SA-MP', list.filter(r => !r.omp), 'ember']];
    const topShare = (rs, n) => { const all = rs.reduce((a, r) => a + r.pc, 0); return all ? rs.slice(0, n).reduce((a, r) => a + r.pc, 0) / all : null; };
    const halfAt = (rs) => { const all = rs.reduce((a, r) => a + r.pc, 0); let sum = 0; for (let i = 0; i < rs.length; i++) { sum += rs[i].pc; if (sum * 2 >= all) return i + 1; } return null; };
    const conc = [1, 5, 10, 50, 100].map(n => ({ n, name: n === 1 ? 'The largest server' : `The largest ${n}`, a: topShare(sets[0][1], n), o: topShare(sets[1][1], n), s: topShare(sets[2][1], n) }));
    const banded = (bands, of) => bands.map(([name, lo, hi]) => {
      const rs = list.filter(r => { const v = of(r); return v != null && (lo === hi ? v === lo : lo < 0 ? v <= hi : v > lo - (Number.isInteger(lo) ? 1 : 0) && v <= hi); });
      const pl = rs.reduce((a, r) => a + r.pc, 0);
      return { name, servers: rs.length, players: pl, serverShare: S ? rs.length / S : null, playerShare: P ? pl / P : null };
    });
    const sizes = banded(SIZE_BANDS, r => r.pc);
    const fills = FILL_BANDS.map(([name, lo, hi]) => {
      const rs = list.filter(r => r.pm > 0 && (lo < 0 ? r.pc === 0 : r.pc > 0 && r.fill > lo && r.fill <= hi));
      const pl = rs.reduce((a, r) => a + r.pc, 0);
      return { name, servers: rs.length, players: pl, serverShare: S ? rs.length / S : null, playerShare: P ? pl / P : null };
    });
    const barCols = (first) => [first,
      { k: 'servers', t: 'Servers', num: true, r: g => fmt(g.servers) }, { k: 'serverShare', t: 'Share', num: true, r: g => UI.pct(g.serverShare) }, { t: '', cls: 'ax-barcell', r: g => UI.bar(g.serverShare) },
      { k: 'players', t: 'Players', num: true, r: g => fmt(g.players) }, { k: 'playerShare', t: 'Share', num: true, r: g => UI.pct(g.playerShare) }, { t: '', cls: 'ax-barcell', r: g => UI.bar(g.playerShare) }];
    const versions = groups(list, r => `${r.platform} ${r.version}`, 'servers').map(g => ({ ...g, platform: g.name.startsWith('open.mp') ? 'open.mp' : 'SA-MP', version: g.name.replace(/^(open\.mp|SA-MP) /, '') }));
    const platforms = groups(list, r => r.platform, 'players').map(g => ({ ...g, empty: list.filter(r => r.platform === g.name && r.pc === 0).length }));
    const openness = groups(list, r => (r.locked ? 'Needs a password' : 'Open to anyone'), 'servers');
    const fullest = active.filter(r => r.pm >= 10).sort((a, b) => b.fill - a.fill || b.pc - a.pc);
    el.innerHTML = `
      ${UI.stats([
        [fmt(active.length), 'Servers with players', `${pctS(active.length, S)} of the ${fmt(S)} listed`],
        [fmt(S - active.length), 'Empty servers', `${pctS(S - active.length, S)} have nobody on`],
        [fmt(median), 'Typical server', 'players on the median server that has any'],
        [fmt(full.length), 'Full servers', 'as many players as slots'],
        [fmt(locked.length), 'Need a password', `${pctS(locked.length, S)} of servers`],
      ])}
      ${UI.section('Concentration', 'How much of the player base do the largest servers hold? Servers in order of size and the share of all players held so far.',
        `${UI.chart('bd-curve', 300, 'Share of players held by the largest servers')}
        ${UI.table([
          { t: 'Servers', r: g => esc(g.name) },
          { t: 'Of all players', num: true, r: g => UI.pct(g.a) }, { t: '', cls: 'ax-barcell', r: g => UI.bar(g.a) },
          { t: 'Of open.mp players', num: true, r: g => UI.pct(g.o) }, { t: 'Of SA-MP players', num: true, r: g => UI.pct(g.s) },
        ], conc, { label: 'Share of players held by the largest servers' })}
        <p class="ax-note ax-after">Half of all players are on the largest ${fmt(halfAt(sets[0][1]))} servers; half of open.mp’s on its largest ${fmt(halfAt(sets[1][1]))}, half of SA-MP’s on its largest ${fmt(halfAt(sets[2][1]))}.</p>`)}
      ${UI.section('Servers by size', 'How long is the tail? Servers grouped by how many are playing, with each group’s share of servers and of players.',
        UI.table(barCols({ t: 'Players on the server', r: g => esc(g.name) }), sizes, { label: 'Servers by size' }))}
      ${UI.section('How full servers are', 'Are servers near their limit? Players as a share of slots, for servers that state their slots.',
        UI.table(barCols({ t: 'Slots taken', r: g => esc(g.name) }), fills, { label: 'How full servers are' }))}
      ${UI.section('Fullest servers', 'Which servers are closest to full? Servers with ten slots or more, by the share taken.',
        UI.table([
          { k: 'name', t: 'Server', cls: 'ax-clip', r: r => `<span title="${esc(r.name)}">${esc(r.name)}</span>` }, { k: 'genre', t: 'Genre' },
          { k: 'pc', t: 'Players', num: true, r: r => fmt(r.pc) }, { k: 'pm', t: 'Slots', num: true, r: r => fmt(r.pm) }, { k: 'fill', t: 'Full', num: true, r: r => UI.pct(r.fill) },
          { k: 'platform', t: 'Platform' },
        ], fullest, { sortKey: 'fill', limit: 10, label: 'Fullest servers', empty: 'No server with ten slots or more has players right now.' }))}
      ${UI.section('Platforms', 'How do open.mp and SA-MP compare? Servers, players and how many of each platform’s servers are empty.',
        UI.table([{ k: 'name', t: 'Platform' }, ...GROUP_COLS, EACH_COL,
          { k: 'empty', t: 'Empty', num: true, r: g => `${fmt(g.empty)} (${pctS(g.empty, g.servers)})` }], platforms, { sortKey: 'players', label: 'Platforms' }))}
      ${UI.section('Versions', 'Which versions are in use? The server software each server reports. For open.mp’s rise over time, see Trends.',
        UI.table([{ k: 'version', t: 'Version', r: g => `<span class="ax-code">${esc(g.version)}</span>` }, { k: 'platform', t: 'Platform' }, ...GROUP_COLS], versions, { sortKey: 'servers', limit: 12, label: 'Versions' }))}
      ${UI.section('Open or locked', 'Can anyone join? Servers that need a password and the players on them.',
        UI.table([{ k: 'name', t: 'Server' }, ...GROUP_COLS, EACH_COL], openness, { sortKey: 'servers', label: 'Open or locked' }))}`;
    UI.fill(el);

    // The curve: rank across (a log scale: the first few servers matter most),
    // the share of players held up to that rank up.
    const cv = document.getElementById('bd-curve');
    if (_curve) { _curve.destroy(); _curve = null; }
    if (cv && typeof Chart !== 'undefined') {
      const cum = (rs) => { const all = rs.reduce((a, r) => a + r.pc, 0); let sum = 0; return rs.filter(r => r.pc > 0).map((r, i) => ({ x: i + 1, y: all ? (sum += r.pc) / all * 100 : 0 })); };
      _curve = new Chart(cv, {
        type: 'line',
        data: { datasets: sets.map(([label, rs, hue]) => ({ label, data: cum(rs), borderColor: KP[hue], backgroundColor: KP[hue], borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0 })) },
        options: {
          responsive: true, maintainAspectRatio: false, animation: { duration: CK.calm ? 0 : 300 },
          interaction: { mode: 'nearest', axis: 'x', intersect: false },
          scales: {
            x: { type: 'logarithmic', min: 1, grid: { color: KP.grid }, border: { color: KP.grid },
                 ticks: { color: KP.axis, font: { size: 11 }, maxRotation: 0, callback: (v) => ([1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].includes(v) ? fmt(v) : '') },
                 title: { display: true, text: 'Servers, the largest first', color: KP.axis, font: { size: 11, weight: '500' } } },
            y: { min: 0, max: 100, grid: { color: KP.grid }, border: { color: KP.grid }, ticks: { color: KP.axis, font: { size: 11 }, callback: (v) => `${v}%` },
                 title: { display: true, text: 'Share of players held', color: KP.axis, font: { size: 11, weight: '500' } } },
          },
          plugins: {
            datalabels: { display: false },
            legend: { display: true, position: 'top', align: 'start', labels: { color: KP.ink, font: { size: 12 }, boxWidth: 10, boxHeight: 10, padding: 16 } },
            tooltip: { ...CK.tooltip, callbacks: { title: (items) => (items[0] ? `The largest ${fmt(items[0].parsed.x)}` : ''), label: (it) => ` ${it.dataset.label}: ${it.parsed.y.toFixed(1)}% of its players` } },
          },
        },
      });
    }
  }

  // ══ TAB: Geography ══════════════════════════════════════════════════════════
  function renderGeography(el) {
    if (!_rendered.has('geography')) {
      el.innerHTML = `
        <div id="geo-kpis"></div>
        ${UI.section('Map', 'Where are the servers? Each circle is a place: the larger, the more servers there; its colour, how many are playing on them. Press one for its largest servers.',
          `<div class="geo-map-wrap"><div id="geo-map" class="geo-map"></div><div class="geo-legend" id="geo-legend"></div></div><p class="ax-note ax-after" id="geo-status">Finding where the servers are…</p>`,
          `<span class="seg" role="group" aria-label="Servers on the map" id="geo-filter-btns">${[['all', 'All'], ['omp', 'open.mp'], ['samp', 'SA-MP']].map(([v, l]) => `<button type="button" data-filter="${v}" aria-pressed="${v === _mapFilter}">${l}</button>`).join('')}</span>`)}
        <div id="geo-tables"></div>`;
      el.querySelector('#geo-filter-btns').addEventListener('click', (e) => {
        const b = e.target.closest('[data-filter]'); if (!b) return;
        _mapFilter = b.dataset.filter;
        el.querySelectorAll('#geo-filter-btns button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        if (_geoCache) drawMarkers(); // re-plot from cached geo without re-fetching
      });
      _rendered.add('geography');
    }

    const t = totals(_servers);
    if (_serverMap) setTimeout(() => _serverMap.invalidateSize(), 60);
    if (!_geoLoaded) { _geoLoaded = true; loadMap(); }
    else if (_geoCache) drawCountryChart();
  }

  // Cache resolved geo so the all/omp/samp toggle re-plots instantly.
  let _geoCache = null; // { ipGeo, servers }

  async function loadMap() {
    const statusEl = document.getElementById('geo-status');
    const mapEl = document.getElementById('geo-map');
    if (!mapEl || typeof L === 'undefined') { if (statusEl) statusEl.textContent = 'The map could not be loaded. The table below needs it too; try again later.'; return; }
    try {
      // 1) Build the map + borderless land FIRST so the dark map appears instantly
      //    — independent of the (slower, network-bound) IP geolocation below.
      if (_serverMap) { _serverMap.remove(); _serverMap = null; }
      const map = L.map(mapEl, {
        scrollWheelZoom: true, zoomControl: true, worldCopyJump: true,
        attributionControl: false, minZoom: 2, maxZoom: 8,
      });
      _serverMap = map;
      map.setView([20, 10], 2);

      // TRULY borderless: no tile basemap at all. We draw land masses ourselves
      // from a vendored world GeoJSON, filled solid with NO stroke — so there
      // are zero country borders. (CARTO/OSM raster tiles bake borders in.)
      // Draw it NOW so the dark map shows land immediately…
      await ensureLand(map);
      _markerLayer = L.layerGroup().addTo(map);
      // …then, because the Geography panel was display:none until this tab was
      // opened, Leaflet may have sized the container at 0×0. Recompute size and
      // REDRAW the land so its SVG paths reproject against the real dimensions —
      // this is what was leaving the basemap blank on the live page.
      const refresh = () => { map.invalidateSize(); ensureLand(map); };
      setTimeout(refresh, 60);
      setTimeout(refresh, 250);

      // 2) Now resolve server IP locations (geojs.io) and plot the markers.
      if (statusEl) statusEl.textContent = 'Finding where the servers are…';
      const uniqueIPs = [...new Set(_servers.map(s => s.ip?.split(':')[0]).filter(Boolean))];
      const ipGeo = {};
      for (let i = 0; i < uniqueIPs.length; i += 100) {
        const chunk = uniqueIPs.slice(i, i + 100);
        const rows = await fetch(`https://get.geojs.io/v1/ip/geo.json?ip=${chunk.join(',')}`).then(r => r.json()).catch(() => []);
        (Array.isArray(rows) ? rows : [rows]).forEach(r => {
          // geojs can return non-numeric coords (e.g. "nil") for unknown IPs —
          // skip those, or Leaflet throws and aborts the whole map + country chart.
          const lat = parseFloat(r && r.latitude), lon = parseFloat(r && r.longitude);
          if (r && r.ip && Number.isFinite(lat) && Number.isFinite(lon)) ipGeo[r.ip] = { lat, lon, country: r.country || 'Unknown' };
        });
      }
      _geoCache = { ipGeo, asked: uniqueIPs.length };

      drawMarkers();
      drawCountryChart();
    } catch (err) {
      console.error('[dashboard] map', err);
      if (statusEl) statusEl.textContent = 'The map could not be drawn. Reload the page to try again.';
    }
  }

  let _markerLayer = null;
  let _worldGeo = null; // cached vendored GeoJSON

  // Draw solid, border-less land polygons as the basemap. Sea = dark container
  // background (theme.css).
  let _landLayer = null;
  async function ensureLand(map) {
    // Land on sea, both in the theme's colours (theme.css: .geo-land, #geo-map),
    // with no country borders (the stroke is the fill).
    if (!_worldGeo) {
      try {
        _worldGeo = await fetch('assets/geo/world-countries.json').then(r => r.json());
      } catch (e) { console.warn('[dashboard] world geo load failed', e); return; }
    }
    if (_landLayer) { map.removeLayer(_landLayer); _landLayer = null; }
    _landLayer = L.geoJSON(_worldGeo, {
      style: { className: 'geo-land', fillOpacity: 1, weight: 0.6, opacity: 1 },
      interactive: false,
    }).addTo(map);
    _landLayer.bringToBack();   // land under the markers, above the sea
  }

  function filteredServers() {
    if (_mapFilter === 'omp') return _servers.filter(s => s.omp);
    if (_mapFilter === 'samp') return _servers.filter(s => !s.omp);
    return _servers;
  }

  function drawMarkers() {
    if (!_serverMap || !_geoCache || !_markerLayer) return;
    const { ipGeo } = _geoCache;
    _markerLayer.clearLayers();
    const list = filteredServers(), levels = [KP.fill[0], KP.fill[2], KP.fill[4]];
    const legend = document.getElementById('geo-legend');
    if (legend) legend.innerHTML = ['Up to 20 players', '21 to 100', 'Over 100'].map((t, i) => `<span><i style="background:${levels[i]}"></i>${t}</span>`).join('');
    const clusters = {};
    list.forEach(s => {
      const geo = ipGeo[s.ip?.split(':')[0]];
      if (!geo) return;
      const key = `${Math.round(geo.lat)},${Math.round(geo.lon)}`;
      (clusters[key] ||= { geo, servers: [] }).servers.push(s);
    });
    const markers = [];
    Object.values(clusters).forEach(({ geo, servers }) => {
      const players = servers.reduce((a, s) => a + (s.pc || 0), 0);
      const radius = Math.max(6, Math.min(28, 6 + Math.sqrt(servers.length) * 4));
      const color = levels[players > 100 ? 2 : players > 20 ? 1 : 0];
      const top5 = servers.slice().sort((a, b) => (b.pc || 0) - (a.pc || 0)).slice(0, 5);
      const popup = `<div class="geo-popup">
        <div class="geo-popup-h">${esc(geo.country) || 'Unknown'}</div>
        <div class="geo-popup-sub">${fmt(servers.length)} server${servers.length > 1 ? 's' : ''}, ${fmt(players)} players</div>
        ${top5.map(s => `<div class="geo-popup-row"><span>${esc(s.hn)}</span><b>${s.pc}/${s.pm}</b></div>`).join('')}
      </div>`;
      const m = L.circleMarker([geo.lat, geo.lon], { radius, fillColor: color, color: KP.ground, fillOpacity: 0.85, weight: 1.5 }).bindPopup(popup, { maxWidth: 240 });
      _markerLayer.addLayer(m); markers.push(m);
    });
    if (markers.length) _serverMap.fitBounds(L.featureGroup(markers).getBounds().pad(0.1), { maxZoom: 5 });
    else _serverMap.setView([20, 10], 2);

    const statusEl = document.getElementById('geo-status');
    const placed = list.filter(q => ipGeo[q.ip?.split(':')[0]]).length;
    if (statusEl) statusEl.textContent = `${fmt(placed)} of ${fmt(list.length)} ${_mapFilter === 'all' ? '' : _mapFilter === 'omp' ? 'open.mp ' : 'SA-MP '}servers placed, by where their address is registered (geojs.io). That is where a server is hosted, not where its players are.`;
  }

  // Where the servers are: figures over the map, then every country as a
  // table and the largest as bars, by servers or by players.
  function drawCountryChart() {
    if (!_geoCache) return;
    const { ipGeo } = _geoCache;
    const shown = new Set(filteredServers().map(s => s.ip));
    const placed = rows().filter(r => shown.has(r.ip)).map(r => ({ ...r, country: (ipGeo[r.ip?.split(':')[0]] || {}).country })).filter(r => r.country);
    const by = measure('country', 'servers');
    const list = groups(placed, r => r.country, by);
    const kp = document.getElementById('geo-kpis'), box = document.getElementById('geo-tables');
    const total = filteredServers().length;
    if (kp) kp.innerHTML = UI.stats([
      [fmt(placed.length), 'Servers placed', `${pctS(placed.length, total)} of ${fmt(total)}, by their address`],
      [fmt(list.length), 'Countries', 'with at least one server'],
      [list[0] ? list[0].name : '—', by === 'servers' ? 'Most servers' : 'Most players', list[0] ? `${fmt(list[0][by])} ${by}, ${UI.pct(by === 'servers' ? list[0].serverShare : list[0].playerShare)}` : ''],
      [list.length ? UI.pct(list.slice(0, 3).reduce((a, g) => a + (by === 'servers' ? g.serverShare : g.playerShare), 0)) : '—', 'In the top three countries', `of ${by}`],
    ]);
    if (!box) return;
    const top = list.slice(0, 12);
    box.innerHTML = UI.section('Countries', 'Where are the servers hosted and how many play on them? A server’s country is where its address is hosted, which is not always where its players are.',
      `${top.length ? UI.chart('geo-country', Math.max(160, 26 * top.length + 56), 'Largest countries') : ''}
      ${UI.table([{ k: 'name', t: 'Country' }, ...GROUP_COLS, EACH_COL], list, { sortKey: by, limit: 15, label: 'Countries', empty: 'No server has been placed yet. Countries appear once the addresses are located.' })}`,
      measureSwitch('country', 'servers'));
    UI.fill(box);
    if (top.length) barChart('geo-country', top.map(g => g.name), top.map(g => g[by]), BLUE, true, { valueTitle: by === 'servers' ? 'Servers' : 'Players online' });
  }

  // ══ TAB: Other Games ════════════════════════════════════════════════════════
  // GTA-multiplayer platforms beyond open.mp/SA-MP. Reads the committed
  // data/othergames-history.json (recorded hourly by Actions — those masters are
  // CORS-blocked for the browser). Currently RAGE:MP (GTA V); alt:V returns
  // nothing, FiveM's stream is too heavy, MTA/III/VC/IV have no usable API.
  let _otherHist = null; // null = not loaded yet, [] = loaded empty

  // Platform display metadata, keyed by the source id the recorder writes.
  // San Andreas is shown as two stacked segments (SA-MP orange + open.mp purple);
  // every other platform is one bar in its own distinct colour.
  // Per-game distinct hues. SA-MP=orange & open.mp=purple are RESERVED; every
  // other game uses a colour that's neither orange/purple nor the generic blue.
  const OG_PLATFORMS = {
samp:    { game: 'GTA: San Andreas', label: 'SA-MP',      color: KP.ember },
    omp:     { game: 'GTA: San Andreas', label: 'open.mp',    color: KP.violet },
    mtasa:   { game: 'GTA: San Andreas', label: 'MTA:SA',     color: KP.sand },
    ragemp:  { game: 'GTA V',            label: 'RAGE:MP',    color: KP.teal },
    vcmp:    { game: 'GTA: Vice City',   label: 'VC:MP',      color: KP.sky },
    fivem:   { game: 'GTA V',            label: 'FiveM',      color: KP.green },
    altv:    { game: 'GTA V',            label: 'alt:V',      color: KP.rose },
    // (no live master today: should one return, a tint of its game's hue)
    gta3mta: { game: 'GTA III',          label: 'MTA (III)',  color: KP.mix(KP.sand, KP.ground, 0.4) },
    vcmta:   { game: 'GTA: Vice City',   label: 'MTA (VC)',   color: KP.mix(KP.sky, KP.ground, 0.4) },
    ivmp:    { game: 'GTA IV',           label: 'IV:MP',      color: KP.mix(KP.teal, KP.ground, 0.4) },
  };

// What each platform has recorded: { key, label, game, color, players, servers,
  // slots } with players, servers and slots as [{ t, y }], oldest first.
  function platformList() {
    const out = {};
    const add = (key, field, iso, v) => {
      const t = Date.parse(iso);
      if (v == null || !Number.isFinite(t)) return;
      const q = (out[key] ||= { key, ...OG_PLATFORMS[key], players: [], servers: [], slots: [] });
      q[field].push({ t, y: v });
    };
    (_history || []).forEach((p) => {
      if (p.sp != null) { add('samp', 'players', p.t, p.sp); add('samp', 'servers', p.t, p.ss); }
      if (p.op > 0) { add('omp', 'players', p.t, p.op); add('omp', 'servers', p.t, p.os); }   // (from 2023 on)
    });
    (_otherHist || []).forEach((p) => {
      for (const [k, v] of Object.entries(p.sources || {})) {
        if (!OG_PLATFORMS[k] || k === 'samp' || k === 'omp' || !v) continue;
        add(k, 'players', p.t, v.players); add(k, 'servers', p.t, v.servers); add(k, 'slots', p.t, v.maxslots);
      }
    });
    return Object.keys(OG_PLATFORMS).map(k => out[k]).filter(q => q && q.players.length >= 2);
  }
  const lastOf = (list) => (list.length ? list[list.length - 1] : null);
  const meanOf = (list) => (list.length ? list.reduce((a, q) => a + q.y, 0) / list.length : null);
  const named = (q) => `<i class="ck-key" style="--c:${CK.inMode(q.color)}"></i>${esc(q.label)}`;
  const oneOf = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

  // A platform's last 30 days, a point a day, drawn small for its row.
  function spark(q) {
    const end = lastOf(q.players).t, days = new Map();
    for (const p of q.players) if (p.t > end - 30 * DAY_MS) { const k = Math.floor(p.t / DAY_MS), g = days.get(k) || { s: 0, n: 0 }; g.s += p.y; g.n++; days.set(k, g); }
    const v = [...days].map(([k, g]) => [k, g.s / g.n]);
    if (v.length < 3) return '';
    const x0 = v[0][0], x1 = v[v.length - 1][0], top = Math.max(...v.map(d => d[1]), 1);
    return `<svg class="ax-spark" viewBox="0 0 120 26" width="120" height="26" aria-hidden="true"><polyline points="${v.map(([k, y]) => `${((k - x0) / (x1 - x0) * 118 + 1).toFixed(1)},${(24 - y / top * 22).toFixed(1)}`).join(' ')}" fill="none" stroke="${CK.inMode(q.color)}" stroke-width="1.5"/></svg>`;
  }

  // Players by four-hour band of the reader's day, from the days recorded
  // through the day (three snapshots or more), the last 60 days.
  function throughTheDay(list) {
    const T = CK.time, since = Date.now() - 60 * DAY_MS, per = new Map();
    const dayKey = (t) => { const q = T.parts(t); return `${q.y}-${q.m}-${q.d}`; };
    (_history || []).forEach((p) => { const t = Date.parse(p.t); if (t > since) per.set(dayKey(t), (per.get(dayKey(t)) || 0) + 1); });
    const counts = Array(6).fill(0);
    const rows = list.map((q) => {
      const sum = Array(6).fill(0), n = Array(6).fill(0);
      for (const p of q.players) if (p.t > since && (per.get(dayKey(p.t)) || 0) >= 3) { const b = Math.floor(T.parts(p.t).h / 4); sum[b] += p.y; n[b]++; }
      n.forEach((c, i) => { counts[i] = Math.max(counts[i], c); });
      const avg = sum.map((v, i) => (n[i] ? v / n[i] : null)), top = Math.max(...avg.filter(v => v != null), 0);
      return { ...q, avg, top, best: avg.indexOf(top), low: Math.min(...avg.filter(v => v != null)) };
    });
    return { rows, counts, days: [...per.values()].filter(c => c >= 3).length, name: (b) => `${T.clock(b * 4)} to ${T.clock(b * 4 + 4)}`, short: (b) => T.band(b * 4, b * 4 + 4) };
  }

  function renderOtherGames(el) {
    if (_otherHist == null) {
      el.innerHTML = UI.emptyLine('Loading the platforms’ history…');
      fetch('data/othergames-history.json').then(r => r.ok ? r.json() : { points: [] })
        .then(o => { _otherHist = Array.isArray(o?.points) ? o.points : []; })
        .catch(() => { _otherHist = []; })
        .finally(() => { if (_activeTab === 'othergames') renderTab('othergames'); });
      return;
    }
    if (_history == null) { el.innerHTML = UI.emptyLine('Loading the platforms’ history…'); return; }   // (drawn when it arrives)
    const list = platformList();
    if (!list.length) { el.innerHTML = UI.emptyLine('No platform has been recorded yet. Each is listed here once it has two snapshots.'); return; }
    const by = measure('platforms'), T = CK.time, get = (k) => list.find(q => q.key === k);

    // Each platform in one row: where it is, where it has come from.
    const rows = list.map((q) => {
      const now = lastOf(q.players), week = q.players.filter(p => p.t > now.t - 7 * DAY_MS), peak = q.players.reduce((a, p) => (p.y > a.y ? p : a));
      const servers = lastOf(q.servers), live = _servers && (q.key === 'omp' || q.key === 'samp') ? _servers.filter(x => !!x.omp === (q.key === 'omp')) : null;
      const slots = lastOf(q.slots) || null;
      const change = Object.fromEntries([7, 30, 90, 180].map((d) => { const c = likeForLike(q.players, d); return [`c${d}`, c ? c.change : null]; }));
      return { ...q, now: now.y, at: now.t, week: meanOf(week), peak: peak.y, peakAt: peak.t, nServers: servers ? servers.y : null, each: servers && servers.y ? meanOf(week) / servers.y : null,
        nSlots: slots ? slots.y : live ? live.reduce((a, x) => a + (x.pm || 0), 0) : null, ...change };
    });
    rows.forEach((r) => { r.full = r.nSlots ? r.now / r.nSlots : null; });
    const all = rows.reduce((a, r) => a + r.week, 0);
    rows.forEach((r) => { r.share = r.week / all; });
    const latest = Math.max(...rows.map(r => r.at)), day = throughTheDay(list);

    // What the figures say, in a few sentences, each written from them.
    const say = [], big = [...rows].sort((a, b) => b.week - a.week), sized = rows.filter(r => r.week >= 500);
    const sa = rows.filter(r => r.game === 'GTA: San Andreas'), link = (id, text) => `<a href="#og-${id}" data-jump="og-${id}">${text}</a>`;
    say.push(`<b>${esc(big[0].label)} is the largest single platform</b> over the last week, with ${fmt(Math.round(big[0].week))} players on average, ${UI.pct(big[0].share)} of everyone counted here. San Andreas, across ${oneOf(sa.map(r => r.label))}, holds ${UI.pct(sa.reduce((a, r) => a + r.share, 0))}. ${link('table', 'Side by side')}`);
    const half = list.map(q => ({ q, c: likeForLike(q.players, 180) })).filter(x => x.c);
    if (half.length === list.length) {
      const part = (f) => half.filter(x => x.q.game === 'GTA: San Andreas').reduce((a, x) => a + x.c[f], 0) / half.reduce((a, x) => a + x.c[f], 0);
      const was = part('then'), is = part('now');
      if (Math.abs(is - was) >= 0.03) say.push(`<b>San Andreas has ${is > was ? 'gained' : 'lost'} ground</b>: ${(is * 100).toFixed(0)}% of players at the same hours of the day, against ${(was * 100).toFixed(0)}% six months ago. ${link('games', 'Share by game')}`);
    }
    const moved = sized.filter(r => r.c30 != null).sort((a, b) => b.c30 - a.c30);
    if (moved.length > 1) {
      const up = moved[0], down = moved[moved.length - 1];
      say.push(`<b>${up.c30 > 0 ? `${esc(up.label)} is growing fastest` : 'No large platform is growing'}</b>: ${up.c30 > 0 ? `up ${UI.pct(up.c30)} in a month` : `the best, ${esc(up.label)}, is down ${UI.pct(-up.c30)} in a month`}${down.c30 < 0 && down !== up ? `, while ${esc(down.label)} is down ${UI.pct(-down.c30)}` : ''}. ${link('growth', 'Growth')}`);
    }
    const omp = get('omp'), samp = get('samp');
    const ratio = omp && samp ? omp.players.map((p) => { const q = samp.players.find(x => x.t === p.t); return q ? { t: p.t, y: p.y / (p.y + q.y) * 100 } : null; }).filter(Boolean) : [];
    const ratioS = omp && samp ? omp.servers.map((p) => { const q = samp.servers.find(x => x.t === p.t); return q ? { t: p.t, y: p.y / (p.y + q.y) * 100 } : null; }).filter(Boolean) : [];
    if (ratio.length > 10) {
      const end = lastOf(ratio).t, now7 = meanOf(ratio.filter(p => p.t > end - 7 * DAY_MS)), then = meanOf(ratio.filter(p => Math.abs(p.t - (end - 180 * DAY_MS)) < 7 * DAY_MS));
      say.push(`<b>open.mp now carries ${now7.toFixed(0)}% of the players it shares with SA-MP</b>${then ? `, against ${then.toFixed(0)}% six months ago` : ''}, on ${lastOf(ratioS).y.toFixed(0)}% of the servers. ${link('move', 'SA-MP to open.mp')}`);
    }
    const crowd = rows.filter(r => r.each != null).sort((a, b) => b.each - a.each);
    if (crowd.length > 1) say.push(`<b>${esc(crowd[0].label)} packs ${fmt(Math.round(crowd[0].each))} players onto each server</b>; ${oneOf(crowd.slice(1).filter(r => r.week >= 500).map(r => `${esc(r.label)} has ${UI.fmt(r.each)}`))}. ${link('servers', 'Players per server')}`);
    const swing = day.rows.filter(r => r.top >= 500 && r.low > 0).sort((a, b) => b.top / b.low - a.top / a.low);
    if (day.days >= 3 && swing.length) say.push(`<b>${esc(swing[0].label)} swings most through the day</b>: ${(swing[0].top / swing[0].low).toFixed(1)} times as many players at its busiest (${day.name(swing[0].best)}) as at its quietest. ${link('day', 'Through the day')}`);

    const CH = (k, t, cls) => ({ k, t, num: true, cls, r: r => changeText(r[k]) });
    el.innerHTML = `
      <section class="ax-sec ax-brief"><div class="ax-head"><h4>In short</h4></div><ul>${say.map(t => `<li>${t}</li>`).join('')}</ul>
        <p class="ax-note">SA-MP, open.mp, MTA:SA (San Andreas), RAGE:MP (GTA V) and VC:MP (Vice City), each from its own public server list. Latest snapshot ${esc(T.stamp(latest))}. alt:V and FiveM are asked too and will appear if their lists answer; GTA III and GTA IV have no live list.</p></section>
      <div id="og-table">${UI.section('Platforms side by side', 'How large is each platform and which way is it going? A change compares a week with the week that ended that long before, over the same hours of the day.',
        UI.table([
          { k: 'label', t: 'Platform', r: named }, { k: 'game', t: 'Game', cls: 'ax-mid' },
          { k: 'now', t: 'Players now', num: true, r: r => fmt(r.now) }, { k: 'week', t: '7-day average', num: true, r: r => fmt(Math.round(r.week)) }, { k: 'share', t: 'Share', num: true, cls: 'ax-opt', r: r => UI.pct(r.share), tip: 'Of the 7-day averages of every platform here.' },
          CH('c7', '7-day change', 'ax-opt'), CH('c30', '30-day change'), CH('c90', '3-month change', 'ax-opt'), CH('c180', '6-month change'),
          { t: 'Last 30 days', cls: 'ax-barcell ax-sparkcell', r: spark },
          { k: 'peak', t: 'Highest recorded', num: true, cls: 'ax-opt', r: r => `${fmt(r.peak)} <span class="ax-dim">${esc(T.date(r.peakAt))}</span>` },
        ], rows, { sortKey: 'week', label: 'Platforms side by side' }))}</div>
      ${UI.section('Platforms now', 'Which platform is largest at the latest snapshot? One bar per game: San Andreas stacks SA-MP, open.mp and MTA:SA.',
        UI.chart('og-bench', 220, 'Platforms compared'), measureSwitch('platforms'))}
      ${UI.section('Platforms over time', `How has each platform moved? ${by === 'servers' ? 'Servers listed' : 'Players online'}, stacked to the total; View as shows them as lines, shares or bars.`,
        UI.chart('og-players', 360, 'Platforms over time'))}
      <div id="og-games">${UI.section('Share by game', 'Which game are people playing online? Each game’s share of the players on the platforms counted here.', UI.chart('og-share', 280, 'Share of players by game'))}</div>
      <div id="og-growth">${UI.section('Growth from the same start', 'Who is growing, whatever their size? Every platform set to 100 at the first week recorded daily. Weekly averages of the night’s snapshots (midnight to 6 am GMT), the hours recorded all along.',
        UI.chart('og-index', 300, 'Growth from the same start'))}</div>
      <div id="og-move">${UI.section('SA-MP to open.mp', 'How far has the move gone? open.mp’s share of the players and of the servers the two have between them.', UI.chart('og-move-c', 280, 'open.mp’s share of SA-MP and open.mp together'))}</div>
      <div id="og-servers">${UI.section('Players per server', 'A few crowded servers or many quiet ones? The 7-day average of players over the servers listed; slots where the list gives them.',
        UI.table([
          { k: 'label', t: 'Platform', r: named }, { k: 'nServers', t: 'Servers', num: true, r: r => fmt(r.nServers) }, { k: 'each', t: 'Players per server', num: true, r: r => UI.fmt(r.each, 1) },
          { t: '', cls: 'ax-barcell', r: r => UI.bar(r.each / crowd[0].each) },
          { k: 'nSlots', t: 'Slots', num: true, r: r => (r.nSlots ? fmt(r.nSlots) : '<span class="ax-dash">–</span>'), tip: 'MTA:SA’s list doesn’t give slots.' }, { k: 'full', t: 'Slots taken now', num: true, r: r => (r.full != null ? UI.pct(r.full) : '<span class="ax-dash">–</span>') },
        ], rows, { sortKey: 'each', label: 'Players per server' }))}</div>
      <div id="og-day">${UI.section('Through the day', `When is each platform busy? Average players in each four hours (${esc(T.label())}), as a share of the platform’s own busiest. From the ${day.days} days recorded three times or more; the last row counts the snapshots.`,
        day.days >= 3 ? UI.heat('Platform', [...day.rows.map(r => r.label), 'Snapshots'], Array.from({ length: 6 }, (_, b) => day.short(b)), (i, j) => (i < day.rows.length ? (day.rows[i].avg[j] == null ? null : day.rows[i].avg[j] / day.rows[i].top) : day.counts[j]),
          { label: 'Players through the day', total: 'Busiest average', byRow: true, last: (i) => (i < day.rows.length ? fmt(Math.round(day.rows[i].top)) : ''), format: (v, i) => (i < day.rows.length ? `${Math.round(v * 100)}%` : fmt(v)), plain: (i) => i >= day.rows.length })
          : UI.emptyLine('Not enough days recorded through the day yet. It takes three.'))}</div>
      <div id="og-record">${UI.section('What this rests on', 'How good is the data? Snapshots recorded per month. Compare months only where both are well covered; before June 2026 there is one every few weeks at best.', coverage(list))}</div>`;
    UI.fill(el);
    drawOtherGames(list, rows, by, ratio, ratioS);
  }

  // Snapshots per month, the last twelve months, and the first one.
  function coverage(list) {
    const T = CK.time, p = T.parts(Date.now()), months = Array.from({ length: 12 }, (_, i) => p.y * 12 + p.m - 12 + i);
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
    const of = list.map((q) => { const m = new Map(); for (const x of q.players) { const d = new Date(x.t), k = d.getUTCFullYear() * 12 + d.getUTCMonth(); m.set(k, (m.get(k) || 0) + 1); } return m; });
    return UI.heat('Platform', list.map(q => q.label), months.map((k, i) => (i === 0 || k % 12 === 0 ? `${MON[k % 12]} ${Math.floor(k / 12)}` : MON[k % 12])), (i, j) => of[i].get(months[j]) || 0,
      { label: 'Snapshots per month', total: 'First recorded', last: (i) => esc(T.date(list[i].players[0].t)) });
  }

  function drawOtherGames(list, rows, by, ratio, ratioS) {
    const now = (k) => { const r = rows.find(q => q.key === k); return r ? (by === 'servers' ? r.nServers : r.now) || 0 : 0; };
    const sa = list.filter(q => q.game === 'GTA: San Andreas'), others = list.filter(q => q.game !== 'GTA: San Andreas' && now(q.key) > 0);
    const cats = [...(sa.length ? ['San Andreas'] : []), ...others.map(q => `${q.label}, ${q.game}`)];
    const at = (cat, val) => cats.map(c => (c === cat ? val : 0));
    stackedBar('og-bench', cats, [...sa.map(q => ({ key: q.key, label: q.label, color: q.color, data: at('San Andreas', now(q.key)) })),
      ...others.map(q => ({ key: q.key, label: q.label, color: q.color, data: at(`${q.label}, ${q.game}`, now(q.key)) }))], { valueTitle: by === 'servers' ? 'Servers' : 'Players online' });
    lineChart('og-players', list.map(q => ({ key: q.key, label: q.label, color: q.color, points: q[by === 'servers' ? 'servers' : 'players'] })), { yLabel: by === 'servers' ? 'Servers' : 'Players online', range: '1M', stack: true });

    // By game: the platforms of one game added up, at the moments all of them have.
    const games = [...new Set(list.map(q => q.game))].map((g) => {
      const of = list.filter(q => q.game === g), maps = of.map(q => new Map(q.players.map(p => [p.t, p.y])));
      return { g, color: g === 'GTA: San Andreas' ? KP.ember : of[0].color, points: [...maps[0].keys()].filter(t => maps.every(m => m.has(t))).map(t => ({ t, y: maps.reduce((a, m) => a + m.get(t), 0) })) };
    }).filter(x => x.points.length > 1);
    lineChart('og-share', games.map(x => ({ key: x.g, label: x.g.replace('GTA: ', ''), color: x.color, points: x.points })), { yLabel: 'Players online', range: '6M', stack: true, view: 'share' });

    // Growth: each Monday's week, the night's snapshots (three or more), over the first such week.
    const weekly = (q) => {
      const m = new Map();
      for (const p of q.players) { if (new Date(p.t).getUTCHours() >= 6) continue; const k = Math.floor((p.t / DAY_MS + 3) / 7), g = m.get(k) || { s: 0, n: 0 }; g.s += p.y; g.n++; m.set(k, g); }
      const pts = [...m].filter(([, g]) => g.n >= 3).map(([k, g]) => ({ t: (k * 7 - 3) * DAY_MS, y: g.s / g.n }));
      return pts.map(p => ({ t: p.t, y: p.y / pts[0].y * 100 }));
    };
    lineChart('og-index', list.filter(q => q.key !== 'vcmp').map(q => ({ key: q.key, label: q.label, color: q.color, points: weekly(q) })).filter(x => x.points.length > 2),
      { yLabel: 'The first week is 100', range: 'All', defaults: { curve: 'straight', hoverTime: false, yFrom: 'fit' }, reference: 100, unit: 'weeks', presets: ['3M', '6M', 'All'] });
    if (ratio.length > 2) lineChart('og-move-c', [{ key: 'players', label: 'Players', color: KP.violet, points: ratio }, { key: 'servers', label: 'Servers', color: KP.neutral, points: ratioS }],
      { yLabel: 'open.mp’s share', range: 'All', valueFormat: v => `${Math.round(v * 10) / 10}%`, defaults: { yFrom: 'zero' } });
  }

  // ══ TAB: Genres and languages (was Server Analysis) ════════════════════════
  // What kind of servers there are and who they are for. A server's genre is
  // read from its gamemode text, or its name when that says nothing
  // (site/classify.js); its language from its language text.
  function renderAnalysis(el) {
    const list = rows(), P = list.reduce((a, r) => a + r.pc, 0);
    const by = measure('genres');
    const genres = groups(list, r => r.genre, by);
    const what = Object.fromEntries(CL.GENRES.map(g => [g.name, g.what]));
    const other = list.filter(r => r.genre === CL.OTHER);
    const otherPlayers = other.reduce((a, r) => a + r.pc, 0);
    const otherModes = groups(other, r => r.gm, 'players').map(g => ({ ...g, example: (other.find(r => r.gm === g.name) || {}).name, ofOther: otherPlayers ? g.players / otherPlayers : null }));
    const byName = list.filter(r => r.genreBy === 'name').length, byMode = list.filter(r => r.genreBy === 'gamemode').length;
    const langs = groups(list, r => r.lang, 'players');
    const leftovers = groups(list.filter(r => r.lang === 'Unrecognised'), r => r.langRaw, 'servers');
    // The matrix: the largest languages down, the largest genres across, players in each.
    const NOT_A_LANGUAGE = ['Multilingual', 'Not stated', 'Unrecognised'];
    const topLangs = groups(list, r => r.lang, 'players').filter(g => !NOT_A_LANGUAGE.includes(g.name)).slice(0, 8).map(g => g.name).concat('Multilingual');
    const topGenres = groups(list, r => r.genre, 'players').slice(0, 6).map(g => g.name);
    const cell = (i, j) => list.reduce((a, r) => a + (r.lang === topLangs[i] && r.genre === topGenres[j] ? r.pc : 0), 0);
    const shown = genres.slice(0, 14);
    el.innerHTML = `
      ${UI.section('Genres', `What do people play? Each server’s genre, read from its gamemode text (${fmt(byMode)} servers) or, when that is only a version or a date, from its name (${fmt(byName)}).`,
        `${UI.chart('an-genres', Math.max(180, 26 * shown.length + 56), 'Genres')}
        ${UI.table([{ k: 'name', t: 'Genre', r: g => `<span title="${esc(what[g.name] || '')}">${esc(g.name)}</span>` },
          { t: 'What it is', cls: 'ax-wrap', r: g => `<span class="ax-quiet">${esc(what[g.name] || '')}</span>` }, ...GROUP_COLS, EACH_COL], genres, { sortKey: by, label: 'Genres' })}`,
        measureSwitch('genres'))}
      ${UI.section('What is in “Other”', `Which servers could no rule place? ${fmt(other.length)} servers (${pctS(other.length, list.length)}) with ${fmt(otherPlayers)} players (${pctS(otherPlayers, P)}): their gamemode text and name name no genre. Their gamemode texts, by players.`,
        UI.table([
          { k: 'name', t: 'Gamemode text', cls: 'ax-clip', r: g => `<span class="ax-code" title="${esc(g.name)}">${esc(g.name)}</span>` },
          { k: 'example', t: 'A server with it', cls: 'ax-clip', r: g => `<span title="${esc(g.example)}">${esc(g.example || '—')}</span>` },
          { k: 'servers', t: 'Servers', num: true, r: g => fmt(g.servers) }, { k: 'players', t: 'Players', num: true, r: g => fmt(g.players) },
          { k: 'ofOther', t: 'Of “Other”', num: true, r: g => UI.pct(g.ofOther) }, { k: 'playerShare', t: 'Of all players', num: true, r: g => pctS(g.players, P) },
        ], otherModes, { sortKey: 'players', limit: 12, label: 'Gamemode texts in Other', empty: 'Every server was placed in a genre.' }))}
      ${UI.section('Languages', 'Which language communities are largest? The language each server states, tidied into languages; a server that states several is Multilingual.',
        UI.table([{ k: 'name', t: 'Language' }, ...GROUP_COLS, { t: '', cls: 'ax-barcell', r: g => UI.bar(g.playerShare) }, EACH_COL], langs, { sortKey: 'players', limit: 14, label: 'Languages' }))}
      ${UI.section('Genres within each language', 'Do communities play different things? Players by language (down) and genre (across): the largest of each. A darker cell holds more players.',
        UI.heat('Language', topLangs, topGenres, cell, { label: 'Players by language and genre', total: 'These genres' }))}
      ${UI.section('Language text not recognised', 'What do servers write that is not a language? The texts no rule could read, as written.',
        UI.table([{ k: 'name', t: 'As written', r: g => `<span class="ax-code">${esc(g.name)}</span>` },
          { k: 'servers', t: 'Servers', num: true, r: g => fmt(g.servers) }, { k: 'players', t: 'Players', num: true, r: g => fmt(g.players) }], leftovers,
          { sortKey: 'servers', limit: 10, label: 'Language text not recognised', empty: 'Every stated language was recognised.' }))}`;
    UI.fill(el);
    barChart('an-genres', shown.map(g => g.name), shown.map(g => g[by]), BLUE, true, { valueTitle: by === 'servers' ? 'Servers' : 'Players online' });
  }

  // ══ TAB: Embed ═══════════════════════════════════════════════════════════════
  // Lets anyone embed the live dashboard (the pane's heading
  // and every tab) on their own site via an <iframe>. The iframe
  // loads THIS page with ?embed=dashboard, which strips the site chrome and shows
  // only #dashboard (see the EMBED block at the top + the .embed-mode CSS).
  // The snippet users COPY always points at the canonical public site, so embeds
  // load the real, deployed dashboard.
  function embedURL() {
    return 'https://mac-andreas.github.io/?embed=dashboard#dashboard';
  }
  // The local PREVIEW loads THIS exact page (so you see the current build, even on
  // file:// or a fork) — just with the embed flag added.
  function previewURL() {
    const u = new URL(location.href);
    u.searchParams.set('embed', 'dashboard');
    u.hash = 'dashboard';
    return u.toString();
  }
  function iframeSnippet(height) {
    const src = esc(embedURL());
    return `<iframe src="${src}" title="Mac-Andreas live SA-MP / open.mp dashboard" `
      + `width="100%" height="${height}" loading="lazy" `
      + `style="border:1px solid #2F3623;border-radius:8px;max-width:1100px;width:100%" `
      + `referrerpolicy="no-referrer-when-downgrade"></iframe>`;
  }

  function renderEmbed(el) {
    if (_rendered.has('embed')) return;
    const heights = { Compact: 720, Standard: 1000, Tall: 1400 };
    el.innerHTML = `
      <p class="dash-note">
        Put this <strong>live</strong> dashboard on your own site or forum. It shows every
        tab of this pane, with live open.mp and SA-MP data fetched by the visitor’s browser. Pick a
        height, copy the snippet and paste it into any HTML page.
      </p>
      <div class="chart-panel">
        <div class="chart-toolbar"><h3>Embed <span class="dim">snippet</span> ${tip('Standard HTML <iframe>. It loads this dashboard in “embed” mode (no site header/footer). Width is responsive; choose a height that fits your layout.')}</h3>
        <div class="embed-options" id="embed-size-btns">
          ${Object.entries(heights).map(([k, v], i) => `<button class="btn-range${i === 1 ? ' active' : ''}" data-h="${v}">${k} <span class="dim">${v}px</span></button>`).join('')}
        </div>
        </div>
        <textarea class="embed-snippet" id="embed-code" readonly spellcheck="false"></textarea>
        <div class="embed-copy-row">
          <button class="dash-select dl-btn" id="embed-copy">Copy snippet</button>
          <span class="embed-copied" id="embed-copied">Copied ✓</span>
          <a class="dash-select dl-btn" id="embed-open" target="_blank" rel="noopener">Open embed view ↗</a>
        </div>
      </div>
      <div class="chart-panel" style="margin-top:16px">
        <div class="chart-toolbar"><h3>Live <span class="dim">preview</span></h3></div>
        <iframe class="embed-preview-frame" id="embed-preview" title="Embed preview"></iframe>
      </div>`;

    const codeEl = el.querySelector('#embed-code');
    const preview = el.querySelector('#embed-preview');
    const openLink = el.querySelector('#embed-open');
    let height = heights.Standard;
    const refresh = () => {
      codeEl.value = iframeSnippet(height);
      // (the CURRENT build; loading it must not move this page: a frame that
      // opens on a #place scrolls its page to itself)
      const y = scrollY, stay = () => { if (Math.abs(scrollY - y) > 1) scrollTo({ top: y, behavior: 'instant' }); };
      preview.addEventListener('load', () => { stay(); setTimeout(stay, 150); setTimeout(stay, 700); }, { once: true });
      preview.src = previewURL();
      openLink.href = previewURL();
    };
    refresh();

    el.querySelector('#embed-size-btns').addEventListener('click', (e) => {
      const b = e.target.closest('[data-h]'); if (!b) return;
      height = +b.dataset.h;
      el.querySelectorAll('#embed-size-btns .btn-range').forEach(x => x.classList.toggle('active', x === b));
      // Only the snippet height changes; the preview src is unaffected.
      codeEl.value = iframeSnippet(height);
    });
    el.querySelector('#embed-copy').addEventListener('click', async () => {
      codeEl.select();
      try { await navigator.clipboard.writeText(codeEl.value); }
      catch { document.execCommand('copy'); }
      const c = el.querySelector('#embed-copied');
      c.classList.add('show'); setTimeout(() => c.classList.remove('show'), 1600);
    });
    _rendered.add('embed');
  }

  // ══ TAB: Sources ════════════════════════════════════════════════════════════
  // Transparent provenance for every number on the dashboard. We only reference
  // the PUBLIC data sources (live APIs + the Internet Archive) — not any internal
  // collection method/cadence.
  const SOURCES = [
    {
      name: 'open.mp server list',
      where: 'api.open.mp',
      years: 'Live + 2023→present',
      provides: 'Current open.mp + SA-MP servers, players, versions, geo IPs.',
      process: 'Public JSON API, read live in your browser each visit. Historical points come from snapshots of this same endpoint preserved by the Internet Archive.',
    },
    {
      name: 'Internet Archive (Wayback Machine)',
      where: 'web.archive.org',
      years: '2023→2026',
      provides: 'Archived open.mp server-list snapshots → real historical player/server totals.',
      process: 'Public CDX API lists archived captures of api.open.mp/servers; each capture is parsed exactly like the live list to recover that day’s totals.',
    },
    {
      name: 'SACNR Monitor (archived)',
      where: 'monitor.sacnr.com via web.archive.org',
      years: '2010→2022',
      provides: 'Yearly SA-MP totals (servers + players) for the pre-open.mp era.',
      process: 'For each year, archived captures of the monitor’s public homepage are read and the published “Tracking N servers, M players online” figure is taken (best capture per year).',
    },
    {
      name: 'RAGE:MP master',
      where: 'cdn.rage.mp',
      years: 'Live + 2018→present',
      provides: 'GTA V (RAGE:MP) server + player counts for cross-platform benchmarking.',
      process: 'Public master list (JSON), refreshed hourly. Historical points from Internet-Archive captures of the same master.',
    },
    {
      name: 'MTA:SA community',
      where: 'community.multitheftauto.com',
      years: 'Live + 2021→present',
      provides: 'MTA:SA (GTA San Andreas) live players + server count.',
      process: 'Public community servers page publishes a verified “N players online on M servers” total, read hourly; history from Internet-Archive captures. Falls back to the binary ASE master for a reliable server count.',
    },
    {
      name: 'game-state.com',
      where: 'game-state.com',
      years: 'Live + 2014→present',
      provides: 'VC:MP (GTA Vice City) live players + server count.',
      process: 'Public server browser; per-server player cells are summed across pages hourly. History from Internet-Archive captures.',
    },
    {
      name: 'geojs.io',
      where: 'get.geojs.io',
      years: 'Live',
      provides: 'IP→location for the Geography map.',
      process: 'Public, key-less geolocation API, queried live in your browser for the map only.',
    },
  ];

  function renderSources(el) {
    if (_rendered.has('sources')) return;
    el.innerHTML = `
      <div class="live-banner">
        <div class="live-banner-status">
          <span class="live-dot" aria-hidden="true"></span>
          <span class="live-word">DASHBOARD · LIVE</span>
          <span class="live-sub" id="src-last-update">Last update: … <span class="dim">(updates hourly)</span></span>
        </div>
        <div class="dl-dropdown" id="dl-dropdown">
          <button type="button" class="dash-select dl-toggle" id="dl-toggle" aria-haspopup="true" aria-expanded="false">
            Download <span class="dl-caret" aria-hidden="true">▾</span>
          </button>
          <div class="dl-menu" id="dl-menu" role="menu" hidden>
            <button class="dl-item" role="menuitem" data-dl="live">Live servers <span class="dim">· CSV</span></button>
            <button class="dl-item" role="menuitem" data-dl="history">SA history <span class="dim">· CSV</span></button>
            <button class="dl-item" role="menuitem" data-dl="othergames">Cross-game history <span class="dim">· CSV</span></button>
            <button class="dl-item" role="menuitem" data-dl="json">Everything <span class="dim">· JSON</span></button>
          </div>
        </div>
      </div>
      <p class="dash-note">
        Where every figure on this dashboard comes from. Live numbers are read directly from
        public APIs in your browser each visit; we also ping the same APIs hourly (the fetcher)
        so the trend history grows over time. Historical numbers are reconstructed from snapshots
        preserved by the <strong>Internet Archive</strong>. Each row notes the years covered and
        how the data is turned into the charts you see.
      </p>
      <div class="chart-panel" style="padding:0;overflow:auto">
        <table class="dash-table src-table">
          <thead><tr>
            <th>Source</th><th>Where</th><th>Years</th><th>Provides</th>
          </tr></thead>
          <tbody>
            ${SOURCES.map(s => `<tr>
              <td><strong>${esc(s.name)}</strong></td>
              <td class="dim"><code>${esc(s.where)}</code></td>
              <td class="dim" style="white-space:nowrap">${esc(s.years)}</td>
              <td>${esc(s.provides)}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="chart-panel" style="margin-top:16px">
        <h3>How the data is processed</h3>
        <ul class="src-process">
          ${SOURCES.map(s => `<li><strong>${esc(s.name)}:</strong> ${esc(s.process)}</li>`).join('')}
        </ul>
        <p class="dash-note" style="margin-top:10px">
          Long-term trends blend archived SA-MP totals (2010→2022) with archived open.mp
          snapshots (2023→). The open.mp / SA-MP split only exists from 2023 — earlier years are
          all SA-MP. Different games are shown side by side for scale only; they are distinct titles.
        </p>
      </div>
      <div class="chart-panel" style="margin-top:16px">
        <h3>Legal <span class="dim">&amp; data usage</span></h3>
        <ul class="src-process">
          <li><strong>Public data only.</strong> Every figure comes from publicly available
            master lists / server browsers that these games and tools publish for exactly this
            purpose — listing live servers — or from the <strong>Internet Archive</strong>'s
            public captures of those same pages. No private, paywalled or authenticated source
            is used.</li>
          <li><strong>Aggregate counts, not personal data.</strong> Only aggregate totals are
            stored (player counts, server counts, gamemode/language tags, and a public
            IP-derived country for the map). No personal data about individual players is
            collected.</li>
          <li><strong>Light, infrequent, attributed access.</strong> Sources are read at most
            once an hour with a descriptive user-agent — well within normal, courteous use — and
            historical points come from the Internet Archive rather than by re-crawling the
            original sites.</li>
          <li><strong>Trademarks.</strong> SA-MP, open.mp, MTA, RAGE:MP, VC:MP and Grand Theft
            Auto belong to their respective owners. This dashboard is an independent,
            non-commercial community project, not affiliated with or endorsed by them.</li>
          <li><strong>Takedown.</strong> If you operate one of these sources and would like your
            data excluded, reach out via the project's GitHub and we'll remove it.</li>
        </ul>
      </div>`;

    // Last-update line: newest of the live snapshot + the history files.
    populateLastUpdate();

    // Download dropdown — toggle open/close; pick an item → export → close.
    const dd = el.querySelector('#dl-dropdown');
    const toggle = el.querySelector('#dl-toggle');
    const menu = el.querySelector('#dl-menu');
    const setOpen = (open) => { menu.hidden = !open; toggle.setAttribute('aria-expanded', String(open)); dd.classList.toggle('open', open); };
    toggle.addEventListener('click', (e) => { e.stopPropagation(); setOpen(menu.hidden); });
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('[data-dl]'); if (!b) return;
      handleDownload(b.dataset.dl); setOpen(false);
    });
    // Close on outside click / Escape.
    document.addEventListener('click', (e) => { if (!dd.contains(e.target)) setOpen(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });
    _rendered.add('sources');
  }

  // "2 minutes ago" / "1 hour ago" style relative time.
  function relativeTime(ms) {
    const diff = Math.max(0, Date.now() - ms);
    const mins = Math.round(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
    const days = Math.round(hrs / 24);
    return `${days} day${days === 1 ? '' : 's'} ago`;
  }

  function populateLastUpdate() {
    const elx = document.getElementById('src-last-update');
    if (!elx) return;
    const stamps = [];
    try { const c = JSON.parse(sessionStorage.getItem('ma_servers') || 'null'); if (c?.at) stamps.push(c.at); } catch {}
    Promise.all([
      fetch(HISTORY_URL, { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).catch(() => null),
      fetch('data/othergames-history.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).catch(() => null),
    ]).then(([h, o]) => {
      [h?.updated_at, o?.updated_at].forEach(s => { const t = Date.parse(s); if (Number.isFinite(t)) stamps.push(t); });
      const newest = stamps.length ? Math.max(...stamps) : Date.now();
      const abs = window.ChartKit.time.stamp(new Date(newest).getTime());
      elx.innerHTML = `Last update: ${relativeTime(newest)} <span class="dim">(updates hourly)</span>`;
      elx.title = abs;
    });
  }

  // ── CSV / JSON export (client-side; no server) ──────────────────────────────
  const csvCell = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const toCSV = (rows, cols) =>
    [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\n');
  function downloadBlob(name, text, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const stamp = () => new Date().toISOString().slice(0, 10);

  async function handleDownload(kind) {
    if (kind === 'live') {
      if (!_servers) return;
      const cols = ['name', 'players', 'max', 'fill_pct', 'gamemode', 'language', 'version', 'platform', 'country_ip', 'ip'];
      const rows = _servers.map(s => ({
        name: s.hn, players: s.pc || 0, max: s.pm || 0,
        fill_pct: pctOf(s.pc || 0, s.pm || 0),
        gamemode: s.gm, language: s.la, version: s.vn,
        platform: s.omp ? 'open.mp' : 'SA-MP', country_ip: '', ip: s.ip,
      }));
      return downloadBlob(`mac-andreas-live-servers-${stamp()}.csv`, toCSV(rows, cols), 'text/csv');
    }
    if (kind === 'history') {
      const h = await fetch(HISTORY_URL, { cache: 'no-cache' }).then(r => r.json()).catch(() => null);
      const pts = h?.points || [];
      const cols = ['date', 'total_players', 'total_servers', 'omp_players', 'omp_servers', 'samp_players', 'samp_servers', 'source', 'estimated'];
      const rows = pts.map(p => ({
        date: p.t, total_players: p.p, total_servers: p.s,
        omp_players: p.op, omp_servers: p.os, samp_players: p.sp, samp_servers: p.ss,
        source: p.source || 'recorder', estimated: p.est ? 'yes' : 'no',
      }));
      return downloadBlob(`mac-andreas-sa-history-${stamp()}.csv`, toCSV(rows, cols), 'text/csv');
    }
    if (kind === 'othergames') {
      const o = await fetch('data/othergames-history.json', { cache: 'no-cache' }).then(r => r.json()).catch(() => null);
      const pts = o?.points || [];
      const keys = [...new Set(pts.flatMap(p => Object.keys(p.sources || {})))];
      // Long format: one row per (date, platform) — friendliest for BI tools.
      const cols = ['date', 'platform', 'game', 'players', 'servers', 'maxslots'];
      const rows = [];
      pts.forEach(p => keys.forEach(k => {
        const v = p.sources?.[k]; if (!v) return;
        rows.push({ date: p.t, platform: OG_PLATFORMS[k]?.label || k, game: OG_PLATFORMS[k]?.game || '', players: v.players, servers: v.servers, maxslots: v.maxslots });
      }));
      return downloadBlob(`mac-andreas-crossgame-history-${stamp()}.csv`, toCSV(rows, cols), 'text/csv');
    }
    if (kind === 'json') {
      const [h, o] = await Promise.all([
        fetch(HISTORY_URL, { cache: 'no-cache' }).then(r => r.json()).catch(() => null),
        fetch('data/othergames-history.json', { cache: 'no-cache' }).then(r => r.json()).catch(() => null),
      ]);
      const bundle = { exported_at: new Date().toISOString(), live_servers: _servers || [], sa_history: h, crossgame_history: o };
      return downloadBlob(`mac-andreas-data-${stamp()}.json`, JSON.stringify(bundle, null, 2), 'application/json');
    }
  }

  // ── helpers ─────────────────────────────────────────────────────────────────
  function topCounts(arr, keyFn, n) {
    const m = {}; arr.forEach(x => { const k = keyFn(x); m[k] = (m[k] || 0) + 1; });
    return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n);
  }
  function topSum(arr, keyFn, valFn, n) {
    const m = {}; arr.forEach(x => { const k = keyFn(x); m[k] = (m[k] || 0) + valFn(x); });
    return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n);
  }
  const kpi = (color, label, id) => `<div class="kpi-card ${color}"><div class="kpi-label">${label}</div><div class="kpi-value" id="${id}">—</div></div>`;
  const kpiVal = (color, label, valHtml) => `<div class="kpi-card ${color}"><div class="kpi-label">${label}</div><div class="kpi-value">${valHtml}</div></div>`;
  const canvas = (id, h) => `<div class="canvas-wrap" style="height:${h}px"><canvas id="${id}"></canvas></div>`;
  function setText(id, v) { const el = document.getElementById(id); if (el) el.textContent = v; }
  function esc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  // (?) explainer chip — web-rendered tooltip (NOT the OS title= tooltip).
  // The text is stashed in data-tip and surfaced by a single shared bubble that
  // follows the chip on hover/focus/tap. Icon is an inline SVG, not a glyph.
  function tip(text) {
    return `<button type="button" class="chart-tip" data-tip="${esc(text)}" aria-label="What is this?">`
      + `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="1.4"/>`
      + `<path d="M6 6.2a2 2 0 1 1 2.6 1.9c-.5.2-.7.5-.7 1v.3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>`
      + `<circle cx="7.9" cy="11.4" r="0.95" fill="currentColor"/></svg></button>`;
  }

  // One shared tooltip bubble for all (?) chips — positioned next to the hovered
  // chip. Pure DOM/CSS, so it renders identically on every OS/browser.
  (function initTips() {
    const bubble = document.createElement('div');
    bubble.className = 'chart-tip-bubble';
    bubble.setAttribute('role', 'tooltip');
    bubble.hidden = true;
    document.body.appendChild(bubble);

    let active = null;
    const show = (chip) => {
      const text = chip.getAttribute('data-tip');
      if (!text) return;
      active = chip;
      bubble.textContent = text;
      bubble.hidden = false;
      const r = chip.getBoundingClientRect();
      const bw = Math.min(280, window.innerWidth - 24);
      bubble.style.maxWidth = bw + 'px';
      // Measure then clamp within viewport.
      let left = r.left + r.width / 2 - bw / 2 + window.scrollX;
      left = Math.max(12 + window.scrollX, Math.min(left, window.scrollX + window.innerWidth - bw - 12));
      bubble.style.left = left + 'px';
      bubble.style.top = (r.bottom + window.scrollY + 8) + 'px';
    };
    const hide = (chip) => { if (active === chip || !chip) { bubble.hidden = true; active = null; } };

    // Event delegation — chips are created dynamically inside the dashboard.
    document.addEventListener('mouseover', (e) => { const c = e.target.closest('.chart-tip'); if (c) show(c); });
    document.addEventListener('mouseout',  (e) => { const c = e.target.closest('.chart-tip'); if (c) hide(c); });
    document.addEventListener('focusin',   (e) => { const c = e.target.closest('.chart-tip'); if (c) show(c); });
    document.addEventListener('focusout',  (e) => { const c = e.target.closest('.chart-tip'); if (c) hide(c); });
    // Tap toggles on touch devices.
    document.addEventListener('click', (e) => {
      const c = e.target.closest('.chart-tip');
      if (c) { e.preventDefault(); (active === c) ? hide(c) : show(c); }
      else if (active) hide(active);
    });
    window.addEventListener('scroll', () => { if (active) hide(active); }, true);
  })();
})();
