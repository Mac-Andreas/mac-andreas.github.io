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
  document.addEventListener('ma:theme', () => { if (_servers && ['breakdown'].includes(_activeTab)) renderTab(_activeTab); });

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
          { k: 'platform', t: 'Platform' }, { k: 'version', t: 'Version', r: r => `<span class="ax-code">${esc(r.version)}</span>` },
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
      ], lineOpts('Players online'));
    }

    if (pts.length < 2) {
      const k = document.getElementById('trend-kpis'); if (k) k.innerHTML = '';
      if (note) note.textContent = 'Not enough history in this range yet — it fills in as hourly snapshots accumulate.';
      return;
    }

    // Card baseline = the point closest to EXACTLY one period ago, so each range
    // reads as "vs yesterday / last week / last month / last quarter / 6 months
    // ago / last year". (The chart still plots every point in the window above;
    // this only picks the comparison anchor for the % cards.) We search the full
    // history — not just the window — so a sparse window still finds a sensible
    // "one period ago" point. Falls back to the oldest in-window point.
    const b = pts[pts.length - 1];
    const targetTs = Date.now() - range.days * 86_400_000;
    const a = _trendRange === 'all'
      ? pts[0]
      : _history.reduce((best, p) => {
          const d = Math.abs(new Date(p.t).getTime() - targetTs);
          return (best == null || d < best._d) ? Object.assign({}, p, { _d: d }) : best;
        }, null) || pts[0];
    // In the "All" range the cards are really "current totals" — a % change vs the
    // 2010 archive point is misleading, so suppress the ▲/▼ delta line there.
    const noDelta = _trendRange === 'all';
    // Human period label for the delta line: "yesterday" / "last week (1–7 Jun
    // 2026)" / "last month (May 2026)" / "last year (2025)" etc., derived from the
    // chosen range and the actual baseline point's date.
    const periodLbl = periodLabel(_trendRange, a.t);
    const kpiEl = document.getElementById('trend-kpis');
    if (kpiEl) kpiEl.innerHTML = [
      pctCard('good',   'Total players',   a.p,  b.p,  periodLbl, noDelta),
      pctCard('purple', 'open.mp players', a.op, b.op, periodLbl, noDelta),
      pctCard('ember',  'SA-MP players',   a.sp, b.sp, periodLbl, noDelta),
      pctCard('sand',   'Total servers',   a.s,  b.s,  periodLbl, noDelta),
      pctCard('purple', 'open.mp servers', a.os, b.os, periodLbl, noDelta),
      pctCard('ember',  'SA-MP servers',   a.ss, b.ss, periodLbl, noDelta),
    ].join('');

    drawTrendTables();
    const anyEst = pts.some(p => p.est);
    const hasSacnr = pts.some(p => p.source === 'sacnr');
    // "All" shows current totals (no vs-2010 delta); other ranges show % change.
    const lead = _trendRange === 'all' ? 'Current totals over the' : '% change over the';
    if (note) note.textContent = _trendRange === 'all'
      ? `Cards show current totals. Full archive timeline: SACNR Monitor SA-MP totals (yearly, 2010→2022) + archived open.mp snapshots (2023→), refreshed hourly. The open.mp/SA-MP split only exists from 2023 — earlier years are all SA-MP.`
      : anyEst
        ? `${lead} last ${range.noun}. Solid line = real data (archived snapshots, refreshed hourly); dashed = estimated pre-archive backbone.`
        : hasSacnr
          ? `${lead} last ${range.noun}. Real data: SACNR Monitor SA-MP totals (yearly, 2010→2022) + archived open.mp snapshots (2023→), refreshed hourly. The open.mp/SA-MP split only exists from 2023 — earlier years are all SA-MP.`
          : `${lead} last ${range.noun}, from real open.mp snapshots (Internet Archive), refreshed hourly.`;
  }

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
    // (a change only between two months that each stand on a week of snapshots or more)
    months.forEach((g, i) => { const prev = months[i - 1]; g.change = prev && prev.key === g.key - 1 && prev.avg && prev.n >= 7 && g.n >= 7 ? (g.avg - prev.avg) / prev.avg : null; });
    const recent = pts.filter(p => now - p.t < 180 * DAY);
    const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], FULL = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
    const week = bucket(recent, p => WD.indexOf(T.parts(p.t).wd), p => FULL[T.parts(p.t).wd]).sort((a, b) => a.key - b.key);
    const band = (h) => Math.floor(h / 4);
    const day = bucket(recent, p => band(T.parts(p.t).h), p => { const b = band(T.parts(p.t).h) * 4; return `${T.clock(b)} to ${T.clock(b + 4)}`; }).sort((a, b) => a.key - b.key);
    const top = Math.max(...week.map(g => g.avg), ...day.map(g => g.avg), 1);
    const cols = (first) => [
      first,
      { k: 'avg', t: 'Average players', num: true, r: g => fmt(Math.round(g.avg)) },
      { t: '', cls: 'ax-barcell', r: g => UI.bar(g.avg / top) },
      { k: 'peak', t: 'Peak', num: true, r: g => fmt(g.peak) }, { k: 'low', t: 'Low', num: true, cls: 'ax-opt', r: g => fmt(g.low) },
      { k: 'n', t: 'Snapshots', num: true, cls: 'ax-opt', r: g => fmt(g.n), tip: 'How many recorded snapshots the row stands on.' },
    ];
    box.innerHTML = `
      ${UI.section('Month by month', 'How each month compares with the one before: the average, highest and lowest player count of its snapshots, the last 13 months.',
        UI.table([
          { k: 'key', t: 'Month', r: g => esc(g.name) },
          { k: 'avg', t: 'Average players', num: true, r: g => fmt(Math.round(g.avg)) },
          { k: 'change', t: 'Change', num: true, r: g => (g.change == null ? '<span class="ax-dash">—</span>' : `<span class="${g.change >= 0 ? 'ax-up' : 'ax-down'}">${g.change >= 0 ? '▲' : '▼'} ${UI.pct(Math.abs(g.change))}</span>`) },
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

  // `periodLbl` (optional) = human period label for the baseline, e.g.
  // "yesterday" / "last week (1–7 Jun 2026)" / "last year (2025)". Shown after
  // the baseline value: "from 21,010 · last year (2025)".
  // `noDelta` (optional) hides the ▲/▼ change line entirely (used by the "All"
  // range, where the card is a current total, not a trend vs the 2010 archive).
  function pctCard(color, label, from, to, periodLbl, noDelta) {
    if (noDelta) {
      return `<div class="kpi-card ${color}"><div class="kpi-label">${label}</div><div class="kpi-value">${fmt(to)}</div></div>`;
    }
    // Two lines under the figure: the change and what it is from, then since when.
    const when = periodLbl ? `<span class="kpi-when">${periodLbl}</span>` : '';
    let deltaHtml;
    if (!from) {
      deltaHtml = to > 0
        ? `<span class="kpi-delta up">▲ new <span class="dim">from 0</span></span>${when}`
        : `<span class="kpi-delta dim">no change</span>${when}`;
    } else {
      const delta = ((to - from) / from) * 100, up = delta >= 0;
      deltaHtml = Math.abs(delta) < 0.05 ? `<span class="kpi-delta dim">no change <span class="dim">from ${fmt(from)}</span></span>${when}` : `<span class="kpi-delta ${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${Math.abs(delta).toFixed(1)}% <span class="dim">from ${fmt(from)}</span></span>${when}`;
    }
    return `<div class="kpi-card ${color}"><div class="kpi-label">${label}</div><div class="kpi-value">${fmt(to)}</div>${deltaHtml}</div>`;
  }

  // Human label for the comparison baseline, given the range key + baseline date.
  //   day  → "yesterday"
  //   week → "last week (1–7 Jun 2026)"   (the 7-day window ending at baseline)
  //   mo   → "last month (May 2026)"
  //   qtr  → "last quarter (Mar 2026)"
  //   half → "6 months ago (Dec 2025)"
  //   yr   → "last year (2025)"
  function periodLabel(rangeKey, baselineISO) {
    const d = new Date(baselineISO);
    // (the year only when it isn't this one)
    const dMon = (x) => x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(x.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
    const mon  = (x) => x.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
    switch (rangeKey) {
      case 'day':  return 'since yesterday';
      case 'week': {
        const end = d, start = new Date(d.getTime() - 6 * 86_400_000);
        const sameMonth = start.getMonth() === end.getMonth();
        return `since last week (${sameMonth ? start.getDate() : start.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}–${dMon(end)})`;
      }
      case 'mo':   return `since last month (${mon(d)})`;
      case 'qtr':  return `since last quarter (${mon(d)})`;
      case 'half': return `since six months ago (${mon(d)})`;
      case 'yr':   return `since last year (${d.getFullYear()})`;
      default:     return `since ${mon(d)}`;
    }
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
        <p class="dash-note">
          Every server plotted by IP geolocation (geojs.io · HTTPS · no key) on a
          borderless dark basemap — circle size = servers in that area, colour = player load.
        </p>
        <div id="geo-kpis"></div>
        <div class="geo-map-wrap">
          <div class="geo-map-toolbar">
            <div id="geo-status" class="dash-status">Open this tab to resolve server locations…</div>
            <div class="dash-controls" id="geo-filter-btns">
              <button class="btn-range active" data-filter="all">All servers</button>
              <button class="btn-range" data-filter="omp">open.mp</button>
              <button class="btn-range" data-filter="samp">SA-MP</button>
            </div>
          </div>
          <div id="geo-map" class="geo-map"></div>
          <div class="geo-legend">
            <span><i style="background:${C.ember}"></i>&gt;100 players</span>
            <span><i style="background:${C.info}"></i>20–100 players</span>
            <span><i style="background:${C.good}"></i>&lt;20 players</span>
          </div>
        </div>
        <div id="geo-tables"></div>`;
      el.querySelector('#geo-filter-btns').addEventListener('click', (e) => {
        const b = e.target.closest('[data-filter]'); if (!b) return;
        _mapFilter = b.dataset.filter;
        el.querySelectorAll('#geo-filter-btns .btn-range').forEach(x => x.classList.toggle('active', x === b));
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
    if (!mapEl || typeof L === 'undefined') { if (statusEl) statusEl.textContent = 'Map library unavailable.'; return; }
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
      if (statusEl) statusEl.textContent = 'Resolving IP locations…';
      const uniqueIPs = [...new Set(_servers.map(s => s.ip?.split(':')[0]).filter(Boolean))].slice(0, 400);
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
      _geoCache = { ipGeo };

      drawMarkers();
      drawCountryChart();
    } catch (err) {
      console.error('[dashboard] map', err);
      if (statusEl) statusEl.textContent = `Map error: ${err.message}`;
    }
  }

  let _markerLayer = null;
  let _worldGeo = null; // cached vendored GeoJSON

  // Draw solid, border-less land polygons as the basemap. Sea = dark container
  // background (set directly here AND in CSS so Leaflet's default grey can't win).
  let _landLayer = null;
  async function ensureLand(map) {
    // Filled-continent silhouette: clearly readable land on dark sea, but with
    // ZERO country borders (stroke colour == fill colour).
    const SEA = '#0A0F14', LAND = '#39492C';
    if (map.getContainer()) map.getContainer().style.background = SEA;
    if (!_worldGeo) {
      try {
        _worldGeo = await fetch('assets/geo/world-countries.json').then(r => r.json());
      } catch (e) { console.warn('[dashboard] world geo load failed', e); return; }
    }
    if (_landLayer) { map.removeLayer(_landLayer); _landLayer = null; }
    _landLayer = L.geoJSON(_worldGeo, {
      style: {
        fillColor: LAND,        // land fill — a clear grey-green silhouette
        fillOpacity: 1,
        color: LAND,            // stroke == fill ⇒ NO visible country borders
        weight: 0.6,            // hairline only, same colour, closes AA gaps
        opacity: 1,
      },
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
    const list = filteredServers();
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
      const color = players > 100 ? C.ember : players > 20 ? C.info : C.good;
      const top5 = servers.slice().sort((a, b) => (b.pc || 0) - (a.pc || 0)).slice(0, 5);
      const popup = `<div class="geo-popup">
        <div class="geo-popup-h">${esc(geo.country) || 'Unknown'}</div>
        <div class="geo-popup-sub">${servers.length} server${servers.length > 1 ? 's' : ''} · ${players} players</div>
        ${top5.map(s => `<div class="geo-popup-row"><span>${esc(s.hn)}</span><b>${s.pc}/${s.pm}</b></div>`).join('')}
      </div>`;
      const m = L.circleMarker([geo.lat, geo.lon], { radius, fillColor: color, color: C.bg, fillOpacity: 0.82, weight: 1.5 }).bindPopup(popup, { maxWidth: 240 });
      _markerLayer.addLayer(m); markers.push(m);
    });
    if (markers.length) _serverMap.fitBounds(L.featureGroup(markers).getBounds().pad(0.1), { maxZoom: 5 });
    else _serverMap.setView([20, 10], 2);

    const statusEl = document.getElementById('geo-status');
    const resolved = Object.keys(_geoCache.ipGeo).length;
    const players = list.reduce((a, s) => a + (s.pc || 0), 0);
    if (statusEl) statusEl.textContent = `${resolved} IPs located · showing ${fmt(list.length)} ${_mapFilter === 'all' ? 'servers' : _mapFilter === 'omp' ? 'open.mp servers' : 'SA-MP servers'} · ${fmt(players)} players`;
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

  function renderOtherGames(el) {
    const by = measure('platforms');
    el.innerHTML = `
      <p class="ax-note">How San Andreas multiplayer compares with the other GTA multiplayer platforms. SA-MP and open.mp come from the live server list;
        RAGE:MP (GTA V), MTA:SA (San Andreas) and VC:MP (Vice City) are recorded hourly from their own lists. alt:V and FiveM are asked hourly and appear
        if their lists answer. GTA III and GTA IV have no live list.</p>
      ${UI.section('Platforms now', 'Which platform is largest right now? One bar per game: San Andreas stacks SA-MP, open.mp and MTA:SA.',
        UI.chart('og-bench', 240, 'Platforms compared'), measureSwitch('platforms'))}
      ${UI.section('Platforms over time', 'How has each platform moved? Every platform on one time axis.',
        UI.chart('og-players', 340, 'Platforms over time'))}
      <p class="ax-note" id="og-note"></p>`;
    if (_otherHist == null) {
      fetch('data/othergames-history.json').then(r => r.ok ? r.json() : { points: [] })
        .then(o => { _otherHist = Array.isArray(o?.points) ? o.points : []; drawOtherGames(); })
        .catch(() => { _otherHist = []; drawOtherGames(); });
    } else {
      drawOtherGames();
    }
  }

  // Most-recent NON-NULL value of a field for a platform, scanning the history
  // backwards — so a single failed hourly scrape (which writes null/omits the key)
  // doesn't make a platform vanish from the benchmark.
  function latestVal(key, field) {
    const og = _otherHist || [];
    for (let i = og.length - 1; i >= 0; i--) {
      const v = og[i].sources?.[key]?.[field];
      if (v != null) return v;
    }
    return null;
  }

  function drawOtherGames() {
    const note = document.getElementById('og-note');
    const by = measure('platforms');   // 'players' or 'servers'
    // Live San Andreas (open.mp + SA-MP) from the current server list; MTA:SA is
    // a San Andreas platform too, so it stacks into the same bar.
    const sa = _servers ? totals(_servers) : null;
    const mta = latestVal('mtasa', by) || 0;
    const others = Object.keys(OG_PLATFORMS).filter(k => !['samp', 'omp', 'mtasa'].includes(k)).filter(k => (latestVal(k, by) || 0) > 0);
    const cats = [];
    if (sa) cats.push('San Andreas');
    others.forEach(k => cats.push(`${OG_PLATFORMS[k].label}, ${OG_PLATFORMS[k].game}`));
    if (cats.length) {
      const at = (cat, val) => cats.map(c => (c === cat ? val : 0));
      const datasets = [];
      if (sa) {
        datasets.push({ key: 'samp', label: OG_PLATFORMS.samp.label, color: OG_PLATFORMS.samp.color, data: at('San Andreas', by === 'servers' ? sa.sampServers : sa.sampPlayers) });
        datasets.push({ key: 'omp', label: OG_PLATFORMS.omp.label, color: OG_PLATFORMS.omp.color, data: at('San Andreas', by === 'servers' ? sa.ompServers : sa.ompPlayers) });
        if (mta > 0) datasets.push({ key: 'mtasa', label: OG_PLATFORMS.mtasa.label, color: OG_PLATFORMS.mtasa.color, data: at('San Andreas', mta) });
      }
      others.forEach(k => datasets.push({ key: k, label: OG_PLATFORMS[k].label, color: OG_PLATFORMS[k].color, data: at(`${OG_PLATFORMS[k].label}, ${OG_PLATFORMS[k].game}`, latestVal(k, by)) }));
      stackedBar('og-bench', cats, datasets, { valueTitle: by === 'servers' ? 'Servers' : 'Players online' });
    } else {
      destroy('og-bench');
    }
    drawAllPlatformLines('og-players', note, 'Hourly recordings joined to Internet Archive history; a dashed stretch is estimated.', by);
  }

  // Players (or servers) over time for SA-MP, open.mp and every other-game
  // platform on one time axis. San Andreas comes from _history (p.sp / p.op …);
  // the others from _otherHist. Defaults to the last month; ChartKit adds the
  // type chips, date slider, sort, styling and export.
  function drawAllPlatformLines(canvasId, noteEl, noteText, metric = 'players') {
    const og = _otherHist || [];
    const saField = metric === 'servers' ? { samp: 'ss', omp: 'os' } : { samp: 'sp', omp: 'op' };
    const pts = {}; // platform key → [{ t, y }]
    const add = (key, iso, v) => {
      const t = Date.parse(iso);
      if (v == null || !Number.isFinite(t)) return;
      (pts[key] ||= []).push({ t, y: v });
    };
    (_history || []).forEach(p => {
      if (p.sp != null) add('samp', p.t, p[saField.samp]);
      if (p.op > 0)     add('omp',  p.t, p[saField.omp]); // open.mp only after 2023
    });
    og.forEach(p => {
      for (const [k, v] of Object.entries(p.sources || {})) {
        if (k === 'samp' || k === 'omp') continue;
        add(k, p.t, v?.[metric]);
      }
    });

    const platforms = Object.keys(OG_PLATFORMS).filter(k => (pts[k] || []).length >= 2);
    if (!platforms.length) {
      destroy(canvasId);
      if (noteEl) noteEl.textContent = og.length
        ? 'Only one snapshot so far — the trend lines appear once there are at least two.'
        : 'History populates hourly (and from the Internet Archive).';
      return;
    }
    const series = platforms.map(k => ({ key: k, label: OG_PLATFORMS[k].label, color: OG_PLATFORMS[k].color, points: pts[k] }));
    lineChart(canvasId, series, { xLabel: 'Date', yLabel: metric === 'servers' ? 'Servers' : 'Players online', range: '1M' });
    if (noteEl) noteEl.textContent = noteText;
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
        Put this <strong>live</strong> dashboard on your own site or forum. The embed shows
        every tab of this pane — live
        open.mp + SA-MP data, refreshed in the visitor’s browser. Pick a height, copy the
        snippet, and paste it into any HTML page.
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
      preview.src = previewURL();   // preview the CURRENT build (local/fork-safe)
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
