// The pieces every Analytics pane is written with (window.MAUI): a row of
// plain numbers, a titled part with its controls on the title's line, a
// sortable table, a share drawn as a rule, a heat table, a two-way switch.
// theme.css styles them (the .ax- classes). benchmarks.js and servers.js
// build their HTML from these, then call fill(el) once it is in the page.
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const has = (n) => n !== null && n !== undefined && n !== '' && Number.isFinite(+n);
  const fmt = (n, d = 0) => (has(n) ? (+n).toLocaleString(undefined, { maximumFractionDigits: d }) : '—');
  const pct = (r) => (has(r) ? `${Math.round(r * 1000) / 10}%` : '—');

  // A row of plain numbers: [value, what it is, a line under it].
  const stats = (items) => `<dl class="ax-stats" data-n="${items.length}">${items.map(([value, label, caption]) =>
    `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd>${caption ? `<p>${esc(caption)}</p>` : ''}</div>`).join('')}</dl>`;
  // A titled part: a plain heading, its controls at the right of the same
  // line (a switch, a search box, its table's "Show all"), a line saying what
  // it answers, its body.
  const section = (title, note, body, controls = '') =>
    `<section class="ax-sec"><div class="ax-head"><h4>${esc(title)}</h4><div class="ax-ctl">${controls}</div></div>${note ? `<p class="ax-note">${note}</p>` : ''}${body}</section>`;
  const emptyLine = (text) => `<p class="ax-empty">${esc(text)}</p>`;
  const chart = (id, h, label) => `<div class="chart-panel ax-chart"><div class="canvas-wrap" style="height:${h}px"><canvas id="${id}" role="img" aria-label="${esc(label)}"></canvas></div></div>`;
  // A share drawn as a rule (0 to 1).
  const bar = (share) => `<span class="ax-bar" aria-hidden="true"><i style="width:${has(share) ? Math.max(0, Math.min(100, share * 100)).toFixed(1) : 0}%"></i></span>`;
  // A switch between a few views of one thing: [[value, label], …]. The same
  // everywhere (Servers / Players): data-seg names what it switches.
  const seg = (name, options, value, label) => `<span class="seg" role="group" aria-label="${esc(label || name)}" data-seg="${esc(name)}">${options.map(([v, l]) =>
    `<button type="button" data-v="${esc(v)}" aria-pressed="${String(v) === String(value)}">${esc(l)}</button>`).join('')}</span>`;
  const search = (placeholder, label) => `<input type="search" class="dash-input ax-search" placeholder="${esc(placeholder)}" aria-label="${esc(label || placeholder)}" autocomplete="off" spellcheck="false">`;

  // Tables. A column: { k, t, num, r(row), tip, cls }: its key (sorted by),
  // its title, right-aligned figures, its cell, what its title means. A table
  // is written as a placeholder and filled by fill(el): sorted by a header
  // (again: the other way), by pointer or keyboard. opts:
  //   sortKey, desc   how it starts
  //   limit           the first rows, and a "Show all" button on the title's line
  //   search(row)     the text a row is found by (with a search box in the part's controls)
  //   rowAttrs(row), label, empty
  // (cls ax-opt: a column left out where the table is as narrow as a phone)
  const classOf = (c) => (c.num || c.cls ? ` class="${[c.num ? 'num' : '', c.cls || ''].join(' ').trim()}"` : '');
  const jobs = new Map();
  let seq = 0;
  function table(cols, list, opts = {}) {
    if (!list || !list.length) return emptyLine(opts.empty || 'Nothing has been reported yet.');
    const id = `t${++seq}`;
    jobs.set(id, { cols, list, opts });
    return `<div class="ax-tw" data-t="${id}"><div class="ax-scroll" tabindex="0" role="region" aria-label="${esc(opts.label || 'Table')}"><table class="ax-table"></table></div></div>`;
  }
  function fill(el) {
    el.querySelectorAll('.ax-tw[data-t]').forEach((tw) => {
      const job = jobs.get(tw.dataset.t);
      jobs.delete(tw.dataset.t);
      tw.removeAttribute('data-t');
      if (!job) return;
      const { cols, list, opts } = job, tableEl = tw.querySelector('table');
      const ctl = tw.closest('.ax-sec')?.querySelector('.ax-head .ax-ctl');
      const box = opts.search && ctl ? ctl.querySelector('.ax-search') : null;
      let key = opts.sortKey ?? null, down = opts.desc ?? true, all = !opts.limit, more = null, query = '';
      const val = (r, k) => { const v = r[k]; return has(v) ? +v : (v == null || v === '' ? null : String(v).toLowerCase()); };
      const draw = () => {
        const found = query ? list.filter(r => opts.search(r).toLowerCase().includes(query)) : list;
        const sorted = key == null ? [...found] : [...found].sort((a, b) => {
          const x = val(a, key), y = val(b, key);
          if (x === y) return 0;
          if (x == null) return 1;
          if (y == null) return -1;
          if (typeof x !== typeof y) return typeof x === 'number' ? -1 : 1;
          return (x < y ? -1 : 1) * (down ? -1 : 1);
        });
        const shown = all ? sorted : sorted.slice(0, opts.limit);
        tableEl.innerHTML = `<thead><tr>${cols.map((c) => {
          const cls = classOf(c);
          if (!c.t) return `<th${cls} aria-hidden="true"></th>`;
          if (c.k == null) return `<th${cls} scope="col">${esc(c.t)}</th>`;
          const sort = c.k === key ? ` aria-sort="${down ? 'descending' : 'ascending'}"` : '';
          return `<th${cls} scope="col"${sort}><button type="button" data-k="${esc(c.k)}"${c.tip ? ` title="${esc(c.tip)}"` : ''}>${esc(c.t)}</button></th>`;
        }).join('')}</tr></thead><tbody>${shown.map(r => `<tr ${opts.rowAttrs ? opts.rowAttrs(r) : ''}>${cols.map((c) =>
          `<td${classOf(c)}>${c.r ? c.r(r) : esc(r[c.k] ?? '—')}</td>`).join('')}</tr>`).join('')
          || `<tr><td colspan="${cols.length}" class="ax-none">Nothing matches “${esc(query)}”.</td></tr>`}</tbody>`;
        if (opts.limit && (found.length > opts.limit || more)) {
          if (!more) {
            more = document.createElement('button'); more.type = 'button'; more.className = 'ax-more';
            (ctl || tw).appendChild(more);
            more.onclick = () => { all = !all; draw(); };
          }
          more.hidden = found.length <= opts.limit;
          more.textContent = all ? `Show the first ${opts.limit}` : `Show all ${fmt(found.length)}`;
        }
      };
      tableEl.addEventListener('click', (e) => {
        const b = e.target.closest('th button[data-k]');
        if (!b) return;
        if (b.dataset.k === key) down = !down; else { key = b.dataset.k; down = true; }
        draw();
        tableEl.querySelector(`th button[data-k="${CSS.escape(key)}"]`)?.focus();
      });
      if (box) box.addEventListener('input', () => { query = box.value.trim().toLowerCase(); draw(); });
      draw();
    });
  }

  // A heat table: rows by columns, each cell a figure on a ground that deepens
  // with it (the darkest is the largest cell). rows and cols are labels;
  // value(r, c) the figure; totals at the right.
  // opts: byRow (each row against its own largest), plain(i) (a row with no
  // ground), format(v, i), last(i) (the last column's cell, else the row's sum).
  function heat(corner, rows, cols, value, { label, total = 'All', byRow, plain, format, last } = {}) {
    const top = (i) => Math.max(0, ...cols.map((c, j) => +value(i, j) || 0));
    const max = Math.max(0, ...rows.map((r, i) => (plain && plain(i) ? 0 : top(i))));
    const cell = (v, i, most) => (plain && plain(i) ? `<td class="num ax-dim">${v ? (format ? format(v, i) : fmt(v)) : '–'}</td>`
      : `<td class="num ax-heat" style="--h:${most ? Math.round(Math.sqrt((+v || 0) / most) * 100) : 0}%">${v ? (format ? format(v, i) : fmt(v)) : '<span class="ax-dash">–</span>'}</td>`);
    return `<div class="ax-tw"><div class="ax-scroll" tabindex="0" role="region" aria-label="${esc(label || corner)}"><table class="ax-table ax-heat-table">
      <thead><tr><th scope="col">${esc(corner)}</th>${cols.map(c => `<th scope="col" class="num">${esc(c)}</th>`).join('')}<th scope="col" class="num">${esc(total)}</th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr><th scope="row">${esc(r)}</th>${cols.map((c, j) => cell(value(i, j), i, byRow ? top(i) : max)).join('')}<td class="num">${last ? last(i) : fmt(cols.reduce((a, c, j) => a + (+value(i, j) || 0), 0))}</td></tr>`).join('')}</tbody></table></div></div>`;
  }

  window.MAUI = { esc, has, fmt, pct, stats, section, emptyLine, chart, bar, seg, search, table, fill, heat };
})();
