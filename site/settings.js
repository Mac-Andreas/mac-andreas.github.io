// Settings: a window opened from the gear in the bar, with a sidebar of
// sections like a desktop settings app.
//   Preferences    Appearance (mode: system, light or dark; colours: the site's
//                  own or six of your own per mode), Language (English spelling
//                  by region), Links (a notice before another website opens)
//   Accessibility  Basic (one-tap presets) and Advanced (every value typed or
//                  stepped): text, colour, reading and navigation, motion
//   Date and time  how times are shown: a 12-hour or 24-hour clock, in GMT as
//                  recorded, the visitor's own zone, or any zone from a list
// Everything is saved on the device (localStorage) and applied before first
// paint by the small script in index.html's head. Nothing is sent anywhere.
//
// Others hear of a change through events on document: 'ma:theme' (the mode or
// the colours), 'ma:timezone' (the zone or the clock), 'a11ychange'.

// Site preferences, saved in localStorage('sitePrefs'):
//   extWarn  ask before following a link to another website (default on)
//   lang     'auto' or an English region
//   tz       'auto' (the visitor's zone), 'UTC' (as recorded) or an IANA name
//   hours    'auto' (the device's clock, else its region's, else 24), '12' or '24'
window.sitePrefs = (() => {
  const KEY = 'sitePrefs';
  const get = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } };
  const set = (patch) => {
    const next = { ...get(), ...patch };
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {}
    return next;
  };
  return { get, set };
})();

// Language: English spelling follows the visitor's region. The site is written
// in British English; US and Canadian visitors get their spelling (colour →
// color, organise → organize). "Automatic" reads the browser's language and
// region, then the time zone; nothing is looked up online.
window.siteLang = (() => {
  const root = document.documentElement;
  const NAMES = { 'en-GB': 'English (UK)', 'en-US': 'English (US)', 'en-CA': 'English (Canada)', 'en-AU': 'English (Australia)', 'en-IN': 'English (India)' };
  const ZONES = [[/^America\/(Toronto|Vancouver|Edmonton|Winnipeg|Halifax|St_Johns|Regina|Montreal)/, 'en-CA'], [/^(America|US|Pacific\/Honolulu)/, 'en-US'],
    [/^Australia\//, 'en-AU'], [/^Asia\/(Kolkata|Calcutta)/, 'en-IN'], [/^Europe\/(London|Dublin)/, 'en-GB']];
  const detect = () => {
    const langs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || '']).map((l) => String(l));
    for (const l of langs) {
      const m = /^en-([A-Za-z]{2})\b/.exec(l);
      if (m) { const tag = `en-${m[1].toUpperCase()}`; return NAMES[tag] ? tag : (/^(US|PH|PR|LR)$/.test(m[1].toUpperCase()) ? 'en-US' : 'en-GB'); }
    }
    let tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch {}
    for (const [re, tag] of ZONES) if (re.test(tz)) return tag;
    return 'en-GB';
  };
  const chosen = () => { const v = (window.sitePrefs.get().lang || 'auto'); return v === 'auto' || NAMES[v] ? v : 'auto'; };
  const resolved = () => (chosen() === 'auto' ? detect() : chosen());

  // ── British → American spelling ──
  const NOT_ISE = new Set(('rise arise arises arising raise raised raises raising praise praised appraise wise otherwise likewise clockwise pairwise noise poise promise promised promises ' +
    'premise premises compromise compromised surprise surprised surprises surprising expertise exercise exercised exercises enterprise enterprises advertise advertised advertising ' +
    'supervise supervised supervises supervising unsupervised supervisor revise revised revising devise devised advise advised advises advising televise improvise despise disguise ' +
    'comprise comprised comprises comprising chastise excise incise demise treatise precise concise merchandise franchise cruise paradise vise anise mortise expertise ' +
    'adviser advisers advisory' ).split(' '));
  // every form of those words: despised, revises, improvising, supervisors …
  [...NOT_ISE].filter((w) => w.endsWith('ise')).forEach((w) => ['d', 's', 'r', 'rs'].forEach((x) => NOT_ISE.add(w + x)) || NOT_ISE.add(w.slice(0, -1) + 'ing'));
  const OUR = /\b(colo|labo|behavio|favo|hono|neighbo|rumo|humo|flavo|harbo|vapo|endeavo|savo|vigo|rigo|armo|odo|parlo|valo|clamo|tumo)ur(s|ed|ing|ful|fully|ite|ites|able|ably|al|ally|er|ers|hood|hoods|less|ly)?\b/gi;
  const ISE = /\b([A-Za-z]{2,}?)(is)(e|ed|es|ing|ation|ations|er|ers)\b/g;
  const LYSE = /\b(ana|para|cata|dia)ly(s)(e|ed|ing)\b/gi; // not "analyses": the plural noun is the same in the US
  const LL = /\b(model|label|travel|cancel|signal|fuel|level|counsel|channel|total|tunnel|marshal|pedal|rival|dial)l(ed|ing|er|ers|or|ors)\b/gi;
  const RE = /\b(cent|theat|met|lit|fib|calib|somb|spect|lust)re(s|d)?\b/gi;
  const WORDS = { catalogue: 'catalog', catalogues: 'catalogs', defence: 'defense', offence: 'offense', licence: 'license', licences: 'licenses', grey: 'gray', ageing: 'aging',
    judgement: 'judgment', enrolment: 'enrollment', fulfil: 'fulfill', fulfilment: 'fulfillment', skilful: 'skillful', instalment: 'installment', whilst: 'while', learnt: 'learned',
    amongst: 'among', marvellous: 'marvelous', jewellery: 'jewelry', aluminium: 'aluminum', programme: 'program', programmes: 'programs' };
  const WORD_RE = new RegExp(`\\b(${Object.keys(WORDS).join('|')})\\b`, 'gi');
  const keepCase = (orig, repl) => (orig === orig.toUpperCase() && orig.length > 1 ? repl.toUpperCase()
    : orig[0] === orig[0].toUpperCase() ? repl[0].toUpperCase() + repl.slice(1) : repl);
  const toIze = (t) => t
    .replace(ISE, (w, stem, is, end) => (NOT_ISE.has(w.toLowerCase()) || /^(ra|wi|no|po|pr|vi|ex)$/i.test(stem) ? w : stem + (is[0] === 'I' ? 'IZ' : 'iz') + end))
    .replace(LYSE, (w, a, s2, end) => `${a}ly${s2 === 'S' ? 'Z' : 'z'}${end}`);
  const toUS = (t) => toIze(t)
    .replace(OUR, (w, a, b) => `${a}${w[a.length] === 'U' ? 'R' : 'r'}${b || ''}`)
    .replace(LL, (w, a, b) => a + b)
    .replace(RE, (w, a, b) => `${a}${w.slice(a.length, a.length + 2) === 'RE' ? 'ER' : 'er'}${b === 'd' || b === 'D' ? (b === 'D' ? 'ED' : 'ed') : (b || '')}`)
    .replace(WORD_RE, (w) => keepCase(w, WORDS[w.toLowerCase()]));
  const RULES = { 'en-US': toUS, 'en-CA': toIze };

  const SKIP = 'script,style,noscript,code,pre,kbd,samp,textarea,input,select,svg,[translate="no"],.notranslate,canvas,.mac-code,.ax-code,.site-brand,.set-window';
  const ATTRS = ['title', 'aria-label', 'placeholder', 'alt'];
  const origText = new Map(); // text node → original British text
  const origAttr = new Map(); // element → { attr: original }
  let rule = null;
  const doText = (n) => {
    if (!n.parentElement || n.parentElement.closest(SKIP)) return;
    const base = origText.has(n) ? origText.get(n) : n.nodeValue;
    if (!/[a-z]{4}/i.test(base)) return;
    const next = rule ? rule(base) : base;
    if (next !== n.nodeValue) { if (!origText.has(n)) origText.set(n, n.nodeValue); n.nodeValue = next; }
  };
  const doAttrs = (el) => {
    if (el.closest(SKIP)) return;
    ATTRS.forEach((a) => {
      if (!el.hasAttribute(a)) return;
      const store = origAttr.get(el) || {};
      const base = a in store ? store[a] : el.getAttribute(a);
      const next = rule ? rule(base) : base;
      if (next !== el.getAttribute(a)) { if (!(a in store)) { store[a] = el.getAttribute(a); origAttr.set(el, store); } el.setAttribute(a, next); }
    });
  };
  const walk = (node) => {
    if (node.nodeType === 3) return doText(node);
    if (node.nodeType !== 1 || node.matches(SKIP)) return;
    doAttrs(node);
    const tw = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: (n) => (n.nodeType === 1 && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = tw.nextNode(); n; n = tw.nextNode()) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
  };
  let titleOrig = null;
  const apply = () => {
    const tag = resolved();
    root.lang = tag;
    rule = RULES[tag] || null;
    if (!rule && !origText.size && !origAttr.size) return tag; // British text, nothing changed yet
    walk(document.body);
    if (titleOrig === null) titleOrig = document.title;
    document.title = rule ? rule(titleOrig) : titleOrig;
    return tag;
  };
  // New content (cards, panels, the desktop) follows the same spelling
  const pending = new Set();
  let queued = false;
  const mo = new MutationObserver((list) => {
    if (!rule) return;
    list.forEach((m) => m.addedNodes.forEach((n) => pending.add(n)));
    if (!queued && pending.size) {
      queued = true;
      requestAnimationFrame(() => { queued = false; const nodes = [...pending]; pending.clear(); nodes.forEach((n) => { if (n.isConnected) walk(n); }); });
    }
  });
  const start = () => { apply(); mo.observe(document.body, { childList: true, subtree: true }); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  const choose = (v) => { window.sitePrefs.set({ lang: v }); return apply(); };
  return { NAMES, detect, chosen, resolved, choose, apply };
})();

// Mode: system, light or dark. <html data-theme> is set for light or dark and
// left off for system (theme.css then follows the device).
window.siteTheme = (() => {
  const root = document.documentElement;
  const KEY = 'themeMode';
  const prefersLight = window.matchMedia('(prefers-color-scheme: light)');
  let mode = 'system';
  try { const m = localStorage.getItem(KEY); if (m === 'light' || m === 'dark') mode = m; } catch {}
  const now = () => (mode === 'system' ? (prefersLight.matches ? 'light' : 'dark') : mode);
  const tell = () => document.dispatchEvent(new CustomEvent('ma:theme', { detail: { mode: now() } }));
  const choose = (m) => {
    mode = m === 'light' || m === 'dark' ? m : 'system';
    if (mode === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', mode);
    try { if (mode === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, mode); } catch {}
    tell();
  };
  prefersLight.addEventListener('change', () => { if (mode === 'system') tell(); });
  return { choose, now, chosen: () => mode, prefersLight };
})();

// Colours: the site's own, or "Custom": six colours a mode, everything else
// worked out from them. Saved in localStorage('paletteCustom') and switched on
// by <html data-palette="custom">; the head script writes the same rules
// before first paint. High contrast wins over it.
window.sitePalette = (() => {
  const root = document.documentElement;
  const KEY = 'palette', CUSTOM_KEY = 'paletteCustom';
  const HEX = /^#[0-9a-f]{6}$/i;
  const FIELDS = ['primary', 'secondary', 'bg', 'surface', 'text', 'border'];
  // The site's own six, a mode (theme.css has the same values).
  const SITE = {
    dark:  { primary: '#e8721c', secondary: '#8faa48', bg: '#111310', surface: '#151813', text: '#ede3c8', border: '#323329' },
    light: { primary: '#c2540a', secondary: '#5f7f26', bg: '#f4eedd', surface: '#efe8d4', text: '#1c1e19', border: '#d1ccbd' },
  };
  // WCAG contrast between two colours.
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const valid = (c) => c && ['dark', 'light'].every((m) => c[m] && FIELDS.every((f) => HEX.test(c[m][f])));
  const get = () => { try { const c = JSON.parse(localStorage.getItem(CUSTOM_KEY) || 'null'); return valid(c) ? c : null; } catch { return null; } };
  const seed = () => JSON.parse(JSON.stringify(SITE));
  // The tokens six colours make (the same sums as the head script's).
  const vars = (s) => `--accent:${s.primary};--ember:${s.primary};--green:${s.secondary};--bg:${s.bg};--bg-2:${s.surface};--ink:${s.text};--text:${s.text};--ink-strong:${s.text};--line:${s.border};--border:${s.border};`;
  const css = (c) => {
    const on = ':root:root[data-palette="custom"]:not([data-contrast="high"])';
    return `${on}{${vars(c.dark)}}${on}[data-theme="light"]{${vars(c.light)}}@media (prefers-color-scheme: light){${on}:not([data-theme]){${vars(c.light)}}}`;
  };
  const paint = () => {
    const c = get();
    let st = document.getElementById('palette-vars');
    if (!c) { if (st) st.remove(); return; }
    if (!st) { st = document.createElement('style'); st.id = 'palette-vars'; document.head.appendChild(st); }
    st.textContent = css(c);
  };
  const current = () => (root.getAttribute('data-palette') === 'custom' && get() ? 'custom' : 'site');
  const choose = (id) => {
    const next = id === 'custom' && get() ? 'custom' : 'site';
    if (next === 'custom') root.setAttribute('data-palette', 'custom'); else root.removeAttribute('data-palette');
    try { if (next === 'custom') localStorage.setItem(KEY, 'custom'); else localStorage.removeItem(KEY); } catch {}
    paint();
    document.dispatchEvent(new CustomEvent('ma:theme', { detail: { mode: window.siteTheme.now() } }));
  };
  const save = (c) => { if (!valid(c)) return; try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(c)); } catch {} choose('custom'); };
  const clear = () => { try { localStorage.removeItem(CUSTOM_KEY); } catch {} choose('site'); };
  paint();
  return { FIELDS, SITE, get, seed, save, clear, current, choose, ratio };
})();

