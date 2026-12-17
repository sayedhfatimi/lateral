// Copies a valeon-figures export into the site:
//   bun scripts/sync-sheets.ts <export dir>
// where <export dir> is what `./vf export --post LAT --out <dir>` wrote (manifest.json and a folder
// per sheet). For each sheet it replaces static/sheets/<slug>/ with the export's files and writes
// content/sheets/<slug>.md, front matter only (the sheet is the page; nothing else is written
// here). Its output is committed: the site's build reads only this repo.
//
// Everything is checked before anything is written: the manifest parses (scripts/manifest.ts),
// every file it lists exists in the export, and no slug already on the site has gone from the
// manifest (a released URL can't disappear by accident; remove a page by hand, deliberately).
// content/sheets/_index.md, the section's own page, is never touched.
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative, sep } from "node:path";
import { type ManifestSheet, parseManifest } from "./manifest";

/** where pages and files go, relative to the site root */
const CONTENT = "content/sheets";
const STATIC = "static/sheets";
/** the section's own page in CONTENT, never a sheet */
const SECTION_INDEX = "_index.md";

/** A string for YAML front matter: JSON-quoted, which is a YAML double-quoted scalar, with the
 *  characters YAML doesn't allow raw in one (DEL, C1 controls, BOM, U+2028/2029, noncharacters)
 *  escaped too, so any caption parses back to itself. */
