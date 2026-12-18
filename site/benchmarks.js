// Analytics' MacAndreas App and open.mp Launcher panes (#analytics-app,
// #analytics-tools; site/analytics.js chooses the pane): MacAndreas's
// anonymous usage stats and the open.mp tools', as totals. Reads only this
// site's own files, data/app-analytics.json and data/omp-analytics.json,
// which a scheduled job refreshes from the stats database's summary
// functions. The page itself sends nothing anywhere and needs no key.
//
// The app's pane answers, tab by tab: Overview (how many, how fast, how
// stable), Macs (each Mac and its configuration), Performance (frames a
// second by chip, build and every setting the data lists), Compiling, Mods,
// Usage, Setup mix. Tables first; a chart only where a shape over groups or
// days says more than the rows.
//
// Each sharing Mac is listed under its code (MA- and six hex digits, made one
// way from its install id by the database; the app shows a Mac its own):
// ?mac=<code> opens the Macs tab with that Mac picked out.
//
// A Mac's cores (CPU, performance and efficiency, GPU) come from the data's
// optional mac_config block, joined by code, by chip, or by chip and unified
// memory; the same four fields on a row itself are read too. Absent: a dash,
// never a guess.
//
// Colours: ChartKit.palette (site/chart-kit.js), nothing named here.
(() => {
  const appRoot = document.getElementById('benchmarks');
  const toolsRoot = document.getElementById('tools-pane');
  if (!appRoot && !toolsRoot) return;
  const CK = () => window.ChartKit;
  const KP = () => window.ChartKit.palette;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const has = (n) => n !== null && n !== undefined && n !== '' && Number.isFinite(+n);
  const fmt = (n, d = 0) => (has(n) ? (+n).toLocaleString(undefined, { maximumFractionDigits: d }) : '—');
  const pct = (r) => (has(r) ? `${Math.round(r * 1000) / 10}%` : '—');
  const fps = (n) => fmt(n, 1);
  const day = (s) => Date.parse(`${s}T00:00:00Z`);
  const dayText = (s) => { const t = day(s); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : String(s ?? '—'); };
  const rows = (list, n = 1000) => (Array.isArray(list) ? list.slice(0, n) : []);
  const plural = (n, one, many = `${one}s`) => `${fmt(n)} ${+n === 1 ? one : many}`;
  // Minutes as they're said: 14.5 → "15 min", 113.9 → "1 h 54 min".
  const mins = (m) => {
    if (!has(m)) return '—';
    const t = Math.max(1, Math.round(+m));
    return t < 60 ? `${t} min` : `${Math.floor(t / 60)} h${t % 60 ? ` ${t % 60} min` : ''}`;
  };

  // ── the page's pieces ──────────────────────────────────────────────────────
  // A row of plain numbers: [value, what it is, a line under it].
  const stats = (items) => `<dl class="ax-stats" data-n="${items.length}">${items.map(([value, label, caption]) =>
    `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd>${caption ? `<p>${esc(caption)}</p>` : ''}</div>`).join('')}</dl>`;
  // A titled part: a plain heading, a line saying what it shows, its body.
  // (its controls, a switch or its table's "Show all", sit on the title's
  // line, at the right)
  const section = (title, note, body, controls = '') =>
    `<section class="ax-sec"><div class="ax-head"><h4>${esc(title)}</h4><div class="ax-ctl">${controls}</div></div>${note ? `<p class="ax-note">${note}</p>` : ''}${body}</section>`;
  const emptyLine = (text) => `<p class="ax-empty">${esc(text)}</p>`;
  const chart = (id, h, label) => `<div class="chart-panel ax-chart"><div class="canvas-wrap" style="height:${h}px"><canvas id="${id}" role="img" aria-label="${esc(label)}"></canvas></div></div>`;
  // A share drawn as a rule (0 to 1).
  const bar = (share) => `<span class="ax-bar" aria-hidden="true"><i style="width:${has(share) ? Math.max(0, Math.min(100, share * 100)).toFixed(1) : 0}%"></i></span>`;

  // Tables. A column: { k, t, num, r(row), tip }: its key (sorted by), its
  // title, right-aligned figures, its cell, what its title means. A table is
  // written as a placeholder and filled once its panel's HTML is in the page:
  // sorted by a header (again: the other way), by pointer or keyboard; with
  // `limit`, the first rows and a button for the rest.
  let pending = [];
  function table(cols, list, opts = {}) {
    if (!list || !list.length) return emptyLine(opts.empty || 'Nothing has been reported yet.');
    pending.push({ cols, list, opts });
    return `<div class="ax-tw" data-t="${pending.length - 1}"><div class="ax-scroll" tabindex="0" role="region" aria-label="${esc(opts.label || 'Table')}"><table class="ax-table"></table></div></div>`;
  }
  function fillTables(el) {
    const queue = pending; pending = [];
    el.querySelectorAll('.ax-tw[data-t]').forEach((tw) => {
      const job = queue[+tw.dataset.t]; if (!job) return;
      tw.removeAttribute('data-t');
      const { cols, list, opts } = job, tableEl = tw.querySelector('table');
      let key = opts.sortKey ?? null, down = opts.desc ?? true, all = !opts.limit;
      let more = null;
      const val = (r, k) => { const v = r[k]; return has(v) ? +v : (v == null || v === '' ? null : String(v).toLowerCase()); };
      const draw = () => {
        const sorted = key == null ? [...list] : [...list].sort((a, b) => {
          const x = val(a, key), y = val(b, key);
          if (x === y) return 0;
          if (x == null) return 1;
          if (y == null) return -1;
          if (typeof x !== typeof y) return typeof x === 'number' ? -1 : 1;
          return (x < y ? -1 : 1) * (down ? -1 : 1);
        });
        const shown = all ? sorted : sorted.slice(0, opts.limit);
        tableEl.innerHTML = `<thead><tr>${cols.map((c) => {
          const cls = c.num ? ' class="num"' : '';
          if (!c.t) return `<th${cls} aria-hidden="true"></th>`;
          if (c.k == null) return `<th${cls} scope="col">${esc(c.t)}</th>`;
          const sort = c.k === key ? ` aria-sort="${down ? 'descending' : 'ascending'}"` : '';
          return `<th${cls} scope="col"${sort}><button type="button" data-k="${esc(c.k)}"${c.tip ? ` title="${esc(c.tip)}"` : ''}>${esc(c.t)}</button></th>`;
        }).join('')}</tr></thead><tbody>${shown.map(r => `<tr ${opts.rowAttrs ? opts.rowAttrs(r) : ''}>${cols.map((c) =>
          `<td${c.num ? ' class="num"' : c.cls ? ` class="${c.cls}"` : ''}>${c.r ? c.r(r) : esc(r[c.k] ?? '—')}</td>`).join('')}</tr>`).join('')}</tbody>`;
        if (opts.limit && list.length > opts.limit) {
          if (!more) {
            more = document.createElement('button'); more.type = 'button'; more.className = 'ax-more';
            (tw.closest('.ax-sec')?.querySelector('.ax-head .ax-ctl') || tw).appendChild(more);
            more.onclick = () => { all = !all; draw(); };
          }
          more.textContent = all ? `Show the first ${opts.limit}` : `Show all ${fmt(list.length)}`;
        }
      };
      tableEl.addEventListener('click', (e) => {
        const b = e.target.closest('th button[data-k]');
        if (!b) return;
        if (b.dataset.k === key) down = !down; else { key = b.dataset.k; down = true; }
        draw();
        tableEl.querySelector(`th button[data-k="${CSS.escape(key)}"]`)?.focus();
      });
      draw();
    });
  }

  // Names as the app has them in its code, shown readably.
  const TABS = { build: 'Build', mods: 'Mods', multiplayer: 'Multiplayer', patches: 'Patches', game_settings: 'Game Settings',
    app_settings: 'App Settings', about: 'About', savegames: 'Saved Games', log: 'Log' };
  const STEPS = { first_launch: 'Opened the app', game_chosen: 'Chose the game', recompiled: 'Compiled it', played: 'Played' };
  const PACKS = {
    nightsky: 'Night Sky', rainfx: 'RainFX', birds3d: '3D Birds', photocamera: 'Enhanced Photo Camera',
    gh2dfx: 'Project 2DFX', ghvariations: 'NPC Skin Model Variations', ghgangwars: 'Extended Gang Wars',
    ghblood: 'Blood Stains', mixsets: 'MixSets', pedfuncs: 'PedFuncs', vehfuncs: 'VehFuncs',
    realtraffic: 'Real Traffic Fix', wheeldetach: 'Wheel Detach', silentpatch: 'Silent Patch', cleo: 'CLEO', cleoplus: 'CLEO+',
  };
  const SOURCES = {
    openmp_server_launcher: ['Server Launcher', 'The open.mp server launcher for macOS.'],
    qawno: ['Qawno', 'Qawno, the Pawn editor for macOS.'],
    macandreas: ['open.mp Launcher', 'The earlier open.mp launcher app (MacAndreas 1.x): its server list and games joined.'],
  };
  const RUN_KINDS = { normal: 'Ordinary run', fresh: 'Fresh', full: 'Full', resumed: 'Carried on after a stop' };
  const OUTCOMES = { quit: 'Quit by the player', lost: 'Crashed or was forced to quit' };
  const tabName = (k) => TABS[k] || words(k);
  const words = (k) => { const s = String(k ?? '').replace(/_/g, ' ').trim(); return s ? s[0].toUpperCase() + s.slice(1) : '—'; };

  // ── a Mac's configuration ──────────────────────────────────────────────────
  const family = (chip) => { const m = /\bM(\d+)\b/.exec(chip || ''); return m ? `M${m[1]}` : 'Other'; };
  const chipShort = (chip) => String(chip || 'Not reported').replace(/^Apple\s+/, '');
  const memText = (gb) => (has(gb) ? `${fmt(gb)} GB` : '—');
  const CORE_KEYS = ['cpu_cores', 'cpu_perf_cores', 'cpu_eff_cores', 'gpu_cores'];
  // The row with its cores: its own fields first, then mac_config's entry for
  // it (kind: 'mac' by code, 'chip' by chip, 'chip_memory' by both).
  function withCores(d, row, kind) {
    const mc = d.mac_config || {};
    const chip = row.chip ?? row.name;
    const hit = kind === 'mac' ? rows(mc.macs).find(x => x.code === row.code)
      : kind === 'chip' ? rows(mc.by_chip).find(x => (x.chip ?? x.name) === chip)
      : rows(mc.by_chip_memory).find(x => (x.chip ?? x.name) === chip && String(x.memory_gb) === String(row.memory_gb));
    const out = { ...row };
    for (const k of CORE_KEYS) out[k] = has(row[k]) ? +row[k] : hit && has(hit[k]) ? +hit[k] : null;
    // (a total the two kinds add up to is not a guess)
    if (out.cpu_cores == null && out.cpu_perf_cores != null && out.cpu_eff_cores != null) out.cpu_cores = out.cpu_perf_cores + out.cpu_eff_cores;
    return out;
  }
  // "8 cores (4P + 4E)", "8-core GPU"; a dash when not reported.
  const cpuText = (r) => {
    const split = has(r.cpu_perf_cores) && has(r.cpu_eff_cores) ? `${fmt(r.cpu_perf_cores)}P + ${fmt(r.cpu_eff_cores)}E` : '';
    if (has(r.cpu_cores)) return `${plural(r.cpu_cores, 'core')}${split ? ` (${split})` : ''}`;
    if (has(r.cpu_perf_cores)) return `${fmt(r.cpu_perf_cores)}P`;
    if (has(r.cpu_eff_cores)) return `${fmt(r.cpu_eff_cores)}E`;
    return '—';
  };
  const gpuText = (r) => (has(r.gpu_cores) ? `${fmt(r.gpu_cores)}-core GPU` : '—');
  const quiet = (text) => (text === '—' ? '<span class="ax-dash">—</span>' : esc(text));
  // The app's version as the app shows it; only a build number: "Build N".
  const verText = (r) => {
    const v = r.version ?? r.app_version;
    if (v != null && v !== '') return has(r.build) ? `${v} (${r.build})` : String(v);
    return has(r.build) ? `Build ${r.build}` : '—';
  };

  // What each frame-rate figure is (a header's hover; said once on Overview).
  const TIP = {
    fps_avg: 'Frames a second over all the seconds played.',
    fps_median: 'The middle session: half ran faster, half slower.',
    fps_p10: 'The frame rate in the slowest tenth of the seconds played.',
    fps_p1: '1% low: the frame rate in the slowest 1% of the seconds played; 99% ran faster.',
    fps_p01: '0.1% low: the frame rate in the slowest 0.1% of the seconds played.',
    fps_min: 'The slowest single second.', fps_max: 'The fastest single second.',
    crash_rate: 'Sessions that did not end by the player quitting.',
  };
  const C = {
    macs: { k: 'installs', t: 'Macs', num: true, r: r => fmt(r.installs) },
    sessions: { k: 'sessions', t: 'Sessions', num: true, r: r => fmt(r.sessions) },
    hours: { k: 'play_hours', t: 'Hours played', num: true, r: r => fmt(r.play_hours, 1) },
    avg: { k: 'fps_avg', t: 'Average fps', num: true, r: r => fps(r.fps_avg), tip: TIP.fps_avg },
    median: { k: 'fps_median', t: 'Median fps', num: true, r: r => fps(r.fps_median), tip: TIP.fps_median },
    p10: { k: 'fps_p10', t: 'Slowest tenth', num: true, r: r => fps(r.fps_p10), tip: TIP.fps_p10 },
    p1: { k: 'fps_p1', t: '1% low', num: true, r: r => fps(r.fps_p1), tip: TIP.fps_p1 },
    p01: { k: 'fps_p01', t: '0.1% low', num: true, r: r => fps(r.fps_p01), tip: TIP.fps_p01 },
    min: { k: 'fps_min', t: 'Lowest second', num: true, r: r => fmt(r.fps_min), tip: TIP.fps_min },
    max: { k: 'fps_max', t: 'Highest second', num: true, r: r => fmt(r.fps_max), tip: TIP.fps_max },
    crash: { k: 'crash_rate', t: 'Crash rate', num: true, r: r => pct(r.crash_rate), tip: TIP.crash_rate },
    chip: { k: 'chip', t: 'Chip', r: r => esc(chipShort(r.chip ?? r.name)) },
    cpu: { k: 'cpu_cores', t: 'CPU', r: r => quiet(cpuText(r)) },
    gpu: { k: 'gpu_cores', t: 'GPU', r: r => quiet(gpuText(r)) },
    mem: { k: 'memory_gb', t: 'Unified memory', num: true, r: r => esc(memText(r.memory_gb)) },
  };
  // Only the columns some row has a figure for (the rest would be dashes).
  const present = (list, cols) => cols.filter(c => !c.k || !/^fps_/.test(c.k) || list.some(r => has(r[c.k])));

  // ── frames a second by group: bars, a group a chip, a bar a measure ───────
  // (one neutral ink, full to faint: the average, then its lows)
  const MEASURES = [
    { key: 'fps_avg', label: 'Average' }, { key: 'fps_median', label: 'Median' },
    { key: 'fps_p1', label: '1% low' }, { key: 'fps_p01', label: '0.1% low' },
  ];
  const charts = {};
  function groupedBars(id, { labels, measures, values }) {
    const el = document.getElementById(id);
    if (!el || typeof Chart === 'undefined') return;
    if (charts[id]) { charts[id].destroy(); delete charts[id]; }
    const P = KP(), DL = window.ChartDataLabels || null, shades = P.ramp(P.ink, measures.length);
    charts[id] = new Chart(el, {
      type: 'bar',
      data: { labels, datasets: measures.map((m, i) => ({
        label: m.label, data: values.map(v => (has(v[m.key]) ? +v[m.key] : null)), backgroundColor: shades[i],
        borderWidth: 0, borderRadius: 0, barPercentage: 0.86, categoryPercentage: 0.72, maxBarThickness: 16,
      })) },
      plugins: DL ? [DL] : [],
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false, animation: { duration: CK().calm ? 0 : 250 },
        layout: { padding: { right: 40 } },
        interaction: { mode: 'nearest', axis: 'y', intersect: false },
        scales: {
          x: { beginAtZero: true, grid: { color: P.grid }, border: { color: P.grid }, ticks: { color: P.axis, font: { size: 11 } },
               title: { display: true, text: 'Frames a second', color: P.axis, font: { size: 11, weight: '500' } } },
          y: { grid: { display: false }, border: { color: P.grid }, ticks: { color: P.ink, font: { size: 12 } } },
        },
        plugins: {
          legend: { display: false },
          datalabels: DL ? { anchor: 'end', align: 'end', offset: 4, color: P.ink, font: { size: 11, weight: '500' }, formatter: (v) => (v == null ? '' : fmt(v, 0)) } : undefined,
          tooltip: { ...CK().tooltip, callbacks: { label: (it) => (it.raw == null ? null : ` ${it.dataset.label}: ${fmt(it.raw, 1)} fps`) } },
        },
      },
    });
  }
  // Its key: a button a measure, shown or hidden.
  const legend = (id, measures) => {
    const shades = KP().ramp(KP().ink, measures.length);
    return `<div class="ax-legend" data-chart="${id}">${measures.map((m, i) =>
      `<button type="button" data-i="${i}" aria-pressed="true"><i style="background:${shades[i]}"></i>${esc(m.label)}</button>`).join('')}</div>`;
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.ax-legend button');
    if (!b) return;
    const c = charts[b.parentElement.dataset.chart];
    if (!c) return;
    const i = +b.dataset.i, on = b.getAttribute('aria-pressed') === 'true';
    c.setDatasetVisibility(i, !on);
    b.setAttribute('aria-pressed', String(!on));
    c.update();
  });

  // ── tabs in a pane ─────────────────────────────────────────────────────────
  // Drawn when first shown (a hidden canvas has no size), again when its data
  // or filters change. `aliases`: a tab's earlier names, whose links still open it.
  function tabbed(root, pane, panelsId, drawers, aliases = {}) {
    const tabsEl = root.querySelector('.dash-tabs');
    const panelsEl = document.getElementById(panelsId);
    const names = [...tabsEl.querySelectorAll('.dash-tab')].map(b => b.dataset.tab);
    panelsEl.innerHTML = names.map((n, i) =>
      `<section class="dash-panel" data-tab="${n}" data-active="${i === 0}"><div class="skeleton"></div></section>`).join('');
    const drawn = new Set();
    let current = names[0], data = null;
    const visible = () => root.dataset.active === 'true' && root.closest('section')?.dataset.active === 'true';
    const draw = () => {
      if (!visible() || !data || drawn.has(current) || typeof Chart === 'undefined' || !window.ChartKit) return;
      drawn.add(current);
      const el = panelsEl.querySelector(`.dash-panel[data-tab="${current}"]`);
      pending = [];
      drawers[current](el, data);
      fillTables(el);
    };
    const show = (tab) => {
      tab = aliases[tab] || tab;
      if (!names.includes(tab)) tab = names[0];
      current = tab;
      tabsEl.querySelectorAll('.dash-tab').forEach(b => {
        const on = b.dataset.tab === tab;
        b.setAttribute('aria-selected', String(on));
        b.tabIndex = on ? 0 : -1;
      });
      panelsEl.querySelectorAll('.dash-panel').forEach(p => { p.dataset.active = String(p.dataset.tab === tab); });
      draw();
    };
    const go = (tab) => {
      history.replaceState(null, '', `${location.search}#analytics-${pane}${tab === names[0] ? '' : `-${tab}`}`);
      show(tab);
    };
    tabsEl.addEventListener('click', (e) => { const b = e.target.closest('.dash-tab'); if (b) go(b.dataset.tab); });
    // Left and right (Home, End) move between the tabs.
    tabsEl.addEventListener('keydown', (e) => {
      const i = names.indexOf(current);
      const to = e.key === 'ArrowRight' ? (i + 1) % names.length : e.key === 'ArrowLeft' ? (i - 1 + names.length) % names.length
        : e.key === 'Home' ? 0 : e.key === 'End' ? names.length - 1 : -1;
      if (to < 0) return;
      e.preventDefault();
      go(names[to]);
      tabsEl.querySelector(`.dash-tab[data-tab="${names[to]}"]`)?.focus();
    });
    const fromHash = () => {
      const m = (location.hash || '').match(new RegExp(`^#analytics-${pane}-([a-z]+)`));
      return m ? m[1] : null;
    };
    new MutationObserver(draw).observe(root, { attributes: true, attributeFilter: ['data-active'] });
    const sectionEl = root.closest('section');
    if (sectionEl) new MutationObserver(draw).observe(sectionEl, { attributes: true, attributeFilter: ['data-active'] });
    window.addEventListener('hashchange', () => { const t = fromHash(); if (t) show(t); });
    return {
      setData(d, initial) { data = d; show(initial || fromHash() || names[0]); },
      update(d) { data = d; drawn.clear(); draw(); },
      redraw(tab) { drawn.delete(tab); if (tab === current) draw(); },
      go,
      fail(text) { panelsEl.innerHTML = `<p class="ax-empty">${esc(text)}</p>`; },
    };
  }

  async function load(path) {
    try {
      const res = await fetch(path, { cache: 'no-cache' });
      return res.ok ? await res.json() : null;
    } catch { return null; }
  }

  // ── MacAndreas App ─────────────────────────────────────────────────────────
  const picked = (new URLSearchParams(location.search).get('mac') || '').toUpperCase();
  const state = { family: 'all', memory: 'all', find: picked, selected: picked || null, fpsBy: 'chip' };
  let app = null;

  const updated = (d) => (d.generated_at ? CK().time.stamp(Date.parse(d.generated_at)) : '—');
  const intro = (d) => `<p class="ax-note">Totals from MacAndreas players who chose <strong>Share</strong> when the app asked
      (<a href="https://github.com/Mac-Andreas/app/blob/main/PRIVACY.md" target="_blank" rel="noopener">what it sends</a>),
      over the last ${esc(d.days || 90)} days. Updated ${esc(updated(d))}, checked every hour.</p>`;
  // Nothing shared yet: said once, with what will appear.
  const none = (el, d, what) => {
    el.innerHTML = `${intro(d)}${emptyLine(`No Macs have reported yet. ${what} Nothing is sent unless a player chooses to share.`)}`;
  };
  const any = (d) => !!(d.usage || {}).installs;

  const macs = (d) => rows((d.machines || {}).macs).map(m => withCores(d, m, 'mac'));
  const chipGroups = (d) => rows((d.chips || {}).by_chip_memory).map(r => withCores(d, r, 'chip_memory'));
  const chipRows = (d) => {
    const list = rows((d.chips || {}).by_chip);
    return (list.length ? list : rows((d.performance || {}).by_chip).map(r => ({ ...r, chip: r.name }))).map(r => withCores(d, r, 'chip'));
  };
  const passes = (r) => (state.family === 'all' || family(r.chip) === state.family)
    && (state.memory === 'all' || String(r.memory_gb) === state.memory);

  // The Macs tab's filters: chip family, unified memory, a code to find.
  function filtersHtml(d) {
    const chips = [...new Set([...chipGroups(d), ...macs(d)].map(r => r.chip).filter(Boolean))];
    const fams = [...new Set(chips.map(family))].sort((a, b) => (a === 'Other') - (b === 'Other') || a.localeCompare(b, undefined, { numeric: true }));
    const mems = [...new Set([...chipGroups(d), ...macs(d)].map(r => r.memory_gb).filter(has).map(String))].sort((a, b) => a - b);
    return `<div class="ax-filters">
      <span class="ax-field"><span id="ax-f-chip">Chip</span>
        <span class="seg" role="group" aria-labelledby="ax-f-chip" data-f="family">${['all', ...fams].map(f =>
          `<button type="button" data-v="${esc(f)}" aria-pressed="${state.family === f}">${f === 'all' ? 'All' : esc(f)}</button>`).join('')}</span></span>
      ${mems.length ? `<label class="ax-field">Unified memory
        <select class="dash-select" data-f="memory"><option value="all">All</option>${mems.map(m =>
          `<option value="${esc(m)}"${state.memory === m ? ' selected' : ''}>${esc(m)} GB</option>`).join('')}</select></label>` : ''}
      <label class="ax-field ax-find">Find a Mac
        <input class="dash-input" id="bench-find" placeholder="MA-XXXXXX" maxlength="9" value="${esc(state.find)}" autocomplete="off" spellcheck="false"></label>
    </div>`;
  }
  function wireFilters(el) {
    el.querySelectorAll('.seg[data-f]').forEach(seg => seg.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      state[seg.dataset.f] = b.dataset.v;
      appTabs.redraw('macs');
    }));
    el.querySelectorAll('select[data-f]').forEach(s => s.addEventListener('change', () => { state[s.dataset.f] = s.value; appTabs.redraw('macs'); }));
    const find = el.querySelector('#bench-find');
    if (find) find.addEventListener('input', () => {
      state.find = find.value.trim().toUpperCase();
      const hit = macs(app).find(m => m.code === state.find || (state.find.length >= 5 && m.code.startsWith(state.find)));
      if (hit || !state.find) pick(hit ? hit.code : null, true);
    });
  }
  // A Mac picked (its row, Find, ?mac=): its every figure shown; again: none.
  function pick(code, typing) {
    state.selected = code && (typing || code !== state.selected) ? code : null;
    const u = new URL(location.href);
    if (state.selected) u.searchParams.set('mac', state.selected); else u.searchParams.delete('mac');
    history.replaceState(null, '', u.pathname + u.search + u.hash);
    appTabs.redraw('macs');
    if (typing) { const input = document.getElementById('bench-find'); if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); } }
    else document.querySelector(`#app-panels .ax-link[data-code="${CSS.escape(code || '')}"]`)?.focus();
  }

  // How a list's values are said. A list of only 0, 1 (and unknown) is a
  // switch: Off and On.
  const DIMS = {
    by_chip: ['By chip', (n) => chipShort(n)],
    by_memory_gb: ['By unified memory', (n) => (has(n) ? `${n} GB` : n)],
    by_build: ['By app build', (n) => (has(n) ? `Build ${n}` : n)],
    by_resolution: ['By resolution'],
    by_render_scale: ['By render scale', (n) => (has(n) ? `${fmt(n * 100)}%` : n)],
    by_msaa: ['By anti-aliasing (MSAA)', (n) => (has(n) ? (+n ? `${n}×` : 'Off') : n)],
    by_vsync: ['By VSync'], by_skygfx: ['By SkyGfx'], by_display: ['By display mode', (n) => words(n)],
    by_mode: ['By kind of run', (n) => RUN_KINDS[n] || words(n)],
  };
  const ACRONYMS = { msaa: 'MSAA', fxaa: 'FXAA', taa: 'TAA', gpu: 'GPU', cpu: 'CPU', fps: 'fps', gb: 'GB', hdr: 'HDR', vsync: 'VSync', skygfx: 'SkyGfx', macos: 'macOS', metalfx: 'MetalFX' };
  const dimTitle = (k) => (DIMS[k] ? DIMS[k][0] : `By ${k.replace(/^by_/, '').split('_').map(w => ACRONYMS[w] || w).join(' ')}`);
  const dimNamer = (k, list) => {
    const names = list.map(r => String(r.name));
    const sw = names.every(n => n === '0' || n === '1' || n === 'unknown' || n === 'true' || n === 'false' || n === 'on' || n === 'off');
    const own = DIMS[k] && DIMS[k][1];
    return (n) => {
      const s = String(n ?? 'unknown');
      if (s === 'unknown' || s === '') return 'Not reported';
      if (own) return String(own(s));
      if (sw) return (s === '1' || s === 'true' || s === 'on') ? 'On' : 'Off';
      // (a name from the app's code: its underscores as spaces, known short forms as written)
      const said = s.split('_').map(w => ACRONYMS[w] || w).join(' ');
      return said.charAt(0).toUpperCase() + said.slice(1);
    };
  };
  // The by_* lists an object has, the known ones in their order, then the rest
  // as they come (a new one appears with no change here).
  const dimKeys = (o, order) => {
    const keys = Object.keys(o || {}).filter(k => /^by_/.test(k) && Array.isArray(o[k]));
    return [...order.filter(k => keys.includes(k)), ...keys.filter(k => !order.includes(k))];
  };

  const drawers = {
    // How many, how fast, how stable: one row of numbers, then the Macs' kinds.
    overview(el, d) {
      if (!any(d)) return none(el, d, 'The number of Macs, their sessions, frame rates and compile times will appear here.');
      const u = d.usage || {}, perf = d.performance || {}, rc = (d.recompile || {}).recompile || {};
      const lost = has(perf.sessions) && has((perf.outcomes || {}).quit) ? perf.sessions - perf.outcomes.quit : null;
      const groups = chipGroups(d);
      el.innerHTML = `${intro(d)}
        ${stats([
          [fmt(u.installs), 'Macs sharing', has(u.installs_7d) ? `${fmt(u.installs_7d)} active in the last 7 days` : ''],
          [fmt(perf.sessions), 'Game sessions', has(u.launches) ? `${fmt(u.launches)} launches of the app` : ''],
          [fmt(perf.play_hours, 1), 'Hours played', 'in the game'],
          [has(perf.fps_median) ? `${fps(perf.fps_median)} fps` : '—', 'Typical frame rate', has(perf.fps_p10) ? `median session; slowest tenth ${fps(perf.fps_p10)} fps` : 'median session'],
          [pct(perf.crash_rate), 'Crash rate', has(lost) ? `${fmt(lost)} of ${fmt(perf.sessions)} sessions` : 'of all sessions'],
          [mins(rc.median_minutes), 'Typical compile time', has(rc.ok) ? `median of ${plural(rc.ok, 'recompile')}` : ''],
        ])}
        ${section('Frame rates by kind of Mac', 'Each chip and unified memory size, with its sessions and frames a second (fps).',
          table(present(groups, [C.chip, C.cpu, C.gpu, C.mem, C.macs, C.sessions, C.median, C.p1, C.crash]), groups,
            { sortKey: 'sessions', label: 'Frame rates by chip and unified memory', empty: 'No Mac has played a session yet. Each chip and unified memory size will be listed here with its frame rates.' }))}
        <p class="ax-note ax-key">Average fps is over all the seconds played; the median is the middle session. The 1% low is the frame rate in the slowest 1% of the seconds played, so 99% ran faster: it shows stutter that an average hides. The crash rate is the share of sessions that did not end by the player quitting.</p>`;
    },

    // Each Mac and its configuration; above them, the same Macs by kind.
    macs(el, d) {
      if (!any(d)) return none(el, d, 'Each Mac will be listed here with its chip, CPU and GPU cores, unified memory, macOS and frame rates.');
      const all = macs(d), groups = chipGroups(d).filter(passes);
      const shown = all.filter(passes);
      const sel = all.find(m => m.code === state.selected) || null;
      const fact = (label, value) => (value === '—' || value == null ? '' : `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`);
      const detail = sel ? `<div class="ax-picked" aria-live="polite">
          <h4><span class="mac-code">${esc(sel.code)}</span></h4>
          <dl class="ax-facts">
            ${fact('Chip', chipShort(sel.chip))}${fact('CPU', cpuText(sel))}${fact('GPU', gpuText(sel))}${fact('Unified memory', memText(sel.memory_gb))}
            ${fact('macOS', sel.macos || '—')}${fact('App version', verText(sel))}
            ${fact('Days active', fmt(sel.days_active))}${fact('App launches', fmt(sel.launches))}
            ${fact('Game sessions', fmt(sel.sessions))}${fact('Hours played', fmt(sel.play_hours, 1))}
            ${fact('Average fps', fps(sel.fps_avg))}${fact('Median fps', fps(sel.fps_median))}${fact('Slowest tenth', fps(sel.fps_p10))}
            ${fact('1% low', fps(sel.fps_p1))}${fact('0.1% low', fps(sel.fps_p01))}${fact('Lowest second', fmt(sel.fps_min))}${fact('Highest second', fmt(sel.fps_max))}
            ${fact('Crash rate', pct(sel.crash_rate))}
            ${fact('Recompiles', has(sel.recompiles) ? `${fmt(sel.recompiles_ok)} of ${fmt(sel.recompiles)} finished` : '—')}${fact('Typical compile time', mins(sel.recompile_minutes))}
          </dl></div>`
        : state.find && state.find.length >= 5 ? emptyLine(`No Mac with the code ${state.find} has reported in the last ${d.days || 90} days.`) : '';
      el.innerHTML = `${filtersHtml(d)}
        ${section('By chip and unified memory', 'Macs of the same kind, counted together.',
          table(present(groups, [C.chip, C.cpu, C.gpu, C.mem, C.macs, C.sessions, C.hours, C.avg, C.median, C.p1, C.crash]), groups,
            { sortKey: 'sessions', label: 'Macs by chip and unified memory', empty: 'No kind of Mac matches these filters.' }))}
        ${section(`Macs reporting`, `${shown.length === all.length ? plural(all.length, 'Mac') : `${fmt(shown.length)} of ${plural(all.length, 'Mac')}`}, each under a code made one way from its install id: it can’t be turned back into it. MacAndreas shows a Mac its own code in App Settings, under Privacy. Choose a code for every figure that Mac has sent.`,
          `${detail}${!d.machines ? emptyLine('Each Mac’s own row will appear here with the next refresh of the stats.')
            : table(present(shown, [
              { k: 'code', t: 'Mac', r: m => `<button type="button" class="ax-link mac-code" data-code="${esc(m.code)}" aria-pressed="${m.code === state.selected}">${esc(m.code)}</button>` },
              C.chip, C.cpu, C.gpu, C.mem,
              { k: 'macos', t: 'macOS', r: m => esc(m.macos || '—') },
              { k: 'build', t: 'App version', r: m => esc(verText(m)) },
              C.sessions, C.hours, C.avg, C.median, C.p1, C.crash,
            ]), shown, { sortKey: 'play_hours', label: 'Macs reporting', empty: 'No Macs have reported yet.',
              rowAttrs: (m) => (m.code === state.selected ? 'class="is-selected"' : '') })}`)}`;
      wireFilters(el);
      el.onclick = (e) => { const b = e.target.closest('.ax-link[data-code]'); if (b) pick(b.dataset.code); };
    },

    // Frames a second by chip, then by build and by every setting listed.
    performance(el, d) {
      if (!any(d)) return none(el, d, 'Frame rates by chip, by app build and by graphics setting will appear here.');
      const perf = d.performance || {};
      const by = state.fpsBy === 'chip_memory' ? chipGroups(d) : chipRows(d);
      const measures = MEASURES.filter(m => by.some(r => has(r[m.key])));
      const charted = by.filter(r => measures.some(m => has(r[m.key])));
      const label = (r) => `${chipShort(r.chip)}${state.fpsBy === 'chip_memory' && has(r.memory_gb) ? `, ${r.memory_gb} GB` : ''}`;
      const outcomes = Object.entries(perf.outcomes || {}).map(([k, n]) => ({ name: OUTCOMES[k] || words(k), sessions: n, share: perf.sessions ? n / perf.sessions : null }));
      const keys = dimKeys(perf, ['by_build', 'by_resolution', 'by_render_scale', 'by_msaa', 'by_vsync', 'by_skygfx', 'by_display']).filter(k => k !== 'by_chip' && k !== 'by_memory_gb');
      const dimTable = (k) => {
        const list = rows(perf[k]), name = dimNamer(k, list);
        return section(dimTitle(k), '', table(present(list, [
          { k: 'name', t: dimTitle(k).replace(/^By /, '').replace(/^./, c => c.toUpperCase()), r: r => esc(name(r.name)) },
          C.macs, C.sessions, C.hours, C.avg, C.median, C.p10, C.p1, C.p01, C.crash,
        ]), list, { sortKey: 'sessions', label: dimTitle(k) }));
      };
      el.innerHTML = `
        ${stats([
          [has(perf.fps_median) ? `${fps(perf.fps_median)} fps` : '—', 'Median frame rate', 'the middle session, all Macs'],
          [has(perf.fps_p10) ? `${fps(perf.fps_p10)} fps` : '—', 'Slowest tenth', 'the frame rate in the slowest tenth of seconds'],
          [pct(perf.crash_rate), 'Crash rate', `of ${plural(perf.sessions, 'session')}`],
          [fmt(perf.play_hours, 1), 'Hours played', `on ${plural(perf.installs, 'Mac')}`],
        ])}
        ${section('Frames a second by chip', 'Sessions played for a minute or more. Hover a column’s title in the table for what it measures.',
          `${charted.length ? `${legend('bench-fps-chips', measures)}${chart('bench-fps-chips', Math.max(140, charted.length * (measures.length * 18 + 18) + 64), 'Frames a second by chip')}` : ''}
          ${table(present(by, [C.chip, C.cpu, C.gpu, ...(state.fpsBy === 'chip_memory' ? [C.mem] : []), C.macs, C.sessions, C.hours, C.avg, C.median, C.p10, C.p1, C.p01, C.min, C.max, C.crash]), by,
            { sortKey: 'sessions', label: 'Frames a second by chip', empty: 'No sessions have been played yet. Each chip will be listed here with its frame rates.' })}`,
          `<span class="seg" role="group" aria-label="Rows" data-p="fpsBy">
              <button type="button" data-v="chip" aria-pressed="${state.fpsBy === 'chip'}">Chip</button>
              <button type="button" data-v="chip_memory" aria-pressed="${state.fpsBy === 'chip_memory'}">Chip and unified memory</button></span>`)}
        ${Array.isArray(perf.by_memory_gb) ? dimTable('by_memory_gb') : ''}
        ${keys.length ? `<h4 class="ax-group">By app build and graphics setting</h4>
          <p class="ax-note">The same sessions, split by the build of the app that made the game and by each setting it was played with. “Not reported” is from builds that did not send that setting yet.</p>` : ''}
        ${keys.map(dimTable).join('')}
        ${section('How sessions ended', '', table([
          { k: 'name', t: 'Ending' }, C.sessions,
          { k: 'share', t: 'Share', num: true, r: r => pct(r.share) }, { t: '', cls: 'ax-barcell', r: r => bar(r.share) },
        ], outcomes, { sortKey: 'sessions', label: 'How sessions ended', empty: 'No sessions have ended yet.' }))}`;
      el.querySelector('.seg[data-p]')?.addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return;
        state.fpsBy = b.dataset.v; appTabs.redraw('performance');
      });
      if (charted.length) groupedBars('bench-fps-chips', { labels: charted.map(label), measures, values: charted });
    },

    // Recompile and Install Mods: how long, how often they finish, on what.
    compiling(el, d) {
      if (!any(d)) return none(el, d, 'How long Recompile and Install Mods take on each chip will appear here.');
      const R = d.recompile || {}, rc = R.recompile || {}, im = R.install_mods || {};
      const latest = Array.isArray(R.latest) ? R.latest : null;
      const fastest = latest && latest.filter(r => has(r.minutes)).sort((a, b) => a.minutes - b.minutes)[0];
      const runCols = (list, first) => [
        first,
        { ...C.macs }, { k: 'runs', t: 'Runs', num: true, r: r => fmt(r.runs) },
        { k: 'ok', t: 'Finished', num: true, r: r => fmt(r.ok) },
        { k: 'stopped', t: 'Stopped', num: true, r: r => fmt(r.stopped) },
        { k: 'failed', t: 'Failed', num: true, r: r => fmt(r.failed) },
        { k: 'success_rate', t: 'Success', num: true, r: r => pct(r.success_rate), tip: 'Runs that finished, of those that were not stopped by the player.' },
        ...(list.some(r => has(r.avg_minutes)) ? [{ k: 'avg_minutes', t: 'Average', num: true, r: r => mins(r.avg_minutes) }] : []),
        { k: 'median_minutes', t: 'Typical time', num: true, r: r => mins(r.median_minutes), tip: 'The median of the runs that finished.' },
        { k: 'p90_minutes', t: 'Slow runs', num: true, r: r => mins(r.p90_minutes), tip: 'Nine runs in ten finished within this time.' },
        ...(list.some(r => has(r.fastest_minutes)) ? [{ k: 'fastest_minutes', t: 'Fastest', num: true, r: r => mins(r.fastest_minutes) }] : []),
        ...(list.some(r => has(r.slowest_minutes)) ? [{ k: 'slowest_minutes', t: 'Slowest', num: true, r: r => mins(r.slowest_minutes) }] : []),
      ];
      const NAMES = { by_chip: ['Chip', chipShort], by_memory_gb: ['Unified memory', (n) => (has(n) ? `${n} GB` : n)], by_mode: ['Kind of run', (n) => RUN_KINDS[n] || words(n)] };
      const part = (o, what) => dimKeys(o, ['by_chip', 'by_memory_gb', 'by_mode']).map((k) => {
        const list = rows(o[k]), name = dimNamer(k, list), own = NAMES[k];
        const said = (n) => (own && String(n) !== 'unknown' ? String(own[1](String(n))) : name(n));
        return section(`${what} ${dimTitle(k).toLowerCase()}`, '',
          table(runCols(list, { k: 'name', t: own ? own[0] : words(k.replace(/^by_/, '')), r: r => esc(said(r.name)) }), list,
            { sortKey: 'median_minutes', desc: false, label: `${what} ${dimTitle(k).toLowerCase()}` }));
      }).join('');
      const steps = (o, what) => section(`Where ${what} failed`, '', table([
        { k: 'step', t: 'Step', r: r => esc(r.step ?? r.name ?? '—') }, { k: 'runs', t: 'Runs', num: true, r: r => fmt(r.runs ?? r.count) },
      ], rows(o.failed_steps), { sortKey: 'runs', label: `Where ${what} failed`, empty: `No ${what} run has failed. The step each failed run stopped in will be listed here.` }));
      el.innerHTML = `
        <p class="ax-note">Recompile turns the game into a native Mac app; Install Mods adds the chosen mods to it. Times are the time the Mac worked. A run the player stopped is counted as stopped, not failed.</p>
        ${stats([
          [mins(rc.median_minutes), 'Typical recompile', `the median of ${plural(rc.ok, 'finished run')}`],
          [pct(rc.success_rate), 'Recompiles that succeed', `${fmt(rc.ok)} finished, ${fmt(rc.failed)} failed, ${fmt(rc.stopped)} stopped, of ${fmt(rc.runs)}`],
          [mins(im.median_minutes), 'Typical Install Mods', `the median of ${plural(im.ok, 'finished run')}`],
          [pct(im.success_rate), 'Install Mods that succeed', `${fmt(im.ok)} finished, ${fmt(im.failed)} failed, ${fmt(im.stopped)} stopped, of ${fmt(im.runs)}`],
        ])}
        ${part(rc, 'Recompile')}
        ${steps(rc, 'Recompile')}
        ${section('Latest recompiles', latest && fastest ? `The fastest of them took ${esc(mins(fastest.minutes))}, on ${esc(chipShort(fastest.chip))}${has(fastest.memory_gb) ? ` with ${esc(memText(fastest.memory_gb))} unified memory` : ''}. The chip, the day and how long, not whose Mac.` : '',
          table([
            { k: 'day', t: 'Day', r: r => esc(dayText(r.day)) }, C.chip, C.cpu, C.gpu, C.mem,
            { k: 'minutes', t: 'Time', num: true, r: r => mins(r.minutes) },
            { k: 'mode', t: 'Kind of run', r: r => esc(RUN_KINDS[r.mode] || words(r.mode)) },
            { k: 'build', t: 'App version', r: r => esc(verText(r)) },
          ], rows(latest).map(r => withCores(d, r, 'chip_memory')), { sortKey: 'day', limit: 25, label: 'Latest recompiles',
            empty: latest ? 'No recompile has finished yet. Each finished run will be listed here with its chip, day and time.'
              : 'Each finished recompile, with its chip, day and time, will be listed here once the stats include them.' }))}
        ${part(im, 'Install Mods')}
        ${steps(im, 'Install Mods')}`;
    },

    // Which mods are switched on, and how many.
    mods(el, d) {
      if (!any(d)) return none(el, d, 'The mods players switch on will be listed here.');
      const M = d.mods || {};
      const share = [{ k: 'installs', t: 'Macs', num: true, r: r => fmt(r.installs) },
        { k: 'share', t: 'Share', num: true, r: r => pct(r.share) }, { t: '', cls: 'ax-barcell', r: r => bar(r.share) }];
      const cat = rows(M.mods), own = rows(M.macandreas_mods).map(r => ({ ...r, title: PACKS[r.pack] || r.pack }));
      el.innerHTML = `
        ${stats([
          [fmt(M.installs), 'Macs that sent their mods', 'each one’s newest list'],
          [fmt(M.avg_mods_on, 1), 'Catalogue mods on', 'on a Mac, on average'],
          [fmt(cat.length), 'Catalogue mods in use', 'on at least one Mac'],
          [fmt(own.length), 'Built-in mods in use', 'on at least one Mac'],
        ])}
        <div class="ax-grid">
          ${section('Catalogue mods', 'Mods from the app’s catalogue, by the share of Macs with them on.', table([
            { k: 'title', t: 'Mod', r: r => esc(r.title || r.id) }, { k: 'id', t: 'Code', r: r => `<span class="ax-code">${esc(r.id ?? '—')}</span>` }, ...share,
          ], cat, { sortKey: 'share', limit: 20, label: 'Catalogue mods', empty: 'No Mac has a catalogue mod switched on yet.' }))}
          ${section('Built into MacAndreas', 'The mods the app ships with, by the share of Macs with them on.', table([
            { k: 'title', t: 'Mod', r: r => esc(r.title) }, ...share,
          ], own, { sortKey: 'share', limit: 20, label: 'Mods built into MacAndreas', empty: 'No Mac has a built-in mod switched on yet.' }))}
        </div>`;
    },

    // How the app is used: each day, which builds, which tabs and buttons.
    usage(el, d) {
      if (!any(d)) return none(el, d, 'Daily Macs and launches, the builds in use and what players do in the app will appear here.');
      const u = d.usage || {}, L = d.lens || {};
      const daily = rows(u.daily), byBuild = rows(u.daily_by_build);
      const days = daily.map(r => ({ ...r, builds: byBuild.filter(b => b.day === r.day).sort((a, b) => b.build - a.build) }));
      const builds = rows(u.builds).map(r => ({ ...r, share: u.installs ? r.installs / u.installs : null }));
      const views = Object.fromEntries(rows(L.tab_views).map(r => [r.name, r.views]));
      const tabNames = [...new Set([...rows(L.tabs).map(r => r.name), ...Object.keys(views)])];
      const tabsList = tabNames.map(n => ({ ...(rows(L.tabs).find(r => r.name === n) || { name: n }), views: views[n] ?? null }));
      const count = [{ k: 'count', t: 'Times', num: true, r: r => fmt(r.count) }, { k: 'installs', t: 'Macs', num: true, r: r => fmt(r.installs) }];
      el.innerHTML = `
        ${stats([
          [fmt(u.installs), 'Macs sharing', `in the last ${d.days || 90} days`],
          [fmt(u.installs_7d), 'Active in 7 days', has(u.installs_30d) ? `${fmt(u.installs_30d)} in 30 days` : ''],
          [fmt(u.launches), 'Launches of the app', has(L.avg_launches_a_day) ? `${fmt(L.avg_launches_a_day, 1)} a day on a Mac that used it` : ''],
          [has(L.avg_minutes_a_day) ? mins(L.avg_minutes_a_day) : '—', 'In the app a day', has(L.install_days) ? `on average, over ${plural(L.install_days, 'Mac-day')}` : ''],
        ])}
        ${section('Each day', 'Macs that opened the app, and how often.',
          `${daily.length > 1 ? chart('bench-daily', 240, 'Macs and launches each day') : ''}
          ${table([
            { k: 'day', t: 'Day', r: r => esc(dayText(r.day)) }, { k: 'installs', t: 'Macs', num: true, r: r => fmt(r.installs) },
            { k: 'launches', t: 'Launches', num: true, r: r => fmt(r.launches) },
            { t: 'Builds run that day', r: r => (r.builds.length ? esc(r.builds.map(b => `${b.build}${b.installs > 1 ? ` (${b.installs} Macs)` : ''}`).join(', ')) : '<span class="ax-dash">—</span>') },
          ], days, { sortKey: 'day', limit: 14, label: 'Macs and launches each day', empty: 'No day has been reported yet.' })}`)}
        <div class="ax-grid">
          ${section('Builds in use', 'The build of the app each Mac ran last.', table([
            { k: 'build', t: 'App version', r: r => esc(verText(r)) }, { k: 'installs', t: 'Macs', num: true, r: r => fmt(r.installs) },
            { k: 'share', t: 'Share', num: true, r: r => pct(r.share) }, { t: '', cls: 'ax-barcell', r: r => bar(r.share) },
          ], builds, { sortKey: 'build', limit: 12, label: 'Builds in use', empty: 'No build has been reported yet.' }))}
          ${section('From opening to playing', 'Macs that reached each step, over all the stats kept.', table([
            { t: 'Step', r: r => esc(STEPS[r.step] || words(r.step)) }, { t: 'Macs', num: true, r: r => fmt(r.installs) },
          ], rows(L.funnel), { label: 'From opening to playing', empty: 'No Mac has opened the app yet.' }))}
        </div>
        ${section('Time on each tab of the app', has(L.installs) ? `While the app was in front, on the ${plural(L.installs, 'Mac')} that sent this.` : '', table([
          { k: 'name', t: 'Tab', r: r => esc(tabName(r.name)) }, { k: 'minutes', t: 'Time', num: true, r: r => mins(r.minutes) },
          { k: 'share', t: 'Share of time', num: true, r: r => pct(r.share) }, { t: '', cls: 'ax-barcell', r: r => bar(r.share) },
          { k: 'views', t: 'Times opened', num: true, r: r => fmt(r.views) }, { k: 'installs', t: 'Macs', num: true, r: r => fmt(r.installs) },
        ], tabsList, { sortKey: 'minutes', label: 'Time on each tab of the app', empty: 'No time on a tab has been reported yet.' }))}
        <div class="ax-grid">
          ${section('Actions used', 'By their names in the app’s code.', table([
            { k: 'name', t: 'Action', r: r => `<span class="ax-code">${esc(r.name)}</span>` }, ...count,
          ], rows(L.features), { sortKey: 'installs', limit: 15, label: 'Actions used', empty: 'No action has been reported yet.' }))}
          ${section('Settings changed', 'By their key in the app’s code.', table([
            { k: 'name', t: 'Setting', r: r => `<span class="ax-code">${esc(r.name)}</span>` }, ...count,
          ], rows(L.settings), { sortKey: 'installs', limit: 15, label: 'Settings changed', empty: 'No changed setting has been reported yet.' }))}
        </div>`;
      if (daily.length > 1) CK().line('bench-daily', { range: 'All', yLabel: 'Count that day (days in GMT)', defaults: { curve: 'straight', points: true }, series: [
        { key: 'installs', label: 'Macs', color: KP().ember, points: daily.map(r => ({ t: day(r.day), y: r.installs })) },
        { key: 'launches', label: 'Launches', color: KP().sand, points: daily.map(r => ({ t: day(r.day), y: r.launches })) },
      ] });
    },

    // What the Macs are: every list the mix has, each as Macs and their share.
    setup(el, d) {
      if (!any(d)) return none(el, d, 'The chips, cores, unified memory, macOS versions and languages of the Macs will appear here.');
      const mix = d.mix || {}, mc = d.mac_config || {}, total = mix.installs || (d.usage || {}).installs;
      const fams = {};
      for (const r of rows(mix.chip)) fams[family(r.name)] = (fams[family(r.name)] || 0) + r.installs;
      let lang = null;
      try { lang = new Intl.DisplayNames(['en'], { type: 'language' }); } catch {}
      const langName = (n) => { try { return (lang && lang.of(n)) || n; } catch { return n; } };
      const coresNote = 'Sent by newer versions of the app.';
      // [title, the list, how a name is said, what will appear, a line under the title]
      const lists = [
        ['Chip', mix.chip, chipShort, 'chip'],
        ['Chip family', Object.entries(fams).map(([name, installs]) => ({ name, installs })), null, 'chip family'],
        ['CPU cores', mc.cpu_cores || mix.cpu_cores, (n) => (has(n) ? plural(n, 'core') : n), 'number of CPU cores', coresNote],
        ['GPU cores', mc.gpu_cores || mix.gpu_cores, (n) => (has(n) ? `${n}-core GPU` : n), 'number of GPU cores', coresNote],
        ['Unified memory', mix.memory_gb, (n) => (has(n) ? `${n} GB` : n), 'unified memory size'],
        ['macOS version', mix.macos, (n) => `macOS ${n}`, 'macOS version'],
        ['macOS release', mix.macos_major, (n) => `macOS ${n}`, 'macOS release'],
        ['App language', mix.language, langName, 'language'],
        ['Processor', mix.arch, (n) => (n === 'arm64' ? 'Apple silicon (arm64)' : n === 'x86_64' ? 'Intel (x86_64)' : n), 'kind of processor'],
      ];
      const known = new Set(['chip', 'cpu_cores', 'gpu_cores', 'memory_gb', 'macos', 'macos_major', 'language', 'arch']);
      for (const k of Object.keys(mix)) if (Array.isArray(mix[k]) && !known.has(k)) lists.push([words(k), mix[k], null, words(k).toLowerCase()]);
      for (const k of Object.keys(mc)) if (Array.isArray(mc[k]) && !['macs', 'by_chip', 'by_chip_memory', 'cpu_cores', 'gpu_cores'].includes(k) && mc[k].every(r => r && 'name' in r)) lists.push([words(k), mc[k], null, words(k).toLowerCase()]);
      el.innerHTML = `
        <p class="ax-note">What the ${plural(total, 'Mac')} sharing ${+total === 1 ? 'is' : 'are'}, each counted once, by its newest launch in the last ${esc(d.days || 90)} days.</p>
        <div class="ax-grid">${lists.map(([title, list, say, what, note]) => {
          const data = rows(list).map(r => ({ ...r, said: String(r.name ?? '') === 'unknown' ? 'Not reported' : say ? String(say(String(r.name))) : String(r.name), share: total ? r.installs / total : null }));
          return section(title, note || '', table([
            { k: 'said', t: title, r: r => esc(r.said) }, { k: 'installs', t: 'Macs', num: true, r: r => fmt(r.installs) },
            { k: 'share', t: 'Share', num: true, r: r => pct(r.share) }, { t: '', cls: 'ax-barcell', r: r => bar(r.share) },
          ], data, { sortKey: 'installs', limit: 12, label: title, empty: `No Mac has reported its ${what} yet.` }));
        }).join('')}</div>`;
    },
  };
  const appTabs = appRoot ? tabbed(appRoot, 'app', 'app-panels', drawers, { framerates: 'performance', builds: 'compiling', lens: 'usage', mix: 'setup' }) : null;

  // ── open.mp Launcher (the open.mp tools) ───────────────────────────────────
  // (each tool its own colour from the series, the same in every chart)
  const toolColor = (k) => KP().series[Object.keys(SOURCES).indexOf(k) % KP().series.length];
  const toolsDrawers = {
    overview(el, d) {
      const S = d.sources || {}, keys = Object.keys(SOURCES).filter(k => S[k]);
      const games = d.games || {}, servers = d.servers || {};
      el.innerHTML = `<p class="ax-note">Anonymous totals from the open.mp tools for macOS, over the last ${esc(d.days || 365)} days.
          Devices are anonymous ids; nothing about servers, addresses or names is published. Updated ${esc(updated(d))}, checked every hour.</p>
        ${stats([
          ...keys.map(k => [plural(S[k].devices, 'device'), SOURCES[k][0], `${plural(S[k].launches, 'launch', 'launches')}, last seen ${S[k].last_day ? dayText(S[k].last_day) : '—'}`]),
          [fmt(servers.starts), 'Servers started', `${plural(servers.restarts, 'restart')} on ${plural(servers.devices, 'device')}`],
          [fmt(games.joins), 'Games joined', `${pct(games.omp_share)} through open.mp, ${fmt(games.median_minutes_on_server, 1)} min on a server (median)`],
        ])}
        ${section('Devices active each day', 'Devices that sent anything that day, by tool.', chart('omp-daily', 280, 'Devices active each day, by tool'))}`;
      CK().line('omp-daily', { range: 'All', yLabel: 'Devices', defaults: { curve: 'straight' }, series: keys.map(k => ({
        key: k, label: SOURCES[k][0], color: toolColor(k), points: (S[k].daily || []).map(r => ({ t: day(r.day), y: r.devices })),
      })) });
    },
    versions(el, d) {
      const S = d.sources || {}, keys = Object.keys(SOURCES).filter(k => S[k]);
      el.innerHTML = `<div class="ax-grid">
          ${keys.map(k => section(`${SOURCES[k][0]} versions`, `${SOURCES[k][1]} Each device’s newest version.`,
            chart(`omp-ver-${k}`, Math.max(120, 30 * rows(S[k].versions, 8).length + 56), `${SOURCES[k][0]} versions`))).join('')}
        </div>
        ${section('macOS by tool', 'Each device’s newest macOS version, as the tool reports it.', chart('omp-os', 260, 'macOS versions by tool'))}`;
      keys.forEach(k => CK().bar(`omp-ver-${k}`, { labels: rows(S[k].versions, 8).map(r => r.name), values: rows(S[k].versions, 8).map(r => r.devices), colors: KP().neutral, horizontal: true, valueTitle: 'Devices' }));
      const osNames = [...new Set(keys.flatMap(k => (S[k].os || []).map(r => r.name)))];
      CK().stacked('omp-os', {
        labels: osNames.map(n => `macOS ${n}`), horizontal: true, valueTitle: 'Devices',
        datasets: keys.map(k => ({ key: k, label: SOURCES[k][0], color: toolColor(k),
          data: osNames.map(n => ((S[k].os || []).find(r => r.name === n) || {}).devices || 0) })),
      });
    },
    launcher(el, d) {
      const old = (d.sources || {}).macandreas || {}, servers = d.servers || {};
      const plat = servers.by_platform || {};
      el.innerHTML = `<div class="ax-grid">
          ${section('Time on each window', 'Minutes on each window of the open.mp Launcher, over all devices.', chart('omp-windows', Math.max(160, 28 * rows(old.windows, 12).length + 56), 'Minutes on each window'))}
          ${section('Features used', 'How often each was used, from the day summaries.', chart('omp-features', Math.max(160, 28 * rows(old.features, 12).length + 56), 'Features used'))}
        </div>
        ${section('Servers by platform', 'The servers each Server Launcher device runs, by platform (its newest day summary).', chart('omp-platforms', Math.max(120, 34 * Object.keys(plat).length + 56), 'Servers by platform'))}`;
      const one = { colors: KP().neutral, horizontal: true };
      CK().bar('omp-windows', { ...one, labels: rows(old.windows, 12).map(r => words(r.name)), values: rows(old.windows, 12).map(r => r.minutes), valueTitle: 'Minutes' });
      CK().bar('omp-features', { ...one, labels: rows(old.features, 12).map(r => words(r.name)), values: rows(old.features, 12).map(r => r.count), valueTitle: 'Times used' });
      CK().bar('omp-platforms', { ...one, labels: Object.keys(plat).map(k => ({ macos: 'macOS', windows: 'Windows', linux: 'Linux' }[k] || words(k))), values: Object.values(plat), valueTitle: 'Servers' });
    },
  };
  const toolsTabs = toolsRoot ? tabbed(toolsRoot, 'tools', 'tools-panels', toolsDrawers) : null;

  // ── start ──────────────────────────────────────────────────────────────────
  Promise.all([load('data/app-analytics.json'), load('data/omp-analytics.json')]).then(([a, omp]) => {
    app = a;
    if (appTabs) {
      if (a) appTabs.setData(a, picked ? 'macs' : null); else appTabs.fail('The MacAndreas totals could not be loaded. Try again in a moment.');
    }
    if (toolsTabs) {
      if (omp) { tools = omp; toolsTabs.setData(omp); } else toolsTabs.fail('The open.mp tools’ totals could not be loaded. Try again in a moment.');
    }
    const count = document.getElementById('home-macs-count');
    if (count && a && a.usage) count.textContent = fmt(a.usage.installs);
  });
  // The mode, the colours or the time zone changed (Settings): both panes
  // drawn again as they stand.
  let tools = null;
  const again = () => { if (app && appTabs) appTabs.update(app); if (tools && toolsTabs) toolsTabs.update(tools); };
  document.addEventListener('ma:theme', again);
  document.addEventListener('ma:timezone', again);

  // Read again every hour while the page is open (the data job runs hourly):
  // newer numbers drawn in place.
  setInterval(async () => {
    const [a, omp] = await Promise.all([load('data/app-analytics.json'), load('data/omp-analytics.json')]);
    if (a && appTabs && (!app || a.generated_at !== app.generated_at)) { app = a; appTabs.update(a); }
    if (omp && toolsTabs) { tools = omp; toolsTabs.update(omp); }
  }, 60 * 60 * 1000);
})();
