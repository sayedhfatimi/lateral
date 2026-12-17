// parseManifest against the fixture export (scripts/fixtures/export/, the shape valeon-figures'
// `./vf export` writes) and against every way a manifest can drift from it. Each refusal names
// the JSON path of what it refused, so a manifest from a future valeon-figures fails loudly.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseManifest, SLUG } from "./manifest";

const FIXTURE = join(import.meta.dir, "fixtures/export/manifest.json");

/** A fresh copy of the fixture manifest, as parsed JSON (never shared between tests). */
function raw(): {
  version: unknown;
  post: unknown;
  sheets: Record<string, unknown>[];
  [key: string]: unknown;
} {
  return JSON.parse(readFileSync(FIXTURE, "utf8"));
}

type Obj = Record<string, unknown>;
type Raw = ReturnType<typeof raw>;
/** sheets[i] of a raw manifest, to change in place */
const sheet = (m: Raw, i: number) => m.sheets[i] as Obj;
/** sheets[i].credit or sheets[i].files of a raw manifest, to change in place */
const part = (m: Raw, i: number, key: "credit" | "files") =>
  sheet(m, i)[key] as Obj;

/** The message parseManifest throws for `value`, or "" when it accepts it. */
function refusal(value: unknown): string {
  try {
    parseManifest(value);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

describe("parseManifest", () => {
  test("the fixture parses, as written", () => {
    const manifest = parseManifest(raw());
    expect(manifest.version).toBe(1);
    expect(manifest.post).toBe("LAT");
    expect(manifest.sheets.map((s) => s.slug)).toEqual([
      "integral-of-cos-cubed",
      "eulers-formula",
    ]);
    const [cos, euler] = manifest.sheets;
    expect(cos?.credit?.poser).toBe("@sonukg4india");
    expect(cos?.files.share).toBe("integral-of-cos-cubed/share.png");
    expect(euler?.credit).toBeNull();
    expect(euler?.files.share).toBeNull();
    expect(euler?.files.pdf).toBe("eulers-formula/sheet.pdf");
  });

  test("an empty collection parses", () => {
    const m = raw();
    m.sheets = [];
    expect(parseManifest(m).sheets).toEqual([]);
  });

  test("refuses anything but version 1", () => {
    for (const version of [2, 0, "1", null, undefined]) {
      const m = raw();
      m.version = version;
      expect(refusal(m)).toContain("version");
    }
  });

  test("refuses a manifest that isn't an object", () => {
    for (const value of [null, [], "x", 1])
      expect(refusal(value)).toContain("(the manifest): must be an object");
  });

  test("refuses an unknown top-level key, naming it", () => {
    const m = raw();
    m.generator = "vf 9";
    expect(refusal(m)).toContain("generator");
  });

  test("refuses an unknown sheet key, naming its path", () => {
    const m = raw();
    sheet(m, 1).colour = "red";
    const message = refusal(m);
    expect(message).toContain("sheets[1]");
    expect(message).toContain("colour");
  });

  test("refuses an unknown key in credit or files", () => {
    const a = raw();
    part(a, 0, "credit").likes = 3;
    expect(refusal(a)).toContain("sheets[0].credit");
    expect(refusal(a)).toContain("likes");
    const b = raw();
    part(b, 0, "files").thumb = "x/y.png";
    expect(refusal(b)).toContain("sheets[0].files");
    expect(refusal(b)).toContain("thumb");
  });

  test("refuses a missing field, naming its path", () => {
    for (const key of [
      "id",
      "slug",
      "title",
      "added",
      "caption",
      "alt",
      "credit",
      "files",
    ]) {
      const m = raw();
      delete sheet(m, 0)[key];
      expect([key, refusal(m)]).toEqual([
        key,
        expect.stringContaining(`sheets[0].${key}`),
      ]);
    }
  });

  test("refuses a bad slug", () => {
    for (const slug of ["Bad", "bad slug", "a--b", "-a", "a-", "", 3]) {
      const m = raw();
      sheet(m, 0).slug = slug;
      expect(refusal(m)).toContain("sheets[0].slug");
    }
  });

  test("refuses a bad title", () => {
    for (const title of [
      "",
      "  ",
      "two\nlines",
      "two\rlines",
      "x".repeat(81),
      7,
    ]) {
      const m = raw();
      sheet(m, 1).title = title;
      expect(refusal(m)).toContain("sheets[1].title");
    }
    const m = raw();
    sheet(m, 1).title = "x".repeat(80);
    expect(refusal(m)).toBe("");
  });

  test("accepts a leap day and an 80-character title of astral characters", () => {
    const m = raw();
    sheet(m, 1).added = "2024-02-29";
    sheet(m, 1).title = "𝑥".repeat(80);
    expect(refusal(m)).toBe("");
    sheet(m, 1).title = "𝑥".repeat(81);
    expect(refusal(m)).toContain("sheets[1].title");
  });

  test("refuses an added date that isn't a real ISO date", () => {
    for (const added of [
      "2026-13-01",
      "2026-02-30",
      "18/12/2026",
      "2026-1-01",
    ]) {
      const m = raw();
      sheet(m, 0).added = added;
      expect([added, refusal(m)]).toEqual([
        added,
        expect.stringContaining("sheets[0].added"),
      ]);
    }
  });

  test("refuses an id outside the post", () => {
    for (const id of ["EUL-F1", "LAT-1", "LAT-F", "lat-F1", "LAT-F1x"]) {
      const m = raw();
      sheet(m, 0).id = id;
      expect([id, refusal(m)]).toEqual([
        id,
        expect.stringContaining("sheets[0].id"),
      ]);
    }
  });

  test("refuses an empty caption; an empty alt passes (valeon-figures allows one)", () => {
    const ok = raw();
    sheet(ok, 0).alt = "";
    expect(refusal(ok)).toBe("");
    for (const key of ["caption"]) {
      const m = raw();
      sheet(m, 0)[key] = "";
      expect(refusal(m)).toContain(`sheets[0].${key}`);
    }
  });

  test("refuses a file path that is absolute, climbs out, or leaves the sheet's folder", () => {
    for (const pdf of [
      "/etc/passwd",
      "../integral-of-cos-cubed/sheet.pdf",
      "integral-of-cos-cubed/../x.pdf",
      "eulers-formula/sheet.pdf", // the other sheet's folder
      "integral-of-cos-cubed/sub/sheet.pdf",
      "integral-of-cos-cubed/.hidden.pdf",
      "integral-of-cos-cubed/sheet.png", // not a pdf
      "C:\\sheet.pdf",
      "",
    ]) {
      const m = raw();
      part(m, 0, "files").pdf = pdf;
      expect([pdf, refusal(m)]).toEqual([
        pdf,
        expect.stringContaining("sheets[0].files.pdf"),
      ]);
    }
  });

  test("refuses each file with the wrong kind, share included", () => {
    const cases: [string, string][] = [
      ["light", "integral-of-cos-cubed/sheet.light.png"],
      ["dark", "integral-of-cos-cubed/sheet.dark.pdf"],
      ["png", "integral-of-cos-cubed/sheet.svg"],
      ["share", "integral-of-cos-cubed/share.svg"],
    ];
    for (const [key, path] of cases) {
      const m = raw();
      part(m, 0, "files")[key] = path;
      expect(refusal(m)).toContain(`sheets[0].files.${key}`);
    }
  });

  test("share may be null but not missing", () => {
    const m = raw();
    delete part(m, 0, "files").share;
    expect(refusal(m)).toContain("sheets[0].files.share");
  });

  test("refuses a credit with a missing or malformed field", () => {
    const a = raw();
    delete part(a, 0, "credit").posted;
    expect(refusal(a)).toContain("sheets[0].credit.posted");
    const bad: [string, unknown][] = [
      ["poser", "sonukg4india"],
      ["poser", "@a-b"],
      ["poser", "@abcdefghijklmnop"],
      ["problem", "https://twitter.com/sonukg4india/status/1"],
      ["problem", "http://x.com/sonukg4india/status/1"],
      ["solution", "https://x.com/sayedhfatimi/status/12a"],
      ["solution", "https://x.com/sayedhfatimi/status/1?s=20"],
      ["posted", "16/01/2024"],
    ];
    for (const [key, value] of bad) {
      const m = raw();
      part(m, 0, "credit")[key] = value;
      expect([key, value, refusal(m)]).toEqual([
        key,
        value,
        expect.stringContaining(`sheets[0].credit.${key}`),
      ]);
    }
  });

  test("refuses duplicate slugs, naming both indices", () => {
    const m = raw();
    sheet(m, 1).slug = "integral-of-cos-cubed";
    // keep the files inside the (now shared) slug folder, so only the duplicate is wrong
    sheet(m, 1).files = {
      ...part(m, 0, "files"),
    };
    const message = refusal(m);
    expect(message).toContain("sheets[0]");
    expect(message).toContain("sheets[1]");
    expect(message).toContain("integral-of-cos-cubed");
  });

  test("refuses duplicate ids, naming both indices", () => {
    const m = raw();
    sheet(m, 1).id = "LAT-F4";
    sheet(m, 1).added = "2026-12-18";
    const message = refusal(m);
    expect(message).toContain("sheets[0]");
    expect(message).toContain("sheets[1]");
  });

  test("refuses sheets that aren't newest first", () => {
    const m = raw();
    m.sheets.reverse();
    expect(refusal(m)).toContain("sheets");
    expect(refusal(m)).toContain("newest first");
  });

  test("a tie on added is broken by figure number, highest first", () => {
    const m = raw();
    sheet(m, 1).added = "2026-12-18";
    expect(refusal(m)).toBe(""); // LAT-F4 before LAT-F2
    sheet(m, 1).id = "LAT-F10";
    expect(refusal(m)).toContain("newest first"); // LAT-F10 should come first
  });

  test("refuses a string with a lone surrogate, naming its path", () => {
    const m = raw();
    sheet(m, 1).caption = "broken \ud800 here.";
    expect(refusal(m)).toContain("sheets[1].caption");
  });

  test("refuses a post key that isn't one", () => {
    for (const post of ["", "lat", "LAT X", 1]) {
      const m = raw();
      m.post = post;
      expect(refusal(m)).toContain("post");
    }
  });
});

describe("SLUG", () => {
  test("is kebab-case, lower-case letters and digits", () => {
    for (const ok of ["a", "eulers-formula", "x2-y3", "integral-of-cos-ln-x"])
      expect(SLUG.test(ok)).toBe(true);
    for (const bad of ["", "A", "a_b", "a--b", "-a", "a-", "a b", "é"])
      expect(SLUG.test(bad)).toBe(false);
  });
});