function quote(value: string): string {
  return JSON.stringify(value).replace(
    /[\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** The site path a manifest file path is served at (`<slug>/sheet.pdf` → `/sheets/<slug>/sheet.pdf`). */
function sitePath(path: string): string {
  return `/sheets/${path}`;
}

/** A sheet's page: front matter only, the keys in this order, every string JSON-quoted. */
export function frontMatter(sheet: ManifestSheet, order: number): string {
  const { files, credit } = sheet;
  const lines = [
    "---",
    `title: ${quote(sheet.title)}`,
    `date: ${quote(sheet.added)}`,
    `order: ${order}`,
    `figure: ${quote(sheet.id)}`,
    `caption: ${quote(sheet.caption)}`,
    `alt: ${quote(sheet.alt)}`,
    // Hextra writes the meta description, og:description and twitter:description from this
    `description: ${quote(sheet.caption.replaceAll("$", ""))}`,
    // and og:image and twitter:image (summary_large_image) from this: the 4:5 image when there
    // is one, else the A4 png
    "images:",
    `  - ${quote(sitePath(files.share ?? files.png))}`,
  ];
  if (credit)
    lines.push(
      "credit:",
      `  poser: ${quote(credit.poser)}`,
      `  problem: ${quote(credit.problem)}`,
      `  solution: ${quote(credit.solution)}`,
      `  posted: ${quote(credit.posted)}`,
    );
  lines.push(
    "files:",
    `  light: ${quote(sitePath(files.light))}`,
    `  dark: ${quote(sitePath(files.dark))}`,
    `  pdf: ${quote(sitePath(files.pdf))}`,
    `  png: ${quote(sitePath(files.png))}`,
  );
  if (files.share) lines.push(`  share: ${quote(sitePath(files.share))}`);
  lines.push("---", "");
  return lines.join("\n");
}

/** The manifest paths of a sheet's files (share only when it has one). */
function filesOf(sheet: ManifestSheet): string[] {
  const { light, dark, pdf, png, share } = sheet.files;
  return share ? [light, dark, pdf, png, share] : [light, dark, pdf, png];
}

/** Every regular file under `dir`, as paths relative to `base`; [] when `dir` doesn't exist. */
function filesUnder(dir: string, base: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(base, join(entry.parentPath, entry.name)))
    .sort();
}

/** The slugs already on the site: a page in content/sheets/ or a folder in static/sheets/. */
function slugsOnSite(siteRoot: string): Set<string> {
  const slugs = new Set<string>();
  const content = join(siteRoot, CONTENT);
  if (existsSync(content))
    for (const name of readdirSync(content))
      if (name.endsWith(".md") && name !== SECTION_INDEX)
        slugs.add(name.slice(0, -3));
  const files = join(siteRoot, STATIC);
  if (existsSync(files))
    for (const entry of readdirSync(files, { withFileTypes: true }))
      if (entry.isDirectory()) slugs.add(entry.name);
  return slugs;
}

/**
 * Syncs the export in `exportDir` into the site at `siteRoot`. Returns the files it wrote and the
 * files it removed (a sheet's old files the new export no longer has), as paths relative to
 * `siteRoot`. Throws, having written nothing, when the export can't be synced whole.
 */
export function syncSheets(
  exportDir: string,
  siteRoot: string,
): { written: string[]; removed: string[] } {
  // 1. the manifest
  const manifestPath = join(exportDir, "manifest.json");
  if (!existsSync(manifestPath))
    throw new Error(`${manifestPath}: no manifest.json in the export`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    throw new Error(`${manifestPath}: not JSON (${(error as Error).message})`);
  }
  const manifest = parseManifest(raw);

  // 2. every file it lists, a regular file inside the export: not a symlink, and not reached
  // through a symlinked folder (either could point anywhere)
  const exportReal = realpathSync(exportDir) + sep;
  for (const sheet of manifest.sheets)
    for (const path of filesOf(sheet)) {
      const file = join(exportDir, path);
      if (!existsSync(file))
        throw new Error(
          `${sheet.id}: ${path} is listed in the manifest but isn't in the export`,
        );
      if (
        !lstatSync(file).isFile() ||
        !realpathSync(file).startsWith(exportReal)
      )
        throw new Error(
          `${sheet.id}: ${path} isn't a regular file inside the export (a link or a folder?)`,
        );
    }

  // 3. no released slug gone
  const listed = new Set(manifest.sheets.map((sheet) => sheet.slug));
  const gone = [...slugsOnSite(siteRoot)]
    .filter((slug) => !listed.has(slug))
    .sort();
  if (gone.length > 0)
    throw new Error(
      `the export no longer has ${gone.map((s) => `"${s}"`).join(", ")}, already on the site ` +
        `(${CONTENT}/<slug>.md or ${STATIC}/<slug>/). A released slug is never removed by a sync: ` +
        "restore it in valeon-figures, or remove the page by hand.",
    );

  // 4. write: each sheet's folder replaced wholesale, then its page
  const written: string[] = [];
  const removed: string[] = [];
  mkdirSync(join(siteRoot, CONTENT), { recursive: true });
  manifest.sheets.forEach((sheet, order) => {
    const folder = join(siteRoot, STATIC, sheet.slug);
    const before = filesUnder(folder, siteRoot);
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    const now = filesOf(sheet).map((path) => {
      const target = join(siteRoot, STATIC, path);
      copyFileSync(join(exportDir, path), target);
      return relative(siteRoot, target);
    });
    written.push(...now);
    removed.push(...before.filter((path) => !now.includes(path)));

    const pagePath = join(CONTENT, `${sheet.slug}.md`);
    writeFileSync(join(siteRoot, pagePath), frontMatter(sheet, order));
    written.push(pagePath);
  });
  return { written, removed };
}

if (import.meta.main) {
  const exportDir = process.argv[2];
  if (!exportDir || process.argv.length > 3) {
    console.error("usage: bun scripts/sync-sheets.ts <export dir>");
    process.exit(2);
  }
  try {
    const { written, removed } = syncSheets(
      exportDir,
      join(import.meta.dir, ".."),
    );
    for (const path of removed) console.log(`removed ${path}`);
    const pages = written.filter((path) => path.endsWith(".md")).length;
    console.log(
      `synced ${pages} sheet(s): ${written.length} file(s) written, ${removed.length} removed`,
    );
  } catch (error) {
    console.error(`error: ${(error as Error).message}`);
    process.exit(1);
  }
}
