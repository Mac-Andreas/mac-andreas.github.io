# mac-andreas.github.io

**Mac-Andreas** — native macOS tools and live server analytics for the open.mp / SA-MP community.

🌐 **Live site:** [mac-andreas.github.io](https://mac-andreas.github.io)

---

## What's here

| Section | Description |
|---|---|
| **Analytics** | Three panes, chosen on the left, each with its own tabs. **MacAndreas App**: anonymous totals from players who chose to share (Overview, Macs under their codes with chip, CPU and GPU cores and unified memory, Performance by chip, build and graphics setting, Compiling, Mods, Usage, Setup mix). **open.mp Launcher**: the open.mp tools' anonymous totals (Overview, Versions, open.mp Launcher). **SA-MP & open.mp Playerbase**: live server analytics (Live Servers, Trends, Genres and languages, Structure, Geography, Benchmarking, Sources, Embed). A gear in the bar opens Settings: mode and colours, language, accessibility, time zone |
| **Garage** | Every public repository in the [Mac-Andreas](https://github.com/Mac-Andreas) GitHub org |

---

## Repository layout

```
index.html                  Main site (single-page, section-based)
site/
  chart-kit.js              Shared chart layer: per-chart Customize + Export,
                            type chips and date-range slider on time series
  analytics.js              Analytics' panes (left) and their links: #analytics-app, -tools,
                            -players; old #dashboard and #benchmarks links land on them
  servers.js                Playerbase pane: data + tabs (api.open.mp, history files)
  benchmarks.js             MacAndreas App and open.mp Launcher panes
                            (data/app-analytics.json, data/omp-analytics.json);
                            ?mac=<code> opens the Macs tab at that Mac
  repos.js                  Garage grid (GitHub API, falls back to data/garage.json)
  section-nav.js            Hash router for the single-page sections
  icons.js                  Inline SVG icon sprite
  styles.css                Site-wide styles (GTA SA car-culture theme)
data/
  server-history.json       SA-MP / open.mp history (Internet Archive + live snapshots)
  othergames-history.json   Cross-game history (RAGE:MP, MTA:SA, VC:MP …)
  garage.json               Fallback snapshot of the org's public repos
  app-analytics.json        MacAndreas usage stats totals, by chip and by Mac code (Analytics)
  omp-analytics.json        open.mp tools' usage totals (Analytics)
assets/
  hero/                     Hero banner images
  geo/world-countries.json  Borderless basemap for the Geography tab
```

---

## Dashboard charts

Every chart goes through `site/chart-kit.js`, which gives it:

- **Customize** (sliders icon): sort, show/hide categories, line type / stroke /
  width / points / fill, date + time on hover, axis position (X top/bottom,
  Y left/right), show/hide dates and axis labels, axis titles, grid lines,
  diagonal labels, weekday above the date, colour theme, background / grid /
  text / axis colours and every line, bar or slice colour.
- **Export** (download icon): PNG with the chart background, or transparent.
- **Time-series lines** also get type chips (click = show/hide, Alt/⌥-click =
  only that one, hover = highlight) and a date-range slider with 1D…All presets.

Appearance choices persist per chart in `localStorage`; the date window resets to
the chart's default on each visit (Trends: 1 week, other time charts: 1 month).

---

## How the Garage works

The Garage lists every **public** repository in the Mac-Andreas org, read live from
`https://api.github.com/orgs/Mac-Andreas/repos` in the browser (cached for an hour
per session). If the API is unreachable or rate-limited, it falls back to the
committed `data/garage.json` snapshot. New public repos appear automatically.

---

## Deploying

Push to the `main` branch of
[`Mac-Andreas/mac-andreas.github.io`](https://github.com/Mac-Andreas/mac-andreas.github.io).
GitHub Pages serves from the repo root automatically.

No build step — plain HTML, CSS, and vanilla JS.

---

## Legal

Community project. Not affiliated with Rockstar Games, Take-Two Interactive,
the SA-MP team, or the open.mp project maintainers. See the
[legal section on the site](https://mac-andreas.github.io/#legal) for full details.

---

## How the Benchmarks work

MacAndreas asks its players once whether to share anonymous usage stats
([what it sends](https://github.com/Mac-Andreas/app/blob/main/PRIVACY.md)).
Only totals are published: the data job calls read-only summary functions in
the stats database (no install ids, no single events) every hour and commits
`data/app-analytics.json` and `data/omp-analytics.json`. The page reads only
those files; this site itself still collects nothing.
