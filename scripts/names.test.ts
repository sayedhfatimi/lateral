// No names are left over from the sites this one was copied from (the Valeon docs sites: the
// desktop S3 manager's site and the Convex component sites). Every tracked file outside the
// vendored theme (themes/) and bun.lock, this one included, is scanned for their repo, package
// and domain names, their env-name prefixes and their CSS class and custom-property prefixes. A
// hit fails, named `file:line`. The old names are spelled in pieces here, labels too, so this
// file doesn't match itself.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

const j = (...parts: string[]) => parts.join("");
const O0 = j("o", "0");
const CE = j("c", "e");

/** what is looked for, and how a hit is described */
const PATTERNS: [string, RegExp][] = [
  // repo, package and domain names
  [`the ${j("object", "0")} name`, new RegExp(j("object", "0"), "i")],
  ...["email", "access", "objects", "fleet"].map((c): [string, RegExp] => [
    `the ${j("convex", "-")}${c} name`,
    new RegExp(j("convex", "-", c), "i"),
  ]),
  // env names: the two-letter prefixes, upper-case, then an underscore
  [`an ${O0.toUpperCase()}_ env name`, new RegExp(`\\b${O0.toUpperCase()}_`)],
  [`a ${CE.toUpperCase()}_ env name`, new RegExp(`\\b${CE.toUpperCase()}_`)],
  // CSS class and custom-property prefixes (not inside a longer word: "nice-one", "Ice-cream")
  [`an ${O0}- class`, new RegExp(`(^|[^A-Za-z0-9-])${O0}-[a-z]`)],
  [`a ${CE}- class`, new RegExp(`(^|[^A-Za-z0-9-])${CE}-[a-z]`)],
  [`an --${O0}- property`, new RegExp(`--${O0}-`)],
  [`a --${CE}- property`, new RegExp(`--${CE}-`)],
];

function trackedFiles(): string[] {
  const out = Bun.spawnSync(["git", "ls-files", "-z"], { cwd: root });
  expect(out.exitCode).toBe(0);
  return out.stdout
    .toString()
    .split("\0")
    .filter(
      (f) =>
        f &&
        !f.startsWith("themes/") &&
        !f.startsWith("node_modules/") &&
        f !== "bun.lock",
    );
}

test("the patterns catch every leftover form", () => {
  const leftovers = [
    j("object", "0-site"),
    j("https://", "object", "0.dev/"),
    j("convex", "-email", "-site"),
    j("O", "0_REF=main"),
    j("C", "E_REPO"),
    j('class="', "o0", '-footer"'),
    j('class="', "ce", '-home"'),
    j(".", "ce", "-ref .content"),
    j("var(--", "ce", "-error)"),
    j("var(--", "o0", "-x)"),
  ];
  for (const text of leftovers)
    expect([text, PATTERNS.some(([, re]) => re.test(text))]).toEqual([
      text,
      true,
    ]);
  // and leaves Lateral's own words alone
  for (const text of [
    "lateral-footer",
    "--valeon-bg",
    "piece-wise",
    "ICE_AGE",
    "nice-one",
  ])
    expect([text, PATTERNS.some(([, re]) => re.test(text))]).toEqual([
      text,
      false,
    ]);
});

test("no tracked file outside themes/ carries a sibling site's name", () => {
  const files = trackedFiles();
  expect(files.length).toBeGreaterThan(0);
  const hits: string[] = [];
  for (const file of files) {
    const text = readFileSync(join(root, file), "utf8");
    if (text.includes("\0")) continue; // binary
    text.split("\n").forEach((line, i) => {
      for (const [what, re] of PATTERNS)
        if (re.test(line))
          hits.push(`${file}:${i + 1}: ${what}: ${line.trim().slice(0, 120)}`);
    });
  }
  expect(hits).toEqual([]);
});
