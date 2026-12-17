import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// The link checker (scripts/check-links.ts) on small fixtures. Copied from the Valeon docs sites' test of
// the same script; the site's own builds are tested in scripts/site.test.ts.
setDefaultTimeout(30_000);

const root = join(import.meta.dir, "..");
const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "lateral-links-test-"));
  temps.push(dir);
  return dir;
}

/** Writes `files` (path → contents) under a fresh temp dir and returns the dir. */
function fixture(files: Record<string, string>): string {
  const dir = tempDir();
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), contents);
  }
  return dir;
}

function checkLinks(dir: string) {
  const run = Bun.spawnSync(["bun", "scripts/check-links.ts", dir], {
    cwd: root,
  });
  return {
    code: run.exitCode,
    out: run.stdout.toString() + run.stderr.toString(),
  };
}

const page = (body: string) =>
  `<!doctype html><html><body>${body}</body></html>`;

describe("check-links", () => {
  test("reports a missing page", () => {
    const dir = fixture({
      "index.html": page(
        `<a href="/guides/">ok</a><a href="/nope/">missing</a><img src="/img/gone.png">`,
      ),
      "guides/index.html": page("guides"),
    });
    const { code, out } = checkLinks(dir);
    expect(code).not.toBe(0);
    expect(out).toContain("/nope/");
    expect(out).toContain("/img/gone.png");
    expect(out).not.toContain(`"/guides/"`);
  });

  test("reports a missing fragment", () => {
    const dir = fixture({
      "index.html": page(
        `<a href="/a/#here">ok</a><a href="/a/#gone">missing</a><a href="#top">self</a>`,
      ),
      "a/index.html": page(`<h2 id="here">Here</h2>`),
    });
    const { code, out } = checkLinks(dir);
    expect(code).not.toBe(0);
    expect(out).toContain("/a/#gone");
    expect(out).toContain("#top");
    expect(out).not.toContain("/a/#here");
  });

  test("accepts trailing-slash folders", () => {
    const dir = fixture({
      "index.html": page(
        `<a href="/a/">slash</a><a href="/a">bare</a><a href="a/b/">relative</a>`,
      ),
      "a/index.html": page(`<a href="../">up</a><a href="b/#x">down</a>`),
      "a/b/index.html": page(`<p id="x">x</p>`),
    });
    const { code, out } = checkLinks(dir);
    expect(out).toStartWith("ok:");
    expect(code).toBe(0);
  });

  test("ignores external links", () => {
    const dir = fixture({
      "index.html": page(
        `<a href="https://example.com/nope/">a</a><a href="http://example.com">b</a>` +
          `<a href="mailto:x@example.com">c</a><script src="//cdn.example.com/x.js"></script>`,
      ),
    });
    const { code, out } = checkLinks(dir);
    expect(out).toStartWith("ok:");
    expect(code).toBe(0);
  });
});
