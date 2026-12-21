// The built site: each test builds a temp copy of the repo with scripts/build.sh, the fixture
// export (scripts/fixtures/export/) synced in by syncSheets, so the repo's own content/, static/
// and public/ are never touched. Needs the pinned Hugo (scripts/install-hugo.sh) and the network:
// Hextra fetches KaTeX's stylesheet from jsdelivr at build time for pages with maths.
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { syncSheets } from "./sync-sheets";

// Hugo builds, the first one fetching KaTeX's stylesheet: well past bun's default 5 seconds.
setDefaultTimeout(120_000);

const root = join(import.meta.dir, "..");
const HUGO = join(root, ".bin/hugo");
const hasHugo = existsSync(HUGO);
if (!hasHugo)
  console.warn(
    "site.test.ts: .bin/hugo is missing, so the site's build tests are skipped. Run scripts/install-hugo.sh.",
  );

/** what a temp copy of the site needs to build */
const SITE_FILES = [
  "hugo.toml",
  "package.json",
  "content",
  "layouts",
  "assets",
  "static",
  "themes",
  "scripts",
];
const FIXTURE = join(import.meta.dir, "fixtures/export");
const COS = "integral-of-cos-cubed";
const EULER = "eulers-formula";
const SITE = "https://lateralmaths.dev/";

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "lateral-site-test-"));
  temps.push(dir);
  return dir;
}

type Obj = Record<string, unknown>;

interface Build {
  code: number;
  out: string;
  site: string;
  /** a built file's text */
  pub: (path: string) => string;
}

/**
 * Builds a temp copy of the site. `sheets` edits the fixture's manifest before it is synced in
 * (null: no sheets at all); `env` goes to build.sh.
 */
function build(
  options: {
    sheets?: ((manifest: { sheets: Obj[] }) => void) | null;
    env?: Record<string, string>;
    /** files (path → contents) written into the copy before the build */
    files?: Record<string, string>;
  } = {},
): Build {
  const site = tempDir();
  for (const name of SITE_FILES)
    if (existsSync(join(root, name)))
      cpSync(join(root, name), join(site, name), { recursive: true });
  // the repo's own synced sheets never take part: the fixture is the collection
  rmSync(join(site, "static/sheets"), { recursive: true, force: true });
  for (const entry of readdirSync(join(site, "content/sheets")))
    if (entry !== "_index.md") rmSync(join(site, "content/sheets", entry));
  if (options.sheets !== null) {
    const exported = tempDir();
    cpSync(FIXTURE, exported, { recursive: true });
    const path = join(exported, "manifest.json");
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    options.sheets?.(manifest);
    writeFileSync(path, JSON.stringify(manifest));
    syncSheets(exported, site);
  }
  for (const [path, contents] of Object.entries(options.files ?? {})) {
    mkdirSync(dirname(join(site, path)), { recursive: true });
    writeFileSync(join(site, path), contents);
  }
  const run = Bun.spawnSync([join(site, "scripts/build.sh")], {
    cwd: site,
    env: {
      ...process.env,
      HUGO,
      // build.sh runs Hugo with --quiet, which hides warnings: here any warning fails the build
      HUGO_PANICONWARNING: "true",
      // no beacon from the caller's shell: a test that wants it passes it
      HUGO_CF_BEACON_TOKEN: "",
      PREVIEW_BASE_URL: "",
      ...options.env,
    },
  });
  return {
    code: run.exitCode,
    out: run.stdout.toString() + run.stderr.toString(),
    site,
    pub: (path) => readFileSync(join(site, "public", path), "utf8"),
  };
}

/** The fixture build, built once and shared by the tests that only read it. */
let fixtureBuild: Build | undefined;
function fixture(): Build {
  fixtureBuild ??= build();
  return fixtureBuild;
}

/** Every `<meta property|name="key" [media="…"] content="…">` value in a page, trimmed (Hextra
 *  spreads some over several lines). */
function metas(html: string, key: string): string[] {
  const re = new RegExp(
    `<meta\\s+(?:property|name)="${key}"(?:\\s+media="[^"]*")?\\s+content="([^"]*)"`,
    "g",
  );
  return [...html.matchAll(re)].map((m) => (m[1] ?? "").trim());
}

/** The sheet links of the gallery on a page, in order. */
function galleryOrder(html: string): string[] {
  const gallery = /<ul class="lateral-gallery">([\s\S]*?)<\/ul>/.exec(html);
  return [
    ...(gallery?.[1] ?? "").matchAll(/<a class="lateral-tile" href="([^"]*)"/g),
  ].map((m) => m[1] ?? "");
}

