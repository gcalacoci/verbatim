import { describe, expect, it } from "vitest";
import { yogurt } from "../src/adapters/yogurt.js";
import { fixtureNames, readFixture } from "./helpers.js";

describe("fixtures", () => {
  it("has at least 6 synthetic meetings", () => {
    expect(fixtureNames().length).toBeGreaterThanOrEqual(6);
  });
});

describe("yogurt round trip", () => {
  for (const name of fixtureNames()) {
    it(`render(parse(md)) === md for ${name}`, () => {
      const md = readFixture(name);
      expect(yogurt.render(yogurt.parse(md, { fileName: name }))).toBe(md);
    });
  }

  it("survives a JSON serialisation of the meeting", () => {
    const md = readFixture("calendar-three-speakers.md");
    const json = JSON.parse(JSON.stringify(yogurt.parse(md)));
    expect(yogurt.render(json)).toBe(md);
  });

  const odd: Record<string, string> = {
    "empty file": "",
    "only a newline": "\n",
    "no front matter": "# Title\n\n## Transcript\n\n**You** (0:01)\n\nHi\n",
    "no title": "---\nyogurt-id: x\n---\n\n## Transcript\n\n**You** (0:01)\n\nHi\n",
    "unknown preamble": "junk\n---\nyogurt-id: x\n---\nmore junk\n# T\n",
    "turn on same line": "# T\n\n## Transcript\n\n**You** (0:01) Hello\n",
    "padded timestamp": "# T\n\n## Transcript\n\n**You** (00:05)\n\nHi\n",
    "text before first turn": "# T\n\n## Transcript\n\nstray line\n\n**You** (0:01)\n\nHi\n",
    "unterminated front matter": "---\nyogurt-id: x\n# T\n",
    "mixed line endings": "# T\r\n\n## Transcript\r\n\n**You** (0:01)\r\n\nHi\n",
    "trailing blank lines": "# T\n\n## Transcript\n\n**You** (0:01)\n\nHi\n\n\n",
    "turn header inside summary": "# T\n\n## Summary\n\n**You** (0:05)\n\n## Transcript\n",
  };
  for (const [label, md] of Object.entries(odd)) {
    it(`round-trips odd input: ${label}`, () => {
      expect(yogurt.render(yogurt.parse(md))).toBe(md);
    });
  }
});

describe("yogurt parse", () => {
  it("reads an impromptu call", () => {
    const m = yogurt.parse(readFixture("impromptu-you-them.md"), {
      fileName: "2026-02-10 14-30 Quick sync about the demo.md",
    });
    expect(m.title).toBe("Quick sync about the demo");
    expect(m.attendees).toEqual([]);
    expect(m.sourceId).toBe("7c1e0a52-0001-4a11-9a01-aaaaaaaaaaa1");
    expect(m.transcript).toEqual([
      { speaker: "You", start_ms: 3000, end_ms: 7000, text: "Hi, can you hear me?" },
      { speaker: "Them", start_ms: 7000, end_ms: 15000, text: "Yes, loud and clear." },
      { speaker: "You", start_ms: 15000, end_ms: null, text: "Great, let's start with the demo." },
    ]);
    expect(m.summary_md).toContain("Ana Rossi will send the demo link.");
    expect(m.my_notes_md).toBe("");
  });

  it("fills started_at and ended_at for an impromptu call from the file name and last turn", () => {
    const m = yogurt.parse(readFixture("impromptu-you-them.md"), {
      fileName: "2026-02-10 14-30 Quick sync about the demo.md",
    });
    expect(m.started_at).toMatch(/^2026-02-10T14:30/);
    expect(m.ended_at).not.toBeNull();
    expect(new Date(m.ended_at!).getTime() - new Date(m.started_at!).getTime()).toBe(15000);
  });

  it("reads calendar-linked front matter, three speakers, notes and sections", () => {
    const m = yogurt.parse(readFixture("calendar-three-speakers.md"));
    expect(m.started_at).toBe("2026-03-04T10:00:00.000Z");
    expect(m.ended_at).toBe("2026-03-04T10:45:00.000Z");
    expect(m.title).toBe("Weekly sync: planning");
    expect(m.attendees).toEqual(["Ana Rossi", "Bruno Verdi"]);
    expect(new Set(m.transcript.map((t) => t.speaker))).toEqual(
      new Set(["Ana Rossi", "Bruno Verdi", "You"]),
    );
    expect(m.my_notes_md).toBe("Remember to book the room.");
    expect(m.summary_md).toContain("Short summary line.");
    expect(m.summary_md).toContain("Ship on Tuesday.");
    expect(m.summary_md).not.toContain("book the room");
  });

  it("keeps unknown front matter keys and their order", () => {
    const m = yogurt.parse(readFixture("calendar-three-speakers.md"));
    const keys = m.layout.frontMatter!.map((e) => e.key);
    expect(keys).toContain("custom-key");
    expect(keys.indexOf("date")).toBeLessThan(keys.indexOf("folders"));
  });

  it("keeps paragraph breaks inside a turn", () => {
    const m = yogurt.parse(readFixture("multi-paragraph.md"));
    expect(m.transcript[0]!.text).toBe(
      "First paragraph of a long answer.\n\nSecond paragraph, after a blank line.\n\n\nThird paragraph after two blank lines.",
    );
    expect(m.transcript[0]!.end_ms).toBe(90000);
  });

  it("reads h:mm:ss timestamps", () => {
    const m = yogurt.parse(readFixture("long-call.md"));
    const last = m.transcript.at(-1)!;
    expect(last.start_ms).toBe((2 * 3600 + 1 * 60 + 38) * 1000);
    expect(last.end_ms).toBeNull();
    expect(m.transcript.length).toBe(40);
  });

  it("applies the end_ms rule: next turn start, last null", () => {
    const m = yogurt.parse(readFixture("long-call.md"));
    m.transcript.forEach((t, i) => {
      const next = m.transcript[i + 1];
      expect(t.end_ms).toBe(next ? next.start_ms : null);
    });
  });

  it("keeps odd characters in text", () => {
    const m = yogurt.parse(readFixture("odd-characters.md"));
    expect(m.transcript[0]!.text).toContain("**double stars**");
    expect(m.transcript[0]!.text).toContain("日本語");
    expect(m.transcript.length).toBe(2);
  });

  it("detects its own files and rejects others", () => {
    expect(yogurt.detect("a.md", readFixture("impromptu-you-them.md"))).toBe(true);
    expect(yogurt.detect("a.md", "# just a note\n")).toBe(false);
    expect(yogurt.detect("a.txt", readFixture("impromptu-you-them.md"))).toBe(false);
  });

  it("falls back to a path hash id when the front matter has no yogurt-id", () => {
    const m = yogurt.parse("# T\n\n## Transcript\n\n**You** (0:01)\n\nHi\n", { fileName: "x.md" });
    expect(m.sourceId).toBeNull();
  });
});
