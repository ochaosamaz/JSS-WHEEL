# ecielbot.my.id — Panel Utama

Main menu hub for ecielbot.my.id (GitHub Pages, repo ochaosamaz/JSS-WHEEL, branch main, root).

## Structure / URLs

- `/` — Panel Utama (index.html + style.css): 3 cards
  - `./shutdown/` — Shutdown DT2445 & GR3050 (PIN-gated updates)
  - `./inspection/` — Monitoring Backlog Wheel, view-only
  - `./staging/` — Staging Temuan WA, view-only
- `CNAME` — `ecielbot.my.id`
- `shutdown/` — copy of the shutdown site (index.html, app.js, style.css, config.js, data.json, README.md). NOTE: logo.png is NOT included in this snapshot (binary, cannot be pushed via the snapshot push tool) — `shutdown/index.html` references `logo.png` twice, so the logo will 404 in /shutdown/ until logo.png is uploaded separately by another method.
- `inspection/` — verbatim copy of the public Monitoring Daily Inspection site (index.html, app.js, style.css, data.json, README.md).
- `staging/` — Staging Temuan WA (index.html, inline CSS): 27 entries, 128 temuan, from Catatan_Temuan_WA.md.

## Data snapshots (as built, 1 Dec 2026)

- Shutdown: 2 shutdown, 46 jobs — DT2445 56% (26 jobs), GR3050 35% (20 jobs), from shutdown data.json.
- Inspection: 594 order, 370 IR, Finding 407, snapshot Excel 30 Nov 2026.
- Staging: HDT1141 (18-12-2026, 1 temuan), HDT1120 (17-12-2026, 7 temuan), DT2338 (17-12-2026, 11 temuan), HDT2081 (16-12-2026, 3 temuan), HDT2041 (11-12-2026, 2 temuan), HDT2003 (11-12-2026, 1 temuan), DT2408 (11-12-2026, 12 temuan), HDT2035 (11-12-2026, 5 temuan), HDT1117 (10-12-2026, 3 temuan), HDT1141 (08-12-2026, 2 temuan), DT2407 (08-12-2026, 11 temuan), HDT2096 (08-12-2026, 5 temuan), HGR4097 (07-12-2026, 3 temuan), HDT2037 (07-12-2026, 6 temuan), HGR4095 (06-12-2026, 3 temuan), DT2343 (05-12-2026, 10 temuan), DT1544 (04-12-2026, 4 temuan), DT1425 (04-12-2026, 1 temuan), HDT1121 (03-12-2026, 1 temuan), HDT2004 (03-12-2026, 2 temuan), HDT2023 (03-12-2026, 1 temuan), HDT1137 (03-12-2026, 1 temuan), HDT2054 (02-12-2026, 3 temuan), DT2367 (02-12-2026, 17 temuan), HDT1145 (01-12-2026, 1 temuan), HDT2043 (30-11-2026, 2 temuan), DT2440 (29-11-2026, 10 temuan).

## Notes

- HTTPS certificate for ecielbot.my.id is still broken (NET::ERR_CERT_COMMON_NAME_INVALID, checked 1 Dec 2026) — access via http for now; the hub footer says so and does not claim https works.
- The shutdown site moves from repo root to /shutdown/ when this hub is pushed. Old root link (ecielbot.my.id) will then show this menu instead of the shutdown report directly.
- This directory is a local build only — NOT pushed to GitHub yet.