describe.skipIf(!hasHugo)("the site", () => {
  test("builds with no warnings, and the links resolve", () => {
    const { code, out, site } = fixture();
    expect(out).not.toMatch(/WARN|ERROR/);
    expect(code).toBe(0);
    const links = Bun.spawnSync(
      ["bun", "scripts/check-links.ts", join(site, "public")],
      { cwd: root },
    );
    expect(links.stdout.toString() + links.stderr.toString()).toStartWith(
      "ok:",
    );
    expect(links.exitCode).toBe(0);
    expect(fixture().pub("version.txt")).toBe(
      `${JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version}\n`,
    );
  });

  test("a warning fails the test builds (so the builds above have none)", () => {
    const probe = {
      "layouts/_partials/custom/page-end.html": '{{ warnf "probe" }}',
    };
    // --quiet prints nothing, so the warning is shown to be the cause by the same build passing
    // without HUGO_PANICONWARNING
    expect(build({ sheets: null, files: probe }).code).not.toBe(0);
    const allowed = build({
      sheets: null,
      files: probe,
      env: { HUGO_PANICONWARNING: "false" },
    });
    expect(allowed.code).toBe(0);
  });

  test("builds with no sheets, and the gallery says so", () => {
    const { code, out, pub } = build({ sheets: null });
    expect(out).not.toMatch(/WARN|ERROR/);
    expect(code).toBe(0);
    for (const path of ["index.html", "sheets/index.html"]) {
      expect(pub(path)).toContain('<p class="lateral-empty">');
      expect(pub(path)).not.toContain("lateral-gallery");
    }
  });

  test("gallery is newest first, on the home page and the sheets page", () => {
    const { pub } = fixture();
    const expected = [`/sheets/${COS}/`, `/sheets/${EULER}/`];
    expect(galleryOrder(pub("index.html"))).toEqual(expected);
    expect(galleryOrder(pub("sheets/index.html"))).toEqual(expected);
    // order is the manifest's, not the date's: an older date first stays first
    const swapped = build({
      sheets: (m) => {
        // EULER newest by figure number on a shared date
        (m.sheets[0] as Obj).added = "2026-12-17";
        (m.sheets[1] as Obj).id = "LAT-F9";
        m.sheets.reverse();
      },
    });
    expect(swapped.code).toBe(0);
    expect(galleryOrder(swapped.pub("index.html"))).toEqual([
      `/sheets/${EULER}/`,
      `/sheets/${COS}/`,
    ]);
  });

  test("the home page has the introduction above the gallery", () => {
    const home = fixture().pub("index.html");
    const intro = home.indexOf('<div class="content">');
    expect(intro).toBeGreaterThan(0);
    expect(intro).toBeLessThan(home.indexOf("lateral-gallery"));
  });

  test("sheet page carries both images, alt and caption", () => {
    const html = fixture().pub(`sheets/${EULER}/index.html`);
    const altAttr =
      "A proof of Euler&#39;s formula: e to the i theta equals cos theta plus i sin theta.";
    expect(html).toContain(
      `<img class="sheet-light" src="/sheets/${EULER}/sheet.light.svg" alt="${altAttr}"`,
    );
    expect(html).toContain(
      `<img class="sheet-dark" src="/sheets/${EULER}/sheet.dark.svg" alt="${altAttr}"`,
    );
    expect(html).toContain('<p class="lateral-caption">');
    expect(html).toContain("from a function whose derivative is zero.");
    expect(html).toMatch(/<h1[^>]*>Euler(&rsquo;|’|&#39;|')s formula<\/h1>/);
    // downloads: the A4 PDF and the PNG; no 4:5 image for this sheet
    expect(html).toContain(`href="/sheets/${EULER}/sheet.pdf"`);
    expect(html).toContain(`href="/sheets/${EULER}/sheet.png"`);
    expect(html).not.toContain("4:5 image");
    expect(fixture().pub(`sheets/${COS}/index.html`)).toContain(
      `<a href="/sheets/${COS}/share.png" download>4:5 image</a>`,
    );
    // the licence and the citation
    expect(html).toContain(
      'Sheet licensed <a href="https://creativecommons.org/licenses/by/4.0/"',
    );
    expect(html).toContain(
      `Cite as: Lateral, “Euler&#39;s formula”, ${SITE}sheets/${EULER}/ (2026), CC BY 4.0.`,
    );
  });

  test("caption maths renders with KaTeX", () => {
    for (const slug of [COS, EULER]) {
      const html = fixture().pub(`sheets/${slug}/index.html`);
      expect([
        slug,
        /<link rel="stylesheet" href="\/css\/katex[^"]*\.css"/.test(html),
      ]).toEqual([slug, true]);
      expect(html).toContain('<span class="katex">');
      expect(html).not.toContain("$e^{i");
    }
    // the home page has no maths, so no KaTeX
    expect(fixture().pub("index.html")).not.toContain("katex");
  });

  test("caption html is safe", () => {
    const caption = 'He said "x\\\\y" & <b>$e^{i\\pi}+1=0$</b>: done.';
    const { code, out, pub } = build({
      sheets: (m) => {
        (m.sheets[1] as Obj).caption = caption;
      },
      // Hugo warns that it dropped the raw HTML, which is the point
      env: { HUGO_PANICONWARNING: "false" },
    });
    expect(out).not.toMatch(/ERROR/);
    expect(code).toBe(0);
    const html = pub(`sheets/${EULER}/index.html`);
    const shown = /<p class="lateral-caption">([\s\S]*?)<\/p>/.exec(html)?.[1];
    expect(shown).toBeString();
    expect(shown).not.toContain("<b>");
    expect(shown).toContain("&amp;");
    expect(shown).toContain('<span class="katex">');
    // the meta description is the caption without $, as text
    expect(metas(html, "description")[0]).toContain("e^{i\\pi}&#43;1=0: done.");
    expect(html).not.toMatch(/content="[^"]*<b>/);
  });

  test("credit line only for X problems", () => {
    const cos = fixture().pub(`sheets/${COS}/index.html`);
    expect(cos).toContain(
      'Problem posed by <a href="https://x.com/sonukg4india/status/1" target="_blank" rel="noreferrer">@sonukg4india</a> on X; <a href="https://x.com/sayedhfatimi/status/1747164600204775785" target="_blank" rel="noreferrer">solution</a> first posted by @sayedhfatimi on <time datetime="2024-01-16">16 January 2024</time>.',
    );
    const euler = fixture().pub(`sheets/${EULER}/index.html`);
    expect(euler).not.toContain("lateral-credit");
    expect(euler).not.toContain("Problem posed by");
  });

  test("og image falls back to the A4 png, and uses share.png otherwise", () => {
    const cos = fixture().pub(`sheets/${COS}/index.html`);
    expect(metas(cos, "og:image")).toEqual([`${SITE}sheets/${COS}/share.png`]);
    expect(metas(cos, "twitter:image")).toEqual([
      `${SITE}sheets/${COS}/share.png`,
    ]);
    expect(metas(cos, "twitter:card")).toEqual(["summary_large_image"]);
    const euler = fixture().pub(`sheets/${EULER}/index.html`);
    expect(metas(euler, "og:image")).toEqual([
      `${SITE}sheets/${EULER}/sheet.png`,
    ]);
    // the image's alt text is the sheet's alt
    expect(metas(euler, "og:image:alt")).toEqual([
      "A proof of Euler&#39;s formula: e to the i theta equals cos theta plus i sin theta.",
    ]);
    expect(metas(euler, "twitter:image:alt")).toHaveLength(1);
    // the description: the caption without its $ delimiters, TeX left
    const description =
      "Euler&#39;s formula, e^{i\\theta} = \\cos\\theta &#43; i\\sin\\theta, from a function whose derivative is zero.";
    expect(metas(euler, "og:description")).toEqual([description]);
    expect(metas(euler, "description")).toEqual([description]);
    expect(metas(euler, "twitter:description")).toEqual([description]);
  });

  test("grounds match the sheets", () => {
    const { site } = fixture();
    const css = readdirSync(join(site, "public/css"), { recursive: true })
      .map(String)
      .filter((f) => f.endsWith(".css") && !f.includes("katex"))
      .map((f) => readFileSync(join(site, "public/css", f), "utf8"))
      .join("\n");
    expect(css).toMatch(/--valeon-bg:#f2f8f4/i);
    expect(css).toMatch(/--valeon-bg:#161d19/i);
    expect(css).toMatch(/--hx-color-white:var\(--valeon-bg\)/);
    expect(css).toMatch(/--hx-color-dark:var\(--valeon-bg\)/);
    expect(css).toMatch(/--valeon-accent:#a08022/i);
    expect(css).toMatch(/--valeon-accent:#d8b95a/i);
    const home = fixture().pub("index.html");
    expect(metas(home, "theme-color")).toEqual(["#F2F8F4", "#161D19"]);
  });

  test("sheets contrast with the page: dark sheet on the light site, light sheet on the dark site, light on paper", () => {
    const { site } = fixture();
    const css = readdirSync(join(site, "public/css"), { recursive: true })
      .map(String)
      .filter((f) => f.endsWith(".css") && !f.includes("katex"))
      .map((f) => readFileSync(join(site, "public/css", f), "utf8"))
      .join("\n")
      .replace(/\s+/g, "");
    // whitespace is stripped, so ".dark .sheet-light" reads ".dark.sheet-light"; a bare rule starts
    // after "}" (or the file's start), which the descendant rules never do
    // light site (no html.dark): the light sheet is hidden, the dark one shown
    expect(css).toMatch(/(^|\})\.sheet-light\{display:none\}/);
    expect(css).not.toMatch(/(^|\})\.sheet-dark\{display:none\}/);
    // dark site: the reverse
    expect(css).toContain(".dark.sheet-light{display:block}");
    expect(css).toContain(".dark.sheet-dark{display:none}");
    // print: the light sheet whatever the screen's theme
    expect(css).toMatch(/@mediaprint\{[^@]*\.sheet-light\{display:block\}/);
    expect(css).toMatch(/@mediaprint\{[^@]*\.sheet-dark\{display:none\}/);
  });

  test("beacon only with the token, once, without integrity=", () => {
    const beacon = `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "t0ken"}'></script>`;
    const withToken = build({ env: { HUGO_CF_BEACON_TOKEN: "t0ken" } });
    expect(withToken.code).toBe(0);
    for (const [b, token] of [
      [withToken, "t0ken"],
      [fixture(), ""],
    ] as const)
      for (const path of [
        "index.html",
        `sheets/${COS}/index.html`,
        "about/index.html",
        "404.html",
      ]) {
        const html = b.pub(path);
        const tags = html.match(/<script[^>]*cloudflareinsights[^>]*>/g) ?? [];
        expect([path, token, tags.length]).toEqual([
          path,
          token,
          token ? 1 : 0,
        ]);
        if (token) {
          expect(html).toContain(beacon);
          expect(tags[0]).not.toContain("integrity=");
        }
      }
  });

  test("preview builds are noindex, with the preview's address", () => {
    const base = "https://preview-lateral.example.workers.dev/";
    const { code, out, pub } = build({ env: { PREVIEW_BASE_URL: base } });
    expect(out).not.toMatch(/ERROR/);
    expect(code).toBe(0);
    expect(pub("_headers")).toEndWith("/*\n  X-Robots-Tag: noindex\n");
    const html = pub(`sheets/${COS}/index.html`);
    expect(html).toContain(
      `<link rel="canonical" href="${base}sheets/${COS}/"`,
    );
    expect(metas(html, "og:image")).toEqual([`${base}sheets/${COS}/share.png`]);
    expect(html).not.toContain(SITE);
    // a production build's _headers has no such rule
    expect(fixture().pub("_headers")).not.toContain("X-Robots-Tag");
  });

  test("a PREVIEW_BASE_URL without https:// or the trailing slash is refused", () => {
    for (const url of ["http://x.example/", "https://x.example"]) {
      const { code, out } = build({
        sheets: null,
        env: { PREVIEW_BASE_URL: url },
      });
      expect(code).not.toBe(0);
      expect(out).toContain("PREVIEW_BASE_URL");
    }
  });

  test("404 page", () => {
    const html = fixture().pub("404.html");
    // the site's navbar, palette and footer, not Hextra's standalone white/black page
    expect(html).toContain('href="/about/"');
    expect(html).toContain("css/compiled/main");
    expect(html).not.toContain("background: #fff");
    expect(html).toContain("lateral-footer");
    expect(html).toContain('<a href="/">');
  });

  test("the search index has every sheet's title and caption", () => {
    const { site } = fixture();
    const files = readdirSync(join(site, "public"), { recursive: true })
      .map(String)
      .filter((f) => /search-data.*\.json$/.test(f));
    expect(files.length).toBe(1);
    const index = JSON.parse(
      readFileSync(join(site, "public", files[0] ?? ""), "utf8"),
    ) as Record<string, { title: string; data: Record<string, string> }>;
    expect(index[`/sheets/${COS}/`]?.title).toBe("Integral of cos³x");
    expect(index[`/sheets/${EULER}/`]?.title).toBe("Euler's formula");
    expect(
      Object.values(index[`/sheets/${EULER}/`]?.data ?? {}).join(" "),
    ).toContain("derivative is zero");
    // the about page is still there, as Hextra indexes it
    expect(index["/about/"]?.title).toBe("About");
  });

  test("the footer: licences, the byline, the X link and the build date", () => {
    const home = fixture().pub("index.html");
    expect(home).toContain('<div class="lateral-footer">');
    expect(home).toContain("A Valeon project");
    expect(home).toContain(
      'Sheets <a href="https://creativecommons.org/licenses/by/4.0/"',
    );
    expect(home).toContain('href="https://x.com/sayedhfatimi"');
    expect(home).toMatch(/built <time datetime="\d{4}-\d{2}-\d{2}">/);
  });

  test("the favicons are Lateral's, not Hextra's, and resolve", () => {
    const { site, pub } = fixture();
    const home = pub("index.html");
    for (const link of [
      '<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48" />',
      '<link rel="icon" href="/brand/icon.svg" type="image/svg+xml" />',
      '<link rel="icon" href="/brand/icon-192.png" type="image/png" sizes="192x192" />',
      '<link rel="apple-touch-icon" href="/brand/apple-icon.png" sizes="180x180" />',
    ])
      expect(home).toContain(link);
    // each one is in the build (the link check above covers them too), none of Hextra's is
    for (const file of [
      "favicon.ico",
      "brand/icon.svg",
      "brand/icon-192.png",
      "brand/apple-icon.png",
    ])
      expect([file, existsSync(join(site, "public", file))]).toEqual([
        file,
        true,
      ]);
    expect(home).not.toContain("site.webmanifest");
    expect(home).not.toContain("favicon-16x16");
    expect(existsSync(join(site, "public/favicon.svg"))).toBe(false);
    expect(existsSync(join(site, "public/site.webmanifest"))).toBe(false);
  });

  test("the navbar shows the compact lockup, light and dark, and no title text", () => {
    const { site } = fixture();
    for (const path of ["index.html", `sheets/${COS}/index.html`, "404.html"]) {
      const html = fixture().pub(path);
      const light =
        /<img class="[^"]*hx:dark:hidden[^"]*" src="\/brand\/lateral-compact\.svg" alt="Lateral" height="32" width="94" \/>/;
      const dark =
        /<img class="[^"]*hx:dark:block[^"]*" src="\/brand\/lateral-compact\.on-dark\.svg" alt="Lateral" height="32" width="94" \/>/;
      expect([path, light.test(html), dark.test(html)]).toEqual([
        path,
        true,
        true,
      ]);
      // the lockup carries the name: nothing follows it in the title link
      expect(html).toMatch(
        /lateral-compact\.on-dark\.svg" alt="Lateral" height="32" width="94" \/>\s*<\/a>/,
      );
    }
    for (const file of ["lateral-compact.svg", "lateral-compact.on-dark.svg"])
      expect(existsSync(join(site, "public/brand", file))).toBe(true);
  });

  test("exactly one og:image: the brand card on the home page, the sheet's own on a sheet page", () => {
    const { pub } = fixture();
    for (const path of [
      "index.html",
      "about/index.html",
      "sheets/index.html",
      "404.html",
    ]) {
      expect([path, metas(pub(path), "og:image")]).toEqual([
        path,
        [`${SITE}brand/lateral-og-light.png`],
      ]);
      // the card's alt text is the site's; a sheet's page uses the sheet's alt
      for (const key of ["og:image:alt", "twitter:image:alt"])
        expect([path, metas(pub(path), key)]).toEqual([
          path,
          ["Lateral, a Valeon project"],
        ]);
    }
    expect(metas(pub(`sheets/${COS}/index.html`), "og:image")).toEqual([
      `${SITE}sheets/${COS}/share.png`,
    ]);
    expect(metas(pub(`sheets/${EULER}/index.html`), "og:image")).toEqual([
      `${SITE}sheets/${EULER}/sheet.png`,
    ]);
    expect(metas(pub("index.html"), "twitter:card")).toEqual([
      "summary_large_image",
    ]);
  });
});
