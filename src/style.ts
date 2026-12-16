/**
 * The one stylesheet. System fonts, one accent colour, light and dark, no outside resources.
 * Layout: a wide page column (72rem) for lists and tables; the transcript keeps a reading measure.
 * Scale: spacing 4/8/12/16/24/32/48 px; type 13/14/16/18/22/28 px.
 */
export const CSS = `
:root {
  --bg: #f6f6f3;
  --surface: #ffffff;
  --surface-2: #f0efea;
  --fg: #1b1f24;
  --muted: #5a626c;
  --line: #dedcd3;
  --accent: #2552c4;
  --accent-fg: #ffffff;
  --accent-soft: #e5ecfa;
  --danger: #b3261e;
  --danger-soft: #fbe9e7;
  --ok: #1d6b3a;
  --ok-soft: #e3f3e8;
  --warn: #8a5300;
  --warn-soft: #fcf0d8;
  --mark: #ffe58a;
  --mark-fg: #1b1f24;
  --chip-bg-s: 70%; --chip-bg-l: 90%; --chip-fg-s: 55%; --chip-fg-l: 24%;
  --s1: .25rem; --s2: .5rem; --s3: .75rem; --s4: 1rem; --s5: 1.5rem; --s6: 2rem; --s7: 3rem;
  --radius: 10px;
  --radius-sm: 8px;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #14171b;
    --surface: #1c2025;
    --surface-2: #242930;
    --fg: #e8eaed;
    --muted: #a0a9b3;
    --line: #2f353d;
    --accent: #8fb0ff;
    --accent-fg: #0f1522;
    --accent-soft: #222b3f;
    --danger: #ff9b94;
    --danger-soft: #3a2220;
    --ok: #7fd49b;
    --ok-soft: #1d3326;
    --warn: #f0c36d;
    --warn-soft: #382c14;
    --mark: #6b5a12;
    --mark-fg: #fff6d0;
    --chip-bg-s: 35%; --chip-bg-l: 24%; --chip-fg-s: 70%; --chip-fg-l: 84%;
    color-scheme: dark;
  }
}
:root[data-theme="dark"] {
  --bg: #14171b;
  --surface: #1c2025;
  --surface-2: #242930;
  --fg: #e8eaed;
  --muted: #a0a9b3;
  --line: #2f353d;
  --accent: #8fb0ff;
  --accent-fg: #0f1522;
  --accent-soft: #222b3f;
  --danger: #ff9b94;
  --danger-soft: #3a2220;
  --ok: #7fd49b;
  --ok-soft: #1d3326;
  --warn: #f0c36d;
  --warn-soft: #382c14;
  --mark: #6b5a12;
  --mark-fg: #fff6d0;
  --chip-bg-s: 35%; --chip-bg-l: 24%; --chip-fg-s: 70%; --chip-fg-l: 84%;
  color-scheme: dark;
}

* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-padding-top: 9rem; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font: 1rem/1.6 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  overflow-wrap: break-word;
}
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
a:focus-visible, button:focus-visible, input:focus-visible, summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
h1 { font-size: 1.75rem; line-height: 1.2; margin: var(--s6) 0 var(--s2); text-wrap: balance; letter-spacing: -.01em; }
h2 { font-size: 1.125rem; line-height: 1.3; margin: var(--s6) 0 var(--s3); }
p { margin: var(--s3) 0; }
mark { background: var(--mark); color: var(--mark-fg); border-radius: 3px; padding: 0 .1em; }
mark:target { outline: 2px solid var(--accent); }
main { max-width: 72rem; margin: 0 auto; padding: 0 var(--s5) var(--s7); }

/* ---- header ---- */
.bar {
  position: sticky;
  top: 0;
  z-index: 10;
  background: var(--bg);
  border-bottom: 1px solid var(--line);
}
.bar-row, .matches {
  max-width: 72rem;
  margin: 0 auto;
  padding: var(--s2) var(--s5);
  display: flex;
  align-items: center;
  gap: var(--s2) var(--s5);
}
.bar-row { flex-wrap: wrap; min-height: 56px; }
.brand { order: 1; font-weight: 700; font-size: 1.125rem; letter-spacing: .01em; color: var(--fg); min-height: 40px; display: inline-flex; align-items: center; }
.brand:hover { text-decoration: none; }
.tools { order: 2; display: flex; gap: var(--s1); }
.tools a {
  min-height: 40px; display: inline-flex; align-items: center; padding: 0 var(--s3);
  border-radius: var(--radius-sm); color: var(--muted); font-weight: 600;
}
.tools a:hover { background: var(--surface-2); color: var(--fg); text-decoration: none; }
.tools a[aria-current="page"] { color: var(--fg); background: var(--surface-2); }
.search { order: 3; flex: 1; display: flex; gap: var(--s2); min-width: 0; }
.account { order: 4; margin-left: auto; display: flex; align-items: center; gap: var(--s3); padding-left: var(--s5); border-left: 1px solid var(--line); }
.search + .account { margin-left: 0; }
.who { color: var(--muted); font-size: .9375rem; max-width: 12rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.logout { margin: 0; }
.search input {
  flex: 1;
  min-width: 0;
  min-height: 40px;
  padding: 0 var(--s3);
  font: inherit;
  color: var(--fg);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
}
.search input:focus-visible { border-color: var(--accent); }

/* ---- buttons ---- */
.search button, .btn {
  min-height: 40px;
  min-width: 40px;
  padding: 0 var(--s4);
  font: inherit;
  font-weight: 600;
  color: var(--accent-fg);
  background: var(--accent);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
  white-space: nowrap;
}
.search button:hover, .btn:hover { filter: brightness(1.08); }
.btn.quiet { color: var(--fg); background: var(--surface); border-color: var(--line); font-weight: 500; }
.btn.quiet:hover { background: var(--surface-2); filter: none; }
.btn.danger { color: var(--danger); background: transparent; border-color: transparent; font-weight: 600; }
.btn.danger:hover { background: var(--danger-soft); filter: none; }

/* ---- match bar (meeting page search) ---- */
.matches { padding-top: 0; gap: var(--s2); flex-wrap: wrap; font-size: .9375rem; }
.matches .count { font-weight: 600; margin-right: var(--s1); }
.matches .nav {
  min-width: 40px; min-height: 40px; display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid var(--line); border-radius: var(--radius-sm); background: var(--surface);
}
.matches details { position: relative; margin: 0; }
.hitlist summary { cursor: pointer; min-height: 40px; min-width: 40px; display: flex; align-items: center; padding: 0 var(--s2); color: var(--accent); }
.hitlist .links {
  position: absolute; left: 0; top: 100%; z-index: 20; width: min(20rem, calc(100vw - 1.5rem));
  display: flex; flex-wrap: wrap; gap: var(--s1); max-height: 12rem; overflow-y: auto; padding: var(--s2);
  background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-sm);
}
.hitlist .links a { min-width: 40px; min-height: 40px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--line); border-radius: var(--radius-sm); }

/* ---- meeting list and search results ---- */
.day {
  color: var(--muted); font-size: .8125rem; font-weight: 700; text-transform: uppercase; letter-spacing: .08em;
  margin: var(--s6) 0 var(--s2); padding-bottom: var(--s2); border-bottom: 1px solid var(--line);
}
.cards { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s2); }
.card {
  display: block;
  min-height: 40px;
  padding: var(--s3) var(--s4);
  color: var(--fg);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}
.card:hover { text-decoration: none; border-color: var(--accent); background: var(--accent-soft); }
.card .title { display: block; font-weight: 600; color: var(--accent); }
.card .meta { display: block; color: var(--muted); font-size: .875rem; margin-top: 2px; }
.card .snippet { display: block; margin-top: var(--s2); font-size: .9375rem; max-width: 75ch; }
.empty { color: var(--muted); }
.lead { color: var(--muted); margin: 0 0 var(--s4); }

/* ---- meeting page ---- */
details { margin: var(--s2) 0; }
details > summary { cursor: pointer; font-weight: 600; min-height: 40px; display: flex; align-items: center; }
.summary-all {
  margin: var(--s4) 0 var(--s5);
  padding: var(--s1) var(--s4) var(--s3);
  background: var(--surface);
  border: 1px solid var(--line);
  border-left: 4px solid var(--accent);
  border-radius: var(--radius);
}
.summary-all > summary { font-size: 1.125rem; }
.summary-all details { margin: var(--s1) 0; }
.summary-all details > summary { font-size: 1rem; color: var(--muted); }
.md { padding: 0 0 var(--s2) var(--s4); border-left: 2px solid var(--line); margin-left: var(--s1); max-width: 75ch; }
.md > :first-child { margin-top: 0; }
.md p, .md ul, .md ol { margin: var(--s2) 0; }
.md code { font: .9em ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--accent-soft); padding: .1em .3em; border-radius: 4px; }
.transcript-title { display: flex; align-items: baseline; justify-content: space-between; gap: var(--s4); }

.turn {
  --h: 210;
  display: grid;
  grid-template-columns: 9.5rem minmax(0, 1fr);
  grid-template-areas: "who text" "time text";
  align-content: start;
  column-gap: var(--s4);
  row-gap: 2px;
  margin: 0;
  padding: var(--s3) 0;
  border-bottom: 1px solid var(--line);
}
.turn:target { background: var(--accent-soft); border-radius: var(--radius-sm); }
.turn-head { display: contents; }
.chip {
  grid-area: who;
  justify-self: start;
  max-width: 100%;
  padding: .05rem .6rem;
  font-size: .8125rem;
  font-weight: 600;
  line-height: 1.6;
  border-radius: 999px;
  background: hsl(var(--h) var(--chip-bg-s) var(--chip-bg-l));
  color: hsl(var(--h) var(--chip-fg-s) var(--chip-fg-l));
  overflow-wrap: anywhere;
}
.ts { grid-area: time; justify-self: start; padding-left: .6rem; color: var(--muted); font-size: .8125rem; font-variant-numeric: tabular-nums; }
.turn p { grid-area: text; margin: 0; max-width: 70ch; }

/* ---- forms ---- */
.form { display: grid; gap: var(--s4); max-width: 26rem; margin: var(--s4) 0; }
.form label { display: grid; gap: var(--s1); font-weight: 600; font-size: .9375rem; }
.form input {
  min-height: 44px; padding: 0 var(--s3); font: inherit; font-weight: 400; color: var(--fg);
  background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-sm);
}
.form input:focus-visible { border-color: var(--accent); }
.form .btn { justify-self: start; min-height: 44px; }
.auth {
  max-width: 26rem; margin: var(--s6) auto 0; padding: var(--s2) var(--s5) var(--s5);
  background: var(--surface); border: 1px solid var(--line); border-radius: 14px;
}
.auth h1 { margin-top: var(--s4); font-size: 1.5rem; }
.auth .form { margin-bottom: var(--s3); max-width: none; }
.auth .form .btn { justify-self: stretch; }
.auth p { margin: var(--s2) 0; font-size: .9375rem; }
.error { color: var(--danger); font-weight: 600; background: var(--danger-soft); border-radius: var(--radius-sm); padding: var(--s2) var(--s3); }

/* ---- admin ---- */
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2); }
.actions form, main > form { margin: 0; }
.section { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: var(--s1) var(--s5) var(--s4); margin: var(--s4) 0; }
.section h2 { margin-top: var(--s4); }
.notice { background: var(--accent-soft); border: 1px solid var(--line); border-radius: var(--radius); padding: var(--s1) var(--s4); margin: var(--s4) 0; }
.invite { width: 100%; min-height: 40px; padding: 0 var(--s3); font: .9375rem ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--fg); background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-sm); }
.pill { display: inline-block; padding: 0 var(--s2); border-radius: 999px; font-size: .8125rem; font-weight: 600; line-height: 1.6; background: var(--surface-2); color: var(--muted); }
.pill.ok { background: var(--ok-soft); color: var(--ok); }
.pill.warn { background: var(--warn-soft); color: var(--warn); }
.pill.bad { background: var(--danger-soft); color: var(--danger); }

.table-wrap { overflow-x: auto; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); margin: var(--s3) 0; }
table { border-collapse: collapse; width: 100%; font-size: .9375rem; }
th, td { text-align: left; padding: var(--s3) var(--s4); border-bottom: 1px solid var(--line); vertical-align: middle; }
th { font-size: .8125rem; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); background: var(--surface-2); white-space: nowrap; }
tbody tr:last-child td { border-bottom: 0; }
td.nowrap, th.nowrap { white-space: nowrap; }
td.actions-cell { text-align: right; }
td.actions-cell .actions { justify-content: flex-end; flex-wrap: nowrap; }
th .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
td:empty::after { content: "\\2013"; color: var(--muted); }
td.actions-cell:empty::after { content: none; }

@media (max-width: 900px) {
  .search { order: 5; flex: 1 1 100%; }
}
@media (max-width: 720px) {
  main { padding: 0 var(--s4) var(--s6); }
  .bar-row, .matches { padding-left: var(--s4); padding-right: var(--s4); }
  .turn { grid-template-columns: auto minmax(0, 1fr); grid-template-areas: "who time" "text text"; align-items: center; row-gap: var(--s1); column-gap: var(--s3); padding: var(--s3) 0; }
  .ts { padding-left: 0; }
  .turn-head { display: contents; }
  .turn p { margin-top: var(--s1); }
  /* tables become stacked cards */
  .table-wrap { background: none; border: 0; overflow: visible; }
  table, tbody, tr, td { display: block; width: 100%; }
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  tr { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); margin-bottom: var(--s3); padding: var(--s1) var(--s4); }
  td, th { border: 0; padding: var(--s2) 0; }
  tbody tr:last-child td { border-bottom: 0; }
  td { display: flex; justify-content: space-between; align-items: center; gap: var(--s4); text-align: right; }
  td::before { content: attr(data-label); color: var(--muted); font-size: .8125rem; font-weight: 600; text-align: left; flex: none; }
  td:empty { display: none; }
  td.actions-cell { justify-content: flex-start; padding-top: var(--s3); border-top: 1px solid var(--line); margin-top: var(--s1); }
  td.actions-cell::before { content: none; }
  td.actions-cell .actions { justify-content: flex-start; }
}
@media (max-width: 560px) {
  h1 { font-size: 1.5rem; margin-top: var(--s5); }
  .bar-row { gap: var(--s1) var(--s3); padding-top: var(--s2); padding-bottom: var(--s2); }
  .brand { flex: 1; }
  .account { order: 2; margin-left: 0; padding-left: var(--s4); }
  .who { max-width: 7rem; }
  .tools { order: 3; flex: 1 1 100%; margin: 0 calc(var(--s2) * -1); }
  .search { order: 4; flex: 1 1 100%; }
  .search button { padding: 0 var(--s3); }
  .section { padding-left: var(--s4); padding-right: var(--s4); }
  .auth { margin-top: var(--s4); padding-left: var(--s4); padding-right: var(--s4); }
}
@media (prefers-reduced-motion: no-preference) {
  .card, .btn, .tools a { transition: background-color .12s, border-color .12s; }
}
`;
