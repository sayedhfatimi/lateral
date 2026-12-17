// The files copied from Hextra (themes/hextra, pinned at v0.13.0) differ from the theme's files
// only where they say so. For each copy, a line diff against the theme's file must be made of
// hunks that each carry a `lateral` marker, and the theme lines those hunks replace must be
// exactly the ones pinned below. A Hextra bump that changes one of these files upstream fails
// here: port the upstream change into the copy (keeping the marked changes), then update the
// pinned lines.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const MARKER = "lateral";

/** copy (from the repo root) → the theme file it comes from (from themes/hextra/) and the theme
 *  lines it replaces */
const COPIES: Record<string, { theme: string; replaces: string[] }> = {
  // the search index, with the sheet pages (front matter only, no content) put back in
  "assets/json/search-data.json": {
    theme: "assets/json/search-data.json",
    replaces: [],
  },
  // the home page and /sheets/: the theme's home layout with the gallery under the content
  "layouts/home.html": { theme: "layouts/home.html", replaces: [] },
  "layouts/sheets/list.html": { theme: "layouts/home.html", replaces: [] },
  // a sheet's page: the theme's single layout with the sheet in place of the content
  "layouts/sheets/single.html": {
    theme: "layouts/single.html",
    replaces: ["{{ .Content }}"],
  },
};

type Hunk = { removed: string[]; added: string[] };

/** The hunks of a longest-common-subsequence line diff from `from` to `to`. */
function diff(from: string[], to: string[]): Hunk[] {
  const n = from.length;
  const m = to.length;
  // common[i][j]: the LCS length of from[i..] and to[j..]
  const common = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      common[i][j] =
        from[i] === to[j]
          ? common[i + 1][j + 1] + 1
          : Math.max(common[i + 1][j], common[i][j + 1]);
  const hunks: Hunk[] = [];
  let hunk: Hunk | undefined;
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && from[i] === to[j]) {
      hunk = undefined;
      i++;
      j++;
      continue;
    }
    if (!hunk) {
      hunk = { removed: [], added: [] };
      hunks.push(hunk);
    }
    if (j < m && (i === n || common[i][j + 1] >= common[i + 1][j]))
      hunk.added.push(to[j++] ?? "");
    else hunk.removed.push(from[i++] ?? "");
  }
  return hunks;
}

const lines = (path: string) => readFileSync(path, "utf8").split("\n");

describe("Hextra copies", () => {
  for (const [copy, { theme, replaces }] of Object.entries(COPIES)) {
    test(`${copy} is themes/hextra/${theme} plus marked changes`, () => {
      const hunks = diff(
        lines(join(root, "themes/hextra", theme)),
        lines(join(root, copy)),
      );
      const unmarked = hunks
        .filter((hunk) => !hunk.added.some((line) => line.includes(MARKER)))
        .map((hunk) => [
          ...hunk.removed.map((line) => `- ${line}`),
          ...hunk.added.map((line) => `+ ${line}`),
        ]);
      expect(unmarked).toEqual([]);
      expect(
        hunks.flatMap((hunk) => hunk.removed.map((l) => l.trim())),
      ).toEqual(replaces);
    });
  }
});
