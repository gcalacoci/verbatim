import { describe, expect, it } from "vitest";
import {
  dayKey,
  formatDateTime,
  formatDuration,
  highlightHtml,
  makeSnippet,
  plainText,
  renderSummary,
  searchRegex,
  speakerHue,
} from "../src/view.js";

describe("time", () => {
  const d = new Date("2026-12-15T10:47:00Z");
  it("formats in the display zone", () => {
    expect(formatDateTime(d, "UTC")).toBe("Tue 15 Dec 2026, 10:47");
    expect(formatDateTime(d, "Europe/Rome")).toBe("Tue 15 Dec 2026, 11:47");
    expect(formatDateTime(new Date("2026-07-01T22:30:00Z"), "Europe/Rome")).toBe("Thu 2 Jul 2026, 00:30");
  });
  it("says so when there is no date", () => {
    expect(formatDateTime(null, "UTC")).toBe("no date");
  });
  it("keys days by the display zone", () => {
    const late = new Date("2026-03-04T23:30:00Z");
    expect(dayKey(late, "UTC")).toBe("2026-03-04");
    expect(dayKey(late, "Europe/Rome")).toBe("2026-03-05");
  });
  it("formats durations", () => {
    expect(formatDuration(null)).toBe("");
    expect(formatDuration(20_000)).toBe("1 min");
    expect(formatDuration(42 * 60_000)).toBe("42 min");
    expect(formatDuration((2 * 3600 + 1 * 60 + 38) * 1000)).toBe("2 h 2 min");
    expect(formatDuration(3600_000)).toBe("1 h");
  });
});

describe("search terms", () => {
  it("builds whole-word, case-insensitive matching and ignores operators", () => {
    const re = searchRegex('Budget "two items" -skip or')!;
    expect("The BUDGET, two items; skip").toMatch(re);
    const found = [..."budgets budget items skip".matchAll(re)].map((m) => m[0]);
    expect(found).toEqual(["budget", "items"]);
  });
  it("returns null when nothing is searchable", () => {
    expect(searchRegex("  ")).toBeNull();
    expect(searchRegex("!! ??")).toBeNull();
  });
});

describe("highlightHtml", () => {
  it("escapes first, then marks: a script tag stays inert", () => {
    const re = searchRegex("script alert")!;
    const escaped = "&lt;script&gt;alert(1)&lt;/script&gt;";
    const out = highlightHtml(escaped, re);
    expect(out).toBe("&lt;<mark>script</mark>&gt;<mark>alert</mark>(1)&lt;/<mark>script</mark>&gt;");
    expect(out).not.toMatch(/<script/i);
  });
  it("never marks inside tags or entities and numbers hits in order", () => {
    const re = searchRegex("amp href a")!;
    const counter = { n: 0 };
    const out = highlightHtml('<a href="x">a &amp; b</a>', re, counter);
    expect(out).toBe('<a href="x"><mark id="hit-1">a</mark> &amp; b</a>');
    expect(counter.n).toBe(1);
  });
});

describe("summary markdown", () => {
  it("renders markdown and escapes raw HTML", () => {
    const html = renderSummary("**Bold** and <script>alert(1)</script>\n\n<img src=x onerror=1>", null);
    expect(html).toContain("<strong>Bold</strong>");
    expect(html).not.toMatch(/<script|<img/i);
    expect(html).toContain("&lt;script&gt;");
  });
  it("blocks javascript: links", () => {
    expect(renderSummary("[x](javascript:alert(1))", null)).not.toContain("href=");
  });
  it("wraps each ## section in an open <details>", () => {
    const html = renderSummary("intro\n\n## One\n\n- a\n- b\n\n## Two\n\ntext", null);
    expect(html.match(/<details open>/g)).toHaveLength(2);
    expect(html).toContain("<summary>One</summary>");
    expect(html).toContain("<summary>Two</summary>");
    expect(html).not.toContain("##");
    expect(html.indexOf("intro")).toBeLessThan(html.indexOf("<details"));
  });
  it("highlights inside the summary and counts hits", () => {
    const counter = { n: 0 };
    const html = renderSummary("## Plan\n\nShip the budget, then review budget.", searchRegex("budget"), counter);
    expect(counter.n).toBe(2);
    expect(html).toContain('<mark id="hit-1">budget</mark>');
    expect(html).toContain('<mark id="hit-2">budget</mark>');
  });
  it("plainText drops markup", () => {
    expect(plainText("## Head\n\n**Bold** `code` &amp; <b>x</b>\n\n- item")).toBe("Head Bold code & <b>x</b> item");
  });
});

describe("snippets", () => {
  it("cuts a window around the first match with ranges into the plain text", () => {
    const text = "word ".repeat(60) + "needle " + "tail ".repeat(60);
    const s = makeSnippet(text, searchRegex("needle")!);
    expect(s.text.length).toBeLessThan(260);
    expect(s.text.startsWith("…")).toBe(true);
    expect(s.text.endsWith("…")).toBe(true);
    expect(s.matches).toHaveLength(1);
    const [a, b] = s.matches[0]!;
    expect(s.text.slice(a, b)).toBe("needle");
  });
  it("keeps raw markers out of the text", () => {
    const s = makeSnippet("a <b>x</b> [[y]] **z** needle", searchRegex("needle")!);
    expect(s.text).toContain("[[y]]"); // plain text is verbatim; marking is done by the view
    expect(s.matches).toEqual([[s.text.indexOf("needle"), s.text.indexOf("needle") + 6]]);
  });
});

describe("speaker colour", () => {
  it("is deterministic, in range, and differs between labels", () => {
    expect(speakerHue("Ana Rossi")).toBe(speakerHue("Ana Rossi"));
    expect(speakerHue("Ana Rossi")).toBeGreaterThanOrEqual(0);
    expect(speakerHue("Ana Rossi")).toBeLessThan(360);
    expect(speakerHue("Ana Rossi")).not.toBe(speakerHue("Bruno Verdi"));
  });
});
