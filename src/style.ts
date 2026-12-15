/** The one stylesheet. System fonts, one accent colour, light and dark, no outside resources. */
export const CSS = `
:root {
  --bg: #f7f6f2;
  --surface: #ffffff;
  --fg: #1d2127;
  --muted: #5b636d;
  --line: #e2e0d8;
  --accent: #2f5fd0;
  --accent-soft: #e6edfb;
  --mark: #ffe58a;
  --mark-fg: #1d2127;
  --chip-bg-s: 70%; --chip-bg-l: 90%; --chip-fg-s: 55%; --chip-fg-l: 24%;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #14171b;
    --surface: #1c2025;
    --fg: #e6e8eb;
    --muted: #9aa3ad;
    --line: #2b3037;
    --accent: #8fb0ff;
    --accent-soft: #232b3d;
    --mark: #6b5a12;
    --mark-fg: #fff6d0;
    --chip-bg-s: 35%; --chip-bg-l: 24%; --chip-fg-s: 70%; --chip-fg-l: 84%;
    color-scheme: dark;
  }
}
:root[data-theme="dark"] {
  --bg: #14171b;
  --surface: #1c2025;
  --fg: #e6e8eb;
  --muted: #9aa3ad;
  --line: #2b3037;
  --accent: #8fb0ff;
  --accent-soft: #232b3d;
  --mark: #6b5a12;
  --mark-fg: #fff6d0;
  --chip-bg-s: 35%; --chip-bg-l: 24%; --chip-fg-s: 70%; --chip-fg-l: 84%;
  color-scheme: dark;
}

* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-padding-top: 8rem; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font: 1rem/1.6 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  overflow-wrap: anywhere;
}
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
a:focus-visible, button:focus-visible, input:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
h1 { font-size: 1.6rem; line-height: 1.25; margin: 1.5rem 0 .4rem; }
h2 { font-size: 1.1rem; margin: 2rem 0 .6rem; }
mark { background: var(--mark); color: var(--mark-fg); border-radius: 3px; padding: 0 .1em; }
mark:target { outline: 2px solid var(--accent); }
main { max-width: 70ch; margin: 0 auto; padding: 0 1rem 4rem; }

.bar {
  position: sticky;
  top: 0;
  z-index: 10;
  background: var(--bg);
  border-bottom: 1px solid var(--line);
}
.bar-row, .matches { max-width: 70ch; margin: 0 auto; padding: .5rem 1rem; display: flex; align-items: center; gap: .75rem; }
.brand { font-weight: 700; letter-spacing: .02em; color: var(--fg); min-height: 40px; display: inline-flex; align-items: center; }
.brand:hover { text-decoration: none; }
.search { flex: 1; display: flex; gap: .5rem; min-width: 0; }
.search input {
  flex: 1;
  min-width: 0;
  min-height: 40px;
  padding: 0 .8rem;
  font: inherit;
  color: var(--fg);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
}
.search button, .btn {
  min-height: 40px;
  min-width: 40px;
  padding: 0 1rem;
  font: inherit;
  font-weight: 600;
  color: #fff;
  background: var(--accent);
  border: 0;
  border-radius: 8px;
  cursor: pointer;
}
:root[data-theme="dark"] .search button { color: #10151f; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .search button { color: #10151f; } }
.matches { padding-top: 0; gap: .5rem; flex-wrap: wrap; font-size: .95rem; }
.matches .count { font-weight: 600; margin-right: .25rem; }
.matches .nav {
  min-width: 40px; min-height: 40px; display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid var(--line); border-radius: 8px; background: var(--surface);
}
.matches details { position: relative; margin: 0; }
.hitlist summary { cursor: pointer; min-height: 40px; min-width: 40px; display: flex; align-items: center; padding: 0 .4rem; color: var(--accent); }
.hitlist .links {
  position: absolute; left: 0; top: 100%; z-index: 20; width: min(20rem, calc(100vw - 1.5rem));
  display: flex; flex-wrap: wrap; gap: .25rem; max-height: 12rem; overflow-y: auto; padding: .5rem;
  background: var(--surface); border: 1px solid var(--line); border-radius: 8px;
}
.hitlist .links a { min-width: 40px; min-height: 40px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--line); border-radius: 8px; }

.day { color: var(--muted); font-size: .85rem; font-weight: 600; text-transform: uppercase; letter-spacing: .06em; margin: 2rem 0 .5rem; }
.cards { list-style: none; margin: 0; padding: 0; display: grid; gap: .5rem; }
.card {
  display: block;
  min-height: 40px;
  padding: .75rem 1rem;
  color: var(--fg);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
}
.card:hover { text-decoration: none; border-color: var(--accent); }
.card .title { display: block; font-weight: 600; color: var(--accent); }
.card .meta { display: block; color: var(--muted); font-size: .9rem; }
.card .snippet { display: block; margin-top: .3rem; font-size: .95rem; }
.empty { color: var(--muted); }
.lead { color: var(--muted); margin: 0 0 1rem; }

details { margin: .5rem 0; }
details > summary { cursor: pointer; font-weight: 600; min-height: 40px; display: flex; align-items: center; }
.md { padding: 0 0 .5rem 1rem; border-left: 2px solid var(--line); margin-left: .25rem; }
.md > :first-child { margin-top: 0; }
.md p, .md ul, .md ol { margin: .5rem 0; }
.md code { font: .9em ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--accent-soft); padding: .1em .3em; border-radius: 4px; }

.turn {
  --h: 210;
  margin: .5rem 0;
  padding: .5rem .75rem;
  background: var(--surface);
  border: 1px solid var(--line);
  border-left: 4px solid hsl(var(--h) 55% 55%);
  border-radius: 8px;
}
.turn-head { display: flex; align-items: center; gap: .6rem; margin-bottom: .15rem; }
.chip {
  display: inline-block;
  padding: .05rem .6rem;
  font-size: .85rem;
  font-weight: 600;
  line-height: 1.5;
  border-radius: 999px;
  background: hsl(var(--h) var(--chip-bg-s) var(--chip-bg-l));
  color: hsl(var(--h) var(--chip-fg-s) var(--chip-fg-l));
}
.ts { color: var(--muted); font-size: .8rem; font-variant-numeric: tabular-nums; }
.turn p { margin: 0; }

@media (max-width: 480px) {
  h1 { font-size: 1.35rem; }
  .bar-row { gap: .5rem; padding: .4rem .75rem; }
  .matches { padding-left: .75rem; padding-right: .75rem; }
  main { padding: 0 .75rem 4rem; }
  .turn { padding: .5rem .6rem; }
  .search button { padding: 0 .75rem; }
}

.who { margin-left: auto; color: var(--muted); font-size: .95rem; white-space: nowrap; }
.search + .who { margin-left: 0; }
.logout { margin: 0; }
.btn.quiet { color: var(--fg); background: var(--surface); border: 1px solid var(--line); font-weight: 500; }
.form { display: grid; gap: .9rem; max-width: 24rem; margin: 1rem 0; }
.form label { display: grid; gap: .25rem; font-weight: 600; }
.form input {
  min-height: 40px; padding: 0 .8rem; font: inherit; font-weight: 400; color: var(--fg);
  background: var(--surface); border: 1px solid var(--line); border-radius: 8px;
}
.form .btn { justify-self: start; }
.error { color: #b3261e; font-weight: 600; }
:root[data-theme="dark"] .error { color: #ff9b94; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .error { color: #ff9b94; } }
.actions { display: flex; flex-wrap: wrap; gap: .5rem; }
.actions form, main > form { margin: 0 0 .5rem; }
.notice { background: var(--accent-soft); border: 1px solid var(--line); border-radius: 10px; padding: .25rem 1rem; }
.invite { width: 100%; min-height: 40px; padding: 0 .6rem; font: inherit; color: var(--fg); background: var(--surface); border: 1px solid var(--line); border-radius: 8px; }
table { border-collapse: collapse; width: 100%; font-size: .95rem; }
th, td { text-align: left; padding: .4rem .5rem; border-bottom: 1px solid var(--line); }
`;