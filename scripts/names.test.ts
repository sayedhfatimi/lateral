// No names are left over from the sites this one was copied from (the Valeon docs sites: the
// object0 site and the Convex component sites). Every tracked file outside the vendored theme
// (themes/) and bun.lock is scanned for their repo, package and domain names, their env-name
// prefixes and their CSS class and custom-property prefixes. A hit fails, named `file:line`. The
// old names are spelled in pieces here so this file doesn't match itself.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

const j = (...parts: string[]) => parts.join("");

/** what is looked for, and how a hit is described */
const PATTERNS: [string, RegExp][] = [
  // repo, package and domain names
  ["the object0 name", new RegExp(j("object", "0"), "i")],
  ...["email", "access", "objects", "fleet"].map((c): [string, RegExp] => [
    `the convex-${c} name`,
    new RegExp(j("convex", "-", c), "i"),
  ]),
  // env names (O0_REF, CE_REPO, …)
  ["an O0_ env name", new RegExp(`\\b${j("O", "0")}_`)],
  ["a CE_ env name", new RegExp(`\\b${j("C", "E")}_`)],
  // CSS class and custom-property prefixes
  ["an o0- class", new RegExp(`(^|[^a-z0-9-])${j("o", "0")}-[a-z]`)],
  ["a ce- class", new RegExp(`(^|[^a-z0-9-])${j("c", "e")}-[a-z]`)],
  ["an --o0- property", new RegExp(`--${j("o", "0")}-`)],
  ["a --ce- property", new RegExp(`--${j("c", "e")}-`)],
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