// The clock: 12-hour or 24-hour. 'auto' asks, in this order,
//   the device   the clock the browser's own language setting uses. A language
//                with no country ("en") says nothing about the clock: skipped
//   the region   the country of any of the browser's languages, else of its
//                time zone, against the countries that use a 12-hour clock
//   else         24-hour
window.siteHours = (() => {
  // Countries whose everyday clock is 12-hour (Unicode CLDR's preferred hour).
  const TWELVE = new Set(('US CA AU NZ IN PK BD NP PH MY SG HK TW KR EG SA AE JO KW QA OM YE BH IQ SY LB PS LY SD DZ MR SO DJ ER ET ' +
    'CO VE PA PR DO JM TT BS BB BM BZ GY AG DM GD KN LC VC KY VG VI TC AI MS GU AS MP UM FM MH PW FJ PG SB TO VU WS KI TV NR ' +
    'GR CY AL ZM MW ZW NA BW SZ LS GM GH LR SL SS KH BT LK').split(' '));
  // The country of a time zone, where its clock differs from its neighbours'.
  const PLACE = [[/^America\/(New_York|Detroit|Chicago|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Nome|Adak|Menominee|Indiana|Kentucky|North_Dakota)/, 'US'], [/^(US\/|Pacific\/Honolulu)/, 'US'],
    [/^(Canada\/|America\/(Toronto|Vancouver|Edmonton|Winnipeg|Halifax|St_Johns|Regina|Moncton|Whitehorse|Yellowknife|Iqaluit))/, 'CA'],
    [/^America\/(Bogota|Caracas|Panama|Puerto_Rico|Santo_Domingo|Jamaica|Port_of_Spain|Nassau|Barbados|Belize|Guyana)/, 'CO'], [/^Australia\//, 'AU'], [/^Pacific\/(Auckland|Chatham|Fiji|Guam)/, 'NZ'],
    [/^Asia\/(Kolkata|Calcutta)/, 'IN'], [/^Asia\/(Karachi|Dhaka|Kathmandu|Manila|Kuala_Lumpur|Singapore|Hong_Kong|Taipei|Seoul|Riyadh|Dubai|Amman|Kuwait|Qatar|Muscat|Bahrain|Baghdad|Damascus|Beirut|Colombo|Phnom_Penh)/, 'PK'],
    [/^Africa\/(Cairo|Tripoli|Khartoum|Algiers|Addis_Ababa|Accra|Lusaka|Harare)/, 'EG'], [/^(Europe\/(Athens|Tirane)|Asia\/Nicosia)/, 'GR']];
  const languages = () => (navigator.languages && navigator.languages.length ? [...navigator.languages] : [navigator.language || '']).map(String);
  const countryOf = (tag) => { const m = /-([A-Za-z]{2})\b/.exec(tag); return m ? m[1].toUpperCase() : ''; };
  // { hours: 12 or 24, from: 'device', 'region' or '' }
  const detect = () => {
    try {
      const o = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions();
      const own = navigator.language || o.locale || '';
      if ((countryOf(own) || !/^en\b/i.test(own)) && (o.hourCycle || typeof o.hour12 === 'boolean')) return { hours: o.hourCycle ? (/^h1[12]$/.test(o.hourCycle) ? 12 : 24) : (o.hour12 ? 12 : 24), from: 'device' };
    } catch {}
    const said = languages().map(countryOf).find(Boolean);
    if (said) return { hours: TWELVE.has(said) ? 12 : 24, from: 'region' };
    const zone = window.siteZone ? window.siteZone.detected : '';
    const place = zone && PLACE.find(([re]) => re.test(zone));
    if (place) return { hours: 12, from: 'region' };
    return { hours: 24, from: zone ? 'region' : '' };
  };
  const chosen = () => { const v = String(window.sitePrefs.get().hours || 'auto'); return v === '12' || v === '24' ? v : 'auto'; };
  const resolved = () => (chosen() === 'auto' ? detect().hours : +chosen());
  const choose = (v) => { window.sitePrefs.set({ hours: String(v) === '12' || String(v) === '24' ? String(v) : 'auto' }); window.siteZone.apply(); };
  return { detect, chosen, resolved, choose };
})();

// Time zone: the data is recorded in GMT; this is only how times are shown.
// 'auto' is the visitor's own zone (from the browser), 'UTC' is as recorded.
window.siteZone = (() => {
  const detected = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } })();
  const FALLBACK = ['UTC', 'Europe/London', 'Europe/Dublin', 'Europe/Lisbon', 'Europe/Madrid', 'Europe/Paris', 'Europe/Berlin', 'Europe/Rome', 'Europe/Amsterdam',
    'Europe/Stockholm', 'Europe/Warsaw', 'Europe/Bucharest', 'Europe/Athens', 'Europe/Istanbul', 'Europe/Kyiv', 'Europe/Moscow', 'Africa/Cairo', 'Africa/Lagos',
    'Africa/Johannesburg', 'Africa/Nairobi', 'Asia/Dubai', 'Asia/Tehran', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Dhaka', 'Asia/Bangkok', 'Asia/Jakarta',
    'Asia/Singapore', 'Asia/Manila', 'Asia/Hong_Kong', 'Asia/Shanghai', 'Asia/Seoul', 'Asia/Tokyo', 'Australia/Perth', 'Australia/Adelaide', 'Australia/Sydney',
    'Pacific/Auckland', 'Pacific/Honolulu', 'America/Anchorage', 'America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York', 'America/Toronto',
    'America/Halifax', 'America/Mexico_City', 'America/Bogota', 'America/Lima', 'America/Santiago', 'America/Sao_Paulo', 'America/Argentina/Buenos_Aires'];
  const list = () => { try { const all = Intl.supportedValuesOf('timeZone'); return all && all.length ? ['UTC', ...all.filter((z) => z !== 'UTC')] : FALLBACK; } catch { return FALLBACK; } };
  const ok = (z) => { try { new Intl.DateTimeFormat('en-GB', { timeZone: z }); return true; } catch { return false; } };
  const chosen = () => { const v = window.sitePrefs.get().tz; return v === 'UTC' || (v && v !== 'auto' && ok(v)) ? v : 'auto'; };
  // The IANA name in use: the choice, else the visitor's, else GMT.
  const resolved = () => { const c = chosen(); return c === 'auto' ? (detected && ok(detected) ? detected : 'UTC') : c; };
  // "GMT+5:30", "GMT": a zone's offset now.
  const offset = (z, at = Date.now()) => {
    try {
      const p = {};
      for (const x of new Intl.DateTimeFormat('en-GB', { timeZone: z, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(at)) p[x.type] = +x.value;
      const min = Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute) - Math.floor(at / 60000) * 60000) / 60000), a = Math.abs(min);
      return min ? `GMT${min > 0 ? '+' : '−'}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, '0')}` : ''}` : 'GMT';
    } catch { return 'GMT'; }
  };
  const name = (z) => (z === 'UTC' ? 'GMT' : z.replace(/_/g, ' '));
  const apply = () => {
    const z = resolved();
    if (window.ChartKit && window.ChartKit.time) { window.ChartKit.time.set(z); window.ChartKit.time.setHours(window.siteHours.resolved()); window.ChartKit.redrawAll(); }
    document.dispatchEvent(new CustomEvent('ma:timezone', { detail: { zone: z } }));
  };
  const choose = (v) => { window.sitePrefs.set({ tz: v === 'UTC' || (v && v !== 'auto' && ok(v)) ? v : 'auto' }); apply(); };
  return { detected, list, ok, chosen, resolved, offset, name, choose, apply };
})();
// (the charts' clock and zone, before anything is drawn or Settings opens:
// this file loads after chart-kit.js)
window.siteZone.apply();

// Leaving-site notice: links to other websites open a short confirmation first.
// "Don't show this again" (or Settings, under Preferences) turns it off on this device.
(() => {
  const dialog = document.createElement('dialog');
  dialog.className = 'leave-dialog';
  dialog.setAttribute('aria-labelledby', 'leaveTitle');
  dialog.setAttribute('aria-describedby', 'leaveDesc');
  dialog.innerHTML =
    '<form method="dialog" class="leave-inner">' +
      '<div class="leave-bar"><span>External link</span><button type="submit" value="cancel" class="leave-x" aria-label="Stay on this site"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
      '<h2 id="leaveTitle">You\'re leaving this site</h2>' +
      '<p id="leaveDesc">This link opens <strong class="leave-host"></strong>, a website Mac-Andreas doesn\'t run. Its own privacy policy and cookies apply there.</p>' +
      '<p class="leave-url"></p>' +
      '<label class="leave-check"><input type="checkbox" class="leave-skip"><span>Don\'t show this again<small>You can turn it back on in Settings, under Preferences.</small></span></label>' +
      '<div class="leave-actions">' +
        '<button type="submit" value="cancel" class="set-btn">Stay here</button>' +
        '<button type="submit" value="go" class="set-btn set-btn-primary leave-go" autofocus>Continue <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><path d="M15 3h6v6M10 14L21 3"/></svg></button>' +
      '</div>' +
    '</form>';
  document.body.appendChild(dialog);
  const hostEl = dialog.querySelector('.leave-host');
  const urlEl = dialog.querySelector('.leave-url');
  const skip = dialog.querySelector('.leave-skip');
  let pending = null;

  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.hasAttribute('download') || dialog.contains(a)) return;
    let url;
    try { url = new URL(a.href, location.href); } catch { return; }
    if (!/^https?:$/.test(url.protocol) || url.origin === location.origin) return;
    if (window.sitePrefs.get().extWarn === false) return;
    if (typeof dialog.showModal !== 'function') return;
    e.preventDefault();
    pending = { href: url.href, newTab: a.target === '_blank' };
    hostEl.textContent = url.hostname.replace(/^www\./, '');
    urlEl.textContent = url.href.length > 120 ? url.href.slice(0, 117) + '…' : url.href;
    skip.checked = false;
    dialog.showModal();
  });
  // Navigate inside the submit (still the user's click), so a new tab isn't blocked
  dialog.querySelector('form').addEventListener('submit', (e) => {
    if (!(e.submitter && e.submitter.value === 'go' && pending)) return;
    if (skip.checked) window.sitePrefs.set({ extWarn: false });
    if (pending.newTab) window.open(pending.href, '_blank', 'noopener,noreferrer');
    else location.href = pending.href;
  });
  dialog.addEventListener('close', () => { pending = null; dialog.returnValue = ''; });
  // Clicking the backdrop counts as "Stay here"
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close('cancel'); });
})();

// The settings window, the accessibility settings behind it, and the gear.
(() => {
  const nav = document.querySelector('.site-nav');
  if (!nav) return;
  const root = document.documentElement;
  const KEY = 'a11y';
  const FONT_FILES = { hyperlegible: 'Atkinson+Hyperlegible:wght@400;700', lexend: 'Lexend:wght@400;500;600' };
  const canSpeak = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
  const finePointer = window.matchMedia('(pointer: fine) and (hover: hover)');

  // Numeric settings (Advanced tab). def = value meaning "off"; start = where
  // stepping begins when unset and there is no meaningful default.
  const NUM = {
    textPct:     { label: 'Text size', unit: '%', min: 75, max: 200, step: 5, def: 100, dp: 1 },
    leading:     { label: 'Line height', unit: '×', min: 1, max: 3, step: 0.1, def: null, start: 1.6, dp: 2, hint: 'auto' },
    letter:      { label: 'Letter spacing', unit: 'em', min: 0, max: 0.5, step: 0.02, def: 0, dp: 2 },
    word:        { label: 'Word spacing', unit: 'em', min: 0, max: 1, step: 0.04, def: 0, dp: 2 },
    cvdStrength: { label: 'Colour-blind correction', unit: '%', min: 0, max: 100, step: 10, def: 100, dp: 0 },
    invertPct:   { label: 'Invert', unit: '%', min: 0, max: 100, step: 10, def: 0, dp: 0 },
    hue:         { label: 'Hue rotation', unit: '°', min: 0, max: 359, step: 15, def: 0, dp: 0 },
    saturation:  { label: 'Saturation', unit: '%', min: 0, max: 200, step: 10, def: 100, dp: 0 },
    contrastPct: { label: 'Contrast', unit: '%', min: 50, max: 200, step: 10, def: 100, dp: 0 },
    brightness:  { label: 'Brightness', unit: '%', min: 50, max: 150, step: 5, def: 100, dp: 0 },
    focusW:      { label: 'Focus ring', unit: 'px', min: 1, max: 8, step: 1, def: null, start: 2, dp: 0, hint: 'auto' },
    cursor:      { label: 'Cursor size', unit: 'px', min: 24, max: 128, step: 8, def: null, start: 32, dp: 0, hint: 'auto', pointerOnly: true },
    guideH:      { label: 'Reading guide height', unit: 'px', min: 8, max: 240, step: 8, def: null, start: 40, dp: 0, hint: 'auto', pointerOnly: true },
    ...(canSpeak ? { speechRate: { label: 'Read-aloud speed', unit: '×', min: 0.5, max: 2, step: 0.1, def: 1, dp: 1 } } : {}),
  };
  // Basic tab: each option is a patch of prefs (null = clear that key)
  const opt = (label, patch) => ({ label, patch });
  const BASIC = [
    { title: 'Text', rows: [
      { label: 'Text size', options: [opt('Default', { textPct: null }), opt('Large', { textPct: 112.5 }), opt('Larger', { textPct: 125 }), opt('Largest', { textPct: 150 })] },
      { label: 'Line height', options: [opt('Default', { leading: null }), opt('Relaxed', { leading: 1.95 }), opt('Loose', { leading: 2.3 })] },
      { label: 'Letter & word spacing', options: [opt('Default', { letter: null, word: null }), opt('Wide', { letter: 0.12, word: 0.16 })] },
      { label: 'Typeface', options: [opt('Default', { font: null, fontCustom: null }), opt('Plain', { font: 'readable', fontCustom: null }), opt('Hyperlegible', { font: 'hyperlegible', fontCustom: null }), opt('Lexend', { font: 'lexend', fontCustom: null })] },
      { label: 'Alignment', options: [opt('Default', { align: null }), opt('Left-aligned', { align: 'left' })] },
    ] },
    { title: 'Colour', rows: [
      { label: 'Colour vision - colour-blind correction', options: [opt('Default', { cvd: null }), opt('Protan', { cvd: 'protan' }), opt('Deutan', { cvd: 'deutan' }), opt('Tritan', { cvd: 'tritan' })] },
      { label: 'Contrast', options: [opt('Default', { contrast: null }), opt('High', { contrast: 'high' })] },
      { label: 'Saturation', options: [opt('Default', { saturation: null }), opt('Low', { saturation: 35 }), opt('Greyscale', { saturation: 0 })] },
      { label: 'Invert colours', options: [opt('Off', { invertPct: null, hue: null }), opt('On', { invertPct: 100, hue: 180 })] },
    ] },
    { title: 'Reading & navigation', rows: [
      { label: 'Links', options: [opt('Default', { links: null }), opt('Underlined', { links: 'underline' }), opt('Highlighted', { links: 'highlight' })] },
      { label: 'Headings', options: [opt('Default', { headings: null }), opt('Outlined', { headings: 'outline' })] },
      { label: 'Images', options: [opt('Show', { images: null }), opt('Hide', { images: 'hide' })] },
      { label: 'Focus ring', options: [opt('Default', { focusW: null }), opt('Bold', { focusW: 3 })] },
      { label: 'Cursor', pointerOnly: true, options: [opt('Default', { cursor: null }), opt('Large', { cursor: 40 }), opt('Larger', { cursor: 56 })] },
      { label: 'Reading guide', pointerOnly: true, options: [opt('Off', { guide: null }), opt('Line', { guide: 'line' }), opt('Mask', { guide: 'mask' })] },
      ...(canSpeak ? [{ label: 'Read aloud - click any text', options: [opt('Off', { speak: null }), opt('On', { speak: 'on' })] }] : []),
    ] },
    { title: 'Motion & scrolling', rows: [
      { label: 'Motion', options: [opt('System', { motion: null }), opt('Reduced', { motion: 'reduce' })] },
    ] },
  ];
  const STRING_KEYS = { font: ['readable', 'hyperlegible', 'lexend'], align: ['left'], contrast: ['high'], cvd: ['protan', 'deutan', 'tritan'], links: ['underline', 'highlight'], headings: ['outline'], images: ['hide'], guide: ['line', 'mask'], speak: ['on'], motion: ['reduce'] };

  // Colour-blind correction (daltonisation): C = I + k·E·(I − S), where S is
  // the Machado et al. (2009) full-severity simulation matrix and E moves the
  // information a viewer can't see into channels they can. Greys are unchanged.
  const CVD_SIM = {
    protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
    tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
  };
  const CVD_SHIFT = {
    protan: [[0, 0, 0], [0.7, 1, 0], [0.7, 0, 1]],
    deutan: [[0, 0, 0], [0.7, 1, 0], [0.7, 0, 1]],
    tritan: [[1, 0, 0.7], [0, 1, 0.7], [0, 0, 0]],
  };
  const cvdMatrix = (type, k) => {
    const S = CVD_SIM[type], E = CVD_SHIFT[type], out = [];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        let ed = 0;
        for (let m = 0; m < 3; m++) ed += E[i][m] * ((m === j ? 1 : 0) - S[m][j]);
        out.push(((i === j ? 1 : 0) + k * ed).toFixed(4));
      }
      out.push('0', '0');
    }
    return out.concat(['0', '0', '0', '1', '0']).join(' ');
  };
  let cvdFilter = null;
  const ensureCvdFilter = () => {
    if (cvdFilter) return cvdFilter;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    svg.innerHTML = '<filter id="a11y-cvd" color-interpolation-filters="linearRGB"><feColorMatrix type="matrix"/></filter>';
    document.body.appendChild(svg);
    cvdFilter = svg.querySelector('feColorMatrix');
    return cvdFilter;
  };
  const LEGACY = { leading: { relaxed: 1.95, loose: 2.3 }, saturation: { low: 35, mono: 0 }, focus: { bold: 3 }, cursor: { large: 40 } };

  const round = (v, dp) => Math.round(v * 10 ** dp) / 10 ** dp;
  const cleanFont = (v) => (typeof v === 'string' ? v.replace(/[^\w \-,'"]/g, '').slice(0, 80).trim() : '');
  const read = () => {
    let p;
    try { p = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { p = {}; }
    // Earlier versions stored named presets; turn them into numbers
    if (typeof p.leading === 'string') p.leading = LEGACY.leading[p.leading];
    if (typeof p.saturation === 'string') p.saturation = LEGACY.saturation[p.saturation];
    if (p.focus) { p.focusW = LEGACY.focus[p.focus]; delete p.focus; }
    if (typeof p.cursor === 'string') p.cursor = LEGACY.cursor[p.cursor];
    if (p.spacing === 'wide') { p.letter = 0.12; p.word = 0.16; }
    delete p.spacing;
    return p;
  };
  let prefs = read();
  const val = (key) => {
    const v = prefs[key];
    if (key in NUM) {
      const c = NUM[key];
      return typeof v === 'number' && v >= c.min && v <= c.max ? v : c.def;
    }
    return v ?? null;
  };
  const setNum = (key, v) => {
    const c = NUM[key];
    if (v === null || v === '' || !Number.isFinite(Number(v))) { delete prefs[key]; return; }
    const n = round(Math.min(c.max, Math.max(c.min, Number(v))), c.dp);
    if (n === c.def) delete prefs[key]; else prefs[key] = n;
  };

  const ensureFont = (font) => {
    const fam = FONT_FILES[font];
    if (!fam || document.querySelector(`link[href*="${fam.split(':')[0]}"]`)) return;
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = `https://fonts.googleapis.com/css2?family=${fam}&display=swap`;
    document.head.appendChild(l);
  };
  const cursorUrl = (px, fill) => {
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${px}' height='${px}' viewBox='0 0 40 40'><path d='M5 3l25 15-10.5 3 6 12.5-5 2.3-6-12.6L7 30z' fill='${fill}' stroke='#ffffff' stroke-width='2' stroke-linejoin='round'/></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${Math.round(px / 8)} ${Math.round(px * 3 / 40)}`;
  };
  const setVar = (attr, prop, value) => {
    if (value === null) { root.removeAttribute(`data-${attr}`); if (prop) root.style.removeProperty(prop); return; }
    root.setAttribute(`data-${attr}`, '');
    if (prop) root.style.setProperty(prop, value);
  };

  const apply = () => {
    Object.entries(STRING_KEYS).forEach(([k, ok]) => {
      if (ok.includes(prefs[k])) root.setAttribute(`data-${k}`, prefs[k]);
      else { delete prefs[k]; root.removeAttribute(`data-${k}`); }
    });
    Object.keys(NUM).forEach((k) => setNum(k, prefs[k] ?? null));

    const pct = val('textPct');
    if (pct === 100) root.style.removeProperty('font-size'); else root.style.fontSize = `${pct}%`;
    setVar('leading', '--a11y-leading', val('leading') === null ? null : String(val('leading')));
    setVar('letter', '--a11y-letter', val('letter') ? `${val('letter')}em` : null);
    setVar('word', '--a11y-word', val('word') ? `${val('word')}em` : null);
    setVar('focus', '--a11y-focus', val('focusW') === null ? null : `${val('focusW')}px`);
    const filters = [];
    if (prefs.cvd && val('cvdStrength') > 0) {
      ensureCvdFilter().setAttribute('values', cvdMatrix(prefs.cvd, val('cvdStrength') / 100));
      filters.push('url(#a11y-cvd)');
    }
    if (val('invertPct') > 0) filters.push(`invert(${val('invertPct')}%)`);
    if (val('hue') > 0) filters.push(`hue-rotate(${val('hue')}deg)`);
    if (val('saturation') !== 100) filters.push(`saturate(${val('saturation')}%)`);
    if (val('contrastPct') !== 100) filters.push(`contrast(${val('contrastPct')}%)`);
    if (val('brightness') !== 100) filters.push(`brightness(${val('brightness')}%)`);
    if (filters.length) root.style.filter = filters.join(' '); else root.style.removeProperty('filter');
    const cur = val('cursor');
    if (cur === null) { setVar('cursor', null, null); root.style.removeProperty('--a11y-cursor'); root.style.removeProperty('--a11y-cursor-hit'); }
    else {
      setVar('cursor', '--a11y-cursor', `${cursorUrl(cur, '#101014')}, auto`);
      root.style.setProperty('--a11y-cursor-hit', `${cursorUrl(cur, '#d6153f')}, pointer`);
    }
    const gh = val('guideH');
    if (gh === null) root.style.removeProperty('--a11y-guide-h'); else root.style.setProperty('--a11y-guide-h', `${gh}px`);

    const custom = cleanFont(prefs.fontCustom);
    if (custom) {
      prefs.fontCustom = custom;
      root.setAttribute('data-font', 'custom');
      ['--font-body', '--font-display', '--font-mono'].forEach((p) => root.style.setProperty(p, `${custom}, Inter, sans-serif`));
    } else {
      delete prefs.fontCustom;
      ['--font-body', '--font-display', '--font-mono'].forEach((p) => root.style.removeProperty(p));
      ensureFont(prefs.font);
    }
    if (prefs.speak !== 'on') stopSpeaking();
    try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch {}
    document.dispatchEvent(new CustomEvent('a11ychange'));
  };

  // ── The gear in the bar ───────────────────────────────────────────
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'set-toggle';
  btn.id = 'settingsToggle';
  btn.setAttribute('aria-label', 'Settings');
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-controls', 'settingsWindow');
  btn.setAttribute('aria-haspopup', 'dialog');
  // Gear: Lucide "settings" (ISC licence)
  btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>';
  (nav.querySelector('.site-nav-links') || nav).appendChild(btn);

  // ── Window markup ─────────────────────────────────────────────────
  let rowId = 0;
  const basicRow = (r) => {
    const name = `a11y-b${rowId++}`;
    r.name = name;
    return `<fieldset class="a11y-row"${r.pointerOnly ? ' data-pointer-only' : ''}${r.rulerOnly ? ' data-ruler-only' : ''}><legend>${r.label}</legend><div class="a11y-seg">` +
      r.options.map((o, i) => `<label><input type="radio" name="${name}" value="${i}"><span>${o.label}</span></label>`).join('') +
      '</div></fieldset>';
  };
  const advRow = (key) => {
    const c = NUM[key];
    return `<div class="a11y-adv-row" data-num="${key}"${c.pointerOnly ? ' data-pointer-only' : ''}>` +
      `<label for="a11y-n-${key}">${c.label}<small>${c.min}–${c.max}${c.unit === '×' ? '×' : ' ' + c.unit}</small></label>` +
      '<div class="a11y-num">' +
        `<button type="button" data-dir="-1" aria-label="Decrease ${c.label.toLowerCase()}">−</button>` +
        `<span class="a11y-num-field"><input type="number" id="a11y-n-${key}" min="${c.min}" max="${c.max}" step="any" inputmode="decimal"${c.hint ? ` placeholder="${c.hint}"` : ''}><span aria-hidden="true">${c.unit}</span></span>` +
        `<button type="button" data-dir="1" aria-label="Increase ${c.label.toLowerCase()}">+</button>` +
      '</div></div>';
  };
  const ADV_GROUPS = [
    ['Text', ['textPct', 'leading', 'letter', 'word']],
    ['Colour', ['cvdStrength', 'invertPct', 'hue', 'saturation', 'contrastPct', 'brightness']],
    ['Reading & navigation', ['focusW', 'cursor', 'guideH', 'speechRate']],
  ];
  const THEME_OPTIONS = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];
  const THEME_NAMES = { light: 'Light', dark: 'Dark' };
  // Customise: the six colours a palette is built from
  const CUSTOM_ROWS = [
    ['primary', 'Accent', 'Links, the chosen tab, focus'], ['secondary', 'Second colour', 'Rises, the live dot'],
    ['bg', 'Background', 'The page'], ['surface', 'Surface', 'Menus and raised parts'],
    ['text', 'Text', 'Headings and body'], ['border', 'Lines', 'Rules between cells'],
  ];
  const customRow = ([k, label, hint]) =>
    `<div class="cus-row"><input type="color" id="cus-${k}" data-custom="${k}"><label for="cus-${k}">${label}<small>${hint}</small></label>` +
    `<input type="text" class="a11y-text-input cus-hex" data-custom="${k}" aria-label="${label}: hex code" maxlength="7" autocomplete="off" spellcheck="false"></div>`;
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const palOption = (id, name, swatches) =>
    `<label class="pal-opt"><input type="radio" name="set-palette" value="${id}"><span class="pal-swatches" aria-hidden="true">${swatches.map((c) => `<i style="background:${c}"></i>`).join('')}</span><span class="pal-name">${name}</span></label>`;
  // Settings window: a sidebar of sections (like a desktop settings app);
  // each section has top tabs, and Accessibility's tabs have sub-tabs.
  const SIDE_ICON = {
    prefs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4"/></svg>',
    a11y: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="7.2" r="1.3" fill="currentColor" stroke="none"/><path d="M7.5 10.2l4.5 1.1 4.5-1.1M12 11.3v3.2M12 14.5l-2.4 3.7M12 14.5l2.4 3.7"/></svg>',
  };
  const sideBtn = (id, pane, icon, label, hint) =>
    `<button type="button" class="set-side-btn" role="tab" id="${id}" aria-controls="${pane}">${icon}<span><b>${label}</b><small>${hint}</small></span></button>`;
  const tabBar = (cls, label, tabs) =>
    `<div class="a11y-tabs ${cls}" role="tablist" aria-label="${label}">` +
    tabs.map(([id, pane, text]) => `<button type="button" class="a11y-tab" role="tab" id="${id}" aria-controls="${pane}">${text}</button>`).join('') + '</div>';
  const pane = (id, tab, html) => `<div class="a11y-tabpanel" role="tabpanel" id="${id}" aria-labelledby="${tab}">${html}</div>`;
  const SHORT = { 'Reading & navigation': 'Reading', 'Motion & scrolling': 'Motion' };
  const groupTabs = (prefix, groups) => {
    const ids = groups.map((g, i) => [`${prefix}T${i}`, `${prefix}P${i}`, SHORT[g.title] || g.title]);
    return tabBar('a11y-subtabs', 'Setting groups', ids) +
      groups.map((g, i) => pane(ids[i][1], ids[i][0], g.html)).join('');
  };
  const typefaceRow = '<div class="a11y-adv-row"><label for="a11y-font-custom">Typeface<small>any installed font</small></label><input type="text" class="a11y-text-input" id="a11y-font-custom" placeholder="e.g. Verdana, Arial" autocomplete="off" spellcheck="false"></div>';
  const basicGroups = BASIC.map((g) => ({ title: g.title, html: g.rows.map(basicRow).join('') }));
  const advGroups = ADV_GROUPS.map(([title, keys]) => ({ title, html: keys.filter((k) => k in NUM).map(advRow).join('') + (title === 'Text' ? typefaceRow : '') }));
  SIDE_ICON.zone = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>';

  const panel = document.createElement('div');
  panel.className = 'a11y-panel set-window';
  panel.id = 'settingsWindow';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'Settings');
  panel.hidden = true;
  panel.innerHTML =
    '<div class="a11y-head"><span>Settings</span>' +
    '<button type="button" class="a11y-close" aria-label="Close settings"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
    '<div class="set-body">' +
      '<div class="set-side" role="tablist" aria-orientation="vertical" aria-label="Settings sections">' +
        sideBtn('setTabPrefs', 'setPanePrefs', SIDE_ICON.prefs, 'Preferences', 'Mode, colours, language, links') +
        sideBtn('setTabA11y', 'setPaneA11y', SIDE_ICON.a11y, 'Accessibility', 'Text, colour, reading, motion') +
        sideBtn('setTabZone', 'setPaneZone', SIDE_ICON.zone, 'Date and time', 'Clock and time zone') +
      '</div>' +
      '<div class="set-main">' +
        pane('setPanePrefs', 'setTabPrefs',
          tabBar('set-tabs', 'Preferences', [['prefTabLook', 'prefPaneLook', 'Appearance'], ['prefTabLang', 'prefPaneLang', 'Language'], ['prefTabLinks', 'prefPaneLinks', 'Links']]) +
          pane('prefPaneLook', 'prefTabLook',
            '<fieldset class="a11y-row"><legend>Mode</legend><div class="a11y-seg">' +
              THEME_OPTIONS.map(([v, label]) => `<label><input type="radio" name="set-theme" value="${v}"><span>${label}</span></label>`).join('') +
            '</div></fieldset>' +
            '<p class="a11y-hint">System follows your device: Asphalt when it is dark, Paper when it is light.</p>' +
            '<fieldset class="a11y-row"><legend>Colours</legend><div class="pal-list" id="palList"></div></fieldset>' +
            '<fieldset class="a11y-row cus-box"><legend>Customise<span class="cus-mode"></span></legend><div class="cus-grid">' + CUSTOM_ROWS.map(customRow).join('') + '</div>' +
            '<div class="cus-foot"><p class="cus-note" role="status"></p><button type="button" class="cus-reset">Reset custom</button></div></fieldset>' +
            '<p class="a11y-hint">Changing any of the six starts your own colours for the mode in view. The charts keep the site’s chart colours.</p>') +
          pane('prefPaneLang', 'prefTabLang',
            '<fieldset class="a11y-row lang-row"><legend>Language</legend><div class="lang-list">' +
              [['auto', 'Automatic'], ...Object.entries(window.siteLang.NAMES)].map(([v, label]) =>
                `<label class="lang-opt"><input type="radio" name="set-lang" value="${v}"><span>${label}${v === 'auto' ? '<small class="lang-detected"></small>' : ''}</span></label>`).join('') +
            '</div></fieldset>' +
            '<p class="a11y-hint">Changes spelling to match (<span translate="no">colour</span> or <span translate="no">color</span>, <span translate="no">organise</span> or <span translate="no">organize</span>) and tells your browser and screen reader which English to use. Automatic follows your browser\'s language and region, then your time zone. Nothing is looked up online.</p>') +
          pane('prefPaneLinks', 'prefTabLinks',
            '<fieldset class="a11y-row"><legend>Ask before opening other websites</legend><div class="a11y-seg">' +
              '<label><input type="radio" name="set-ext" value="on"><span>Ask</span></label>' +
              '<label><input type="radio" name="set-ext" value="off"><span>Don\'t ask</span></label>' +
            '</div></fieldset>' +
            '<p class="a11y-hint">Links to other websites (GitHub, open.mp) show a short notice first, naming the site you\'re going to. Its own privacy policy and cookies apply there. Your settings here stay on this device; this site sets no cookies and counts no visits.</p>')) +
        pane('setPaneA11y', 'setTabA11y',
          tabBar('set-tabs', 'Accessibility level', [['a11yTabBasic', 'a11yPaneBasic', 'Basic'], ['a11yTabAdv', 'a11yPaneAdv', 'Advanced']]) +
          pane('a11yPaneBasic', 'a11yTabBasic', groupTabs('a11yB', basicGroups)) +
          pane('a11yPaneAdv', 'a11yTabAdv',
            '<p class="a11y-hint">Type any value, or step it with − and +. Leave a box empty to use the default. On/off choices are in Basic.</p>' +
            groupTabs('a11yA', advGroups))) +
        pane('setPaneZone', 'setTabZone',
          '<p class="zone-clock" role="status"><b></b><span></span></p>' +
          '<fieldset class="a11y-row hours-row"><legend>Clock</legend><div class="lang-list">' +
            '<label class="lang-opt"><input type="radio" name="set-hours" value="auto"><span>Match this device<small class="hours-mine"></small></span></label>' +
            '<label class="lang-opt"><input type="radio" name="set-hours" value="12"><span>12-hour<small>9:00 pm</small></span></label>' +
            '<label class="lang-opt"><input type="radio" name="set-hours" value="24"><span>24-hour<small>21:00</small></span></label>' +
          '</div></fieldset>' +
          '<fieldset class="a11y-row zone-row"><legend>Show times in</legend><div class="lang-list">' +
            '<label class="lang-opt"><input type="radio" name="set-zone" value="auto"><span>My time zone<small class="zone-mine"></small></span></label>' +
            '<label class="lang-opt"><input type="radio" name="set-zone" value="UTC"><span>GMT<small>As recorded</small></span></label>' +
            '<label class="lang-opt"><input type="radio" name="set-zone" value="other"><span>Another time zone<small class="zone-other"></small></span></label>' +
          '</div></fieldset>' +
          '<div class="a11y-adv-row zone-pick"><label for="zoneSearch">Find a time zone<small>a city or region</small></label>' +
            '<input type="text" class="a11y-text-input" id="zoneSearch" list="zoneList" placeholder="e.g. Europe/Paris" autocomplete="off" spellcheck="false"><datalist id="zoneList"></datalist></div>' +
          '<p class="zone-now a11y-hint" role="status"></p>' +
          '<p class="a11y-hint">Server counts and the app’s totals are recorded in GMT and stay stored that way. These two settings only change how times are shown, in charts, tables and exports. Daily totals are counted over days in GMT and are labelled so. Your clock and zone come from your browser: its language’s clock first, then its region’s, else 24-hour. Nothing is looked up online.</p>') +
      '</div>' +
    '</div>' +
    '<div class="a11y-foot"><span class="a11y-note">Saved on this device</span>' +
    '<button type="button" class="a11y-reset">Reset all</button></div>';
  const shade = document.createElement('div');
  shade.className = 'set-shade';
  shade.hidden = true;
  document.body.append(shade, panel);
  const fontInput = panel.querySelector('#a11y-font-custom');
  const basicRows = BASIC.flatMap((g) => g.rows);

  const sync = () => {
    basicRows.forEach((r) => {
      const match = r.options.findIndex((o) => Object.entries(o.patch).every(([k, v]) => {
        const cur = k in NUM ? (prefs[k] ?? NUM[k].def) : (prefs[k] ?? null);
        const want = k in NUM ? (v ?? NUM[k].def) : v;
        return cur === want;
      }));
      panel.querySelectorAll(`input[name="${r.name}"]`).forEach((input, i) => { input.checked = i === match; });
    });
    Object.keys(NUM).forEach((k) => {
      const input = panel.querySelector(`#a11y-n-${k}`);
      if (!input || document.activeElement === input) return;
      const v = val(k);
      input.value = v === null ? '' : String(v);
    });
    if (document.activeElement !== fontInput) fontInput.value = prefs.fontCustom || '';
  };

  // Every tab strip (sidebar, top tabs, sub-tabs) works the same way: click or
  // arrow keys to switch, and the last choice is remembered.
  const TABS_KEY = 'settingsTabs';
  let tabMemory = {};
  try { tabMemory = JSON.parse(localStorage.getItem(TABS_KEY) || '{}') || {}; } catch {}
  const wireTabs = (list, vertical) => {
    const tabsIn = [...list.querySelectorAll(':scope > [role="tab"]')];
    const show = (i, focus) => {
      tabsIn.forEach((t, j) => {
        t.setAttribute('aria-selected', String(i === j));
        t.tabIndex = i === j ? 0 : -1;
        document.getElementById(t.getAttribute('aria-controls')).hidden = i !== j;
      });
      if (focus) tabsIn[i].focus();
      tabMemory[list.id || tabsIn[0].id] = tabsIn[i].id;
      try { localStorage.setItem(TABS_KEY, JSON.stringify(tabMemory)); } catch {}
    };
    tabsIn.forEach((t, i) => {
      t.addEventListener('click', () => show(i));
      t.addEventListener('keydown', (e) => {
        const next = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        const ok = vertical ? (e.key === 'ArrowDown' || e.key === 'ArrowUp') : (e.key === 'ArrowRight' || e.key === 'ArrowLeft');
        if (ok) { e.preventDefault(); show((i + next + tabsIn.length) % tabsIn.length, true); }
        if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); show(e.key === 'Home' ? 0 : tabsIn.length - 1, true); }
      });
    });
    const remembered = tabsIn.findIndex((t) => t.id === tabMemory[list.id || tabsIn[0].id]);
    show(remembered > -1 ? remembered : 0);
    return tabsIn;
  };
  const secTabs = wireTabs(panel.querySelector('.set-side'), true);
  panel.querySelectorAll('.set-main [role="tablist"]').forEach((list) => wireTabs(list, false));

  // ── Preferences ───────────────────────────────────────────────────
  const { siteTheme, sitePalette, siteLang, sitePrefs, siteZone, siteHours } = window;
  const syncTheme = () => {
    panel.querySelectorAll('input[name="set-theme"]').forEach((i) => { i.checked = i.value === siteTheme.chosen(); });
  };
  const palList = panel.querySelector('#palList');
  const cusNote = panel.querySelector('.cus-note');
  const syncColours = () => {
    const mode = siteTheme.now(), mine = sitePalette.get(), cur = sitePalette.current();
    const sw = (six) => ['bg', 'surface', 'text', 'primary', 'secondary'].map((f) => six[f]);
    palList.innerHTML = palOption('site', `Mac-Andreas (${mode === 'light' ? 'Paper' : 'Asphalt'})`, sw(sitePalette.SITE[mode])) + (mine ? palOption('custom', 'Custom', sw(mine[mode])) : '');
    panel.querySelectorAll('input[name="set-palette"]').forEach((i) => { i.checked = i.value === cur; });
    panel.querySelector('.cus-mode').textContent = `${THEME_NAMES[mode]} mode`;
    panel.querySelector('.cus-reset').disabled = !mine;
    const six = (cur === 'custom' && mine ? mine : sitePalette.SITE)[mode];
    panel.querySelectorAll('[data-custom]').forEach((i) => { if (document.activeElement !== i || i.type === 'color') i.value = six[i.dataset.custom]; });
    const r = Math.floor(Math.min(sitePalette.ratio(six.text, six.bg), sitePalette.ratio(six.text, six.surface)) * 10) / 10;
    cusNote.classList.toggle('is-low', r < 4.5);
    cusNote.textContent = r < 4.5 ? `Text is hard to read on these colours (${r}:1). Aim for 4.5:1 or more.` : `Text contrast ${r}:1`;
  };
  // Changing any of the six starts (or edits) the Custom colours for the mode in view
  const editCustom = (key, value) => {
    const c = sitePalette.get() || sitePalette.seed();
    c[siteTheme.now()][key] = value.toLowerCase();
    sitePalette.save(c);
    syncColours();
  };
  panel.querySelector('.cus-grid').addEventListener('input', (e) => {
    const v = e.target.value.trim();
    const full = /^#?[0-9a-f]{6}$/i.test(v) ? `#${v.replace('#', '')}` : null;
    if (full) editCustom(e.target.dataset.custom, full);
  });
  panel.querySelector('.cus-grid').addEventListener('change', () => syncColours());
  panel.querySelector('.cus-reset').addEventListener('click', () => { sitePalette.clear(); syncColours(); });
  const syncLang = () => {
    const cur = siteLang.chosen();
    panel.querySelectorAll('input[name="set-lang"]').forEach((i) => { i.checked = i.value === cur; });
    const d = panel.querySelector('.lang-detected');
    if (d) d.textContent = `Now: ${siteLang.NAMES[siteLang.detect()]}`;
  };

  // ── Time zone ─────────────────────────────────────────────────────
  const zoneInput = panel.querySelector('#zoneSearch');
  let zonesListed = false;
  const syncZone = () => {
    const c = siteZone.chosen(), z = siteZone.resolved();
    const which = c === 'auto' ? 'auto' : c === 'UTC' ? 'UTC' : 'other';
    panel.querySelectorAll('input[name="set-zone"]').forEach((i) => { i.checked = i.value === which; });
    panel.querySelector('.zone-mine').textContent = siteZone.detected ? `${siteZone.name(siteZone.detected)}, ${siteZone.offset(siteZone.detected)}` : 'Not known from this browser: GMT is used';
    panel.querySelector('.zone-other').textContent = which === 'other' ? `${siteZone.name(c)}, ${siteZone.offset(c)}` : 'Choose one below';
    if (document.activeElement !== zoneInput) zoneInput.value = which === 'other' ? c : '';
    panel.querySelector('.zone-now').textContent = '';
    // The clock: what this device uses, and the time as it is now shown.
    const mine = siteHours.detect(), hours = siteHours.chosen();
    panel.querySelectorAll('input[name="set-hours"]').forEach((i) => { i.checked = i.value === hours; });
    panel.querySelector('.hours-mine').textContent = `${mine.hours}-hour${mine.from === 'region' ? ', from its region' : mine.from ? '' : ', as it doesn’t say'}`;
    sayClock();
  };
  const sayClock = () => {
    const z = siteZone.resolved(), T = window.ChartKit && window.ChartKit.time;
    if (!T) return;
    const p = T.parts(Date.now());
    panel.querySelector('.zone-clock b').textContent = T.clock(p.h, p.min);
    panel.querySelector('.zone-clock span').textContent = `now in ${siteZone.name(z)} (${siteZone.offset(z)})`;
  };
  setInterval(() => { if (!panel.hidden) sayClock(); }, 5000);
  const pickZone = () => {
    const raw = zoneInput.value.trim();
    if (!raw) return;
    const all = siteZone.list();
    const want = raw.replace(/\s+/g, '_').toLowerCase();
    const hit = all.find((z) => z.toLowerCase() === want) || all.find((z) => z.toLowerCase().endsWith(`/${want}`)) || (siteZone.ok(raw) ? raw : null);
    if (hit) { siteZone.choose(hit); syncZone(); zoneInput.value = hit; }
    else panel.querySelector('.zone-now').textContent = `No time zone is called “${raw}”. Try a name such as Europe/Paris or Asia/Kolkata.`;
  };
  zoneInput.addEventListener('change', pickZone);
  zoneInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); pickZone(); } });
  panel.querySelector('#setPaneZone').addEventListener('change', (e) => {
    if (e.target.name === 'set-hours') { siteHours.choose(e.target.value); syncZone(); return; }
    if (e.target.name !== 'set-zone') return;
    if (e.target.value === 'other') { const c = siteZone.chosen(); if (c === 'auto' || c === 'UTC') { zoneInput.focus(); return; } }
    else siteZone.choose(e.target.value);
    syncZone();
  });

  panel.querySelector('#setPanePrefs').addEventListener('change', (e) => {
    if (e.target.name === 'set-theme') { siteTheme.choose(e.target.value); syncColours(); }
    if (e.target.name === 'set-ext') sitePrefs.set({ extWarn: e.target.value === 'on' });
    if (e.target.name === 'set-palette') { sitePalette.choose(e.target.value); syncColours(); }
    if (e.target.name === 'set-lang') { siteLang.choose(e.target.value); syncLang(); }
  });
  siteTheme.prefersLight.addEventListener('change', () => { if (!panel.hidden) syncColours(); });
  const syncPrefs = () => {
    syncTheme();
    syncLang();
    const ext = sitePrefs.get().extWarn !== false ? 'on' : 'off';
    panel.querySelectorAll('input[name="set-ext"]').forEach((i) => { i.checked = i.value === ext; });
    syncColours();
    syncZone();
  };

  // Rows that only make sense with a mouse
  const showRows = () => { panel.querySelectorAll('[data-pointer-only]').forEach((r) => { r.hidden = !finePointer.matches; }); };
  showRows();
  finePointer.addEventListener('change', showRows);


  const commit = () => { apply(); sync(); };
  // Basic: radio → patch
  panel.querySelector('#a11yPaneBasic').addEventListener('change', (e) => {
    const r = basicRows.find((row) => row.name === e.target.name);
    if (!r) return;
    Object.entries(r.options[Number(e.target.value)].patch).forEach(([k, v]) => {
      if (k in NUM) setNum(k, v); else if (v === null) delete prefs[k]; else prefs[k] = v;
    });
    commit();
  });
  // Advanced: steppers, typed values, custom font
  panel.querySelectorAll('.a11y-adv-row[data-num]').forEach((rowEl) => {
    const key = rowEl.dataset.num;
    const c = NUM[key];
    const input = rowEl.querySelector('input');
    rowEl.querySelectorAll('button[data-dir]').forEach((b) => {
      b.addEventListener('click', () => {
        const cur = val(key) ?? c.start;
        const dir = Number(b.dataset.dir);
        // move to the next step boundary in that direction (112.5 → 115 / 110)
        const steps = cur / c.step;
        const next = dir > 0 ? (Math.floor(steps + 1e-9) + 1) * c.step : (Math.ceil(steps - 1e-9) - 1) * c.step;
        setNum(key, round(next, c.dp));
        commit();
      });
    });
    input.addEventListener('input', () => {
      const n = Number(input.value);
      if (input.value !== '' && Number.isFinite(n) && n >= c.min && n <= c.max) { setNum(key, n); apply(); sync(); }
    });
    input.addEventListener('change', () => { setNum(key, input.value === '' ? null : input.value); commit(); input.value = val(key) === null ? '' : String(val(key)); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
  });
  fontInput.addEventListener('change', () => { prefs.fontCustom = fontInput.value; if (cleanFont(fontInput.value)) delete prefs.font; commit(); });
  panel.querySelector('.a11y-reset').addEventListener('click', () => {
    prefs = {};
    commit();
    siteTheme.choose('system');
    sitePalette.clear();
    sitePrefs.set({ extWarn: true });
    siteLang.choose('auto');
    siteHours.choose('auto');
    siteZone.choose('auto');
    syncPrefs();
  });

  // ── Open / close ──────────────────────────────────────────────────
  // A dialog: focus starts on the chosen section, Tab stays inside the
  // window, Escape or a click outside closes it and focus goes back to where
  // it came from. section: 'prefs', 'a11y' or 'zone' opens on that one.
  let opener = null;
  const open = (section) => {
    if (!zonesListed) { zonesListed = true; panel.querySelector('#zoneList').innerHTML = siteZone.list().map((z) => `<option value="${esc(z)}"></option>`).join(''); }
    sync();
    syncPrefs();
    opener = document.activeElement;
    panel.hidden = false; shade.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    const want = { prefs: 'setTabPrefs', a11y: 'setTabA11y', zone: 'setTabZone' }[section];
    if (want) panel.querySelector(`#${want}`).click();
    secTabs.find((t) => t.getAttribute('aria-selected') === 'true').focus();
  };
  const close = (returnFocus) => {
    if (panel.hidden) return;
    panel.hidden = true; shade.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (returnFocus) (opener && opener.isConnected ? opener : btn).focus();
  };
  btn.addEventListener('click', () => (panel.hidden ? open() : close(false)));
  panel.querySelector('.a11y-close').addEventListener('click', () => close(true));
  shade.addEventListener('pointerdown', () => close(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (!panel.hidden) close(true); stopSpeaking(); return; }
    if (e.key !== 'Tab' || panel.hidden) return;
    const items = [...panel.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.disabled && el.tabIndex !== -1 && el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (!panel.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  window.siteSettings = { open, close };
  // (?settings=prefs|a11y|zone opens the window on that section: a link to a setting)
  const asked = new URLSearchParams(location.search).get('settings');
  if (asked) open(asked);

  // ── The zone, said near the charts ────────────────────────────────
  // One quiet line under each pane's tabs, with a button to the setting.
  const zoneLines = [...document.querySelectorAll('#analytics .an-pane > .dash-tabs')].map((tabs) => {
    const p = document.createElement('p');
    p.className = 'zone-line';
    tabs.after(p);
    return p;
  });
  const sayZone = () => {
    const z = siteZone.resolved();
    zoneLines.forEach((p) => {
      p.innerHTML = `Times are shown in ${esc(siteZone.name(z))} (${esc(siteZone.offset(z))}) on a ${siteHours.resolved()}-hour clock; the data is recorded in GMT. <button type="button" class="zone-change">Change</button>`;
    });
  };
  document.addEventListener('click', (e) => { if (e.target.closest('.zone-change')) open('zone'); });
  document.addEventListener('ma:timezone', sayZone);
  sayZone();

  // ── Reading guide: a band that follows the pointer ────────────────
  const guide = document.createElement('div');
  guide.className = 'a11y-guide';
  guide.setAttribute('aria-hidden', 'true');
  guide.innerHTML = '<div class="a11y-guide-line"></div><div class="a11y-guide-top"></div><div class="a11y-guide-bottom"></div>';
  document.body.appendChild(guide);
  window.addEventListener('pointermove', (e) => {
    if (root.dataset.guide) guide.style.setProperty('--gy', `${e.clientY}px`);
  }, { passive: true });

  // ── Read aloud: click a paragraph, heading or list item to hear it ──
  const SPEAKABLE = 'p, li, h1, h2, h3, h4, dd, dt, figcaption, blockquote, td, th';
  let speaking = null;
  function stopSpeaking() {
    if (speaking) speaking.classList.remove('a11y-speaking');
    speaking = null;
    if (canSpeak) window.speechSynthesis.cancel();
  }
  document.addEventListener('click', (e) => {
    if (prefs.speak !== 'on' || !canSpeak) return;
    if (e.target.closest('a, button, input, select, textarea, label, summary, .set-window, .site-nav')) return;
    const el = e.target.closest(SPEAKABLE);
    if (!el) return;
    const again = speaking === el;
    stopSpeaking();
    if (again) return; // second click on the same block stops it
    const text = el.innerText.replace(/\s+/g, ' ').trim();
    if (!text) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = root.lang || 'en-GB';
    u.rate = val('speechRate') ?? 1;
    u.onend = u.onerror = () => { if (speaking === el) stopSpeaking(); };
    speaking = el;
    el.classList.add('a11y-speaking');
    window.speechSynthesis.speak(u);
  });

  apply();
})();
