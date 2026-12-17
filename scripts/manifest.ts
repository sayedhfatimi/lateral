// The manifest of a valeon-figures export (`./vf export --post LAT --out DIR` writes
// DIR/manifest.json beside the sheets' files), typed and validated. It is the only thing this site
// reads from valeon-figures; its shape is written there by schema.py's Manifest (version 1), and
// these rules mirror that side's (SiteEntry, Credit) so an export either parses whole or is refused.
// Hand-written guards, no schema library: every refusal names the JSON path it refused
// (`sheets[1].files.share`), and anything unknown is refused rather than ignored, so a manifest
// from a newer valeon-figures can't be half-understood.

export interface Credit {
  /** the problem's poser on X, with the @ (`@sonukg4india`) */
  poser: string;
  /** the problem post (`https://x.com/<handle>/status/<id>`) */
  problem: string;
  /** the owner's solution post, same form */
  solution: string;
  /** the date the solution was posted, ISO (`2024-01-16`) */
  posted: string;
}

/** Paths relative to the export directory, each inside `<slug>/`. */
export interface ManifestFiles {
  light: string;
  dark: string;
  pdf: string;
  png: string;
  /** the 4:5 image, null when the sheet doesn't fit 4:5 */
  share: string | null;
}

export interface ManifestSheet {
  /** the figure id in valeon-figures (`LAT-F4`) */
  id: string;
  slug: string;
  /** plain text, one line, at most 80 characters */
  title: string;
  /** the date the sheet joined the collection, ISO */
  added: string;
  /** one sentence; may carry `$…$` maths */
  caption: string;
  alt: string;
  /** set for a problem from X, null for a standard result */
  credit: Credit | null;
  files: ManifestFiles;
}

export interface Manifest {
  version: 1;
  /** the valeon-figures post key (`LAT`) */
  post: string;
  /** newest first: by `added` descending, then figure number descending */
  sheets: ManifestSheet[];
}

/** A slug: kebab-case, lower-case letters and digits. Never changed once released (it is the URL). */
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** valeon-figures' POST_KEY and FIGURE_ID (schema.py) */
const POST = /^[A-Z][A-Z0-9]{1,5}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HANDLE = /^@[A-Za-z0-9_]{1,15}$/;
const STATUS = /^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/\d+$/;
const TITLE_MAX = 80;
/** one file name inside the sheet's folder: no further folders, no leading dot */
const FILE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

/** each file and the extension it must have */
const FILE_KINDS: Record<keyof ManifestFiles, string> = {
  light: ".svg",
  dark: ".svg",
  pdf: ".pdf",
  png: ".png",
  share: ".png",
};

class ManifestError extends Error {
  constructor(path: string, problem: string) {
    super(`manifest ${path}: ${problem}`);
    this.name = "ManifestError";
  }
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `value` as an object holding exactly `keys`: anything missing or extra is refused, by name. */
function exactly(value: unknown, path: string, keys: readonly string[]): Json {
  if (!isObject(value)) throw new ManifestError(path, "must be an object");
  for (const key of keys)
    if (!(key in value)) throw new ManifestError(`${path}.${key}`, "missing");
  const extra = Object.keys(value).filter((key) => !keys.includes(key));
  if (extra.length > 0)
    throw new ManifestError(
      path,
      `unknown key${extra.length > 1 ? "s" : ""} ${extra.map((k) => JSON.stringify(k)).join(", ")}`,
    );
  return value;
}

function string(value: unknown, path: string): string {
  if (typeof value !== "string")
    throw new ManifestError(path, "must be a string");
  // a lone surrogate (JSON allows "\\ud800") would make front matter no YAML parser reads
  if (!value.isWellFormed())
    throw new ManifestError(path, "holds a lone UTF-16 surrogate");
  return value;
}

function nonEmpty(value: unknown, path: string): string {
  const text = string(value, path);
  if (text.trim() === "") throw new ManifestError(path, "must not be empty");
  return text;
}

function matching(
  value: unknown,
  path: string,
  pattern: RegExp,
  what: string,
): string {
  const text = string(value, path);
  if (!pattern.test(text))
    throw new ManifestError(path, `${JSON.stringify(text)} is not ${what}`);
  return text;
}

/** An ISO date (`2026-12-18`) that exists on the calendar. */
function isoDate(value: unknown, path: string): string {
  const text = matching(value, path, DATE, "an ISO date (YYYY-MM-DD)");
  const [y, m, d] = text.split("-").map(Number) as [number, number, number];
  const date = new Date(0);
  date.setUTCFullYear(y, m - 1, d); // Date.UTC would read years 0-99 as 19xx
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  )
    throw new ManifestError(path, `${JSON.stringify(text)} is not a real date`);
  return text;
}

function parseCredit(value: unknown, path: string): Credit | null {
  if (value === null) return null;
  const raw = exactly(value, path, ["poser", "problem", "solution", "posted"]);
  return {
    poser: matching(
      raw.poser,
      `${path}.poser`,
      HANDLE,
      "an X handle with its @",
    ),
    problem: matching(
      raw.problem,
      `${path}.problem`,
      STATUS,
      "an x.com post URL",
    ),
    solution: matching(
      raw.solution,
      `${path}.solution`,
      STATUS,
      "an x.com post URL",
    ),
    posted: isoDate(raw.posted, `${path}.posted`),
  };
}

/** A file's path: `<slug>/<name><ext>`, relative, inside the sheet's own folder. */
function filePath(
  value: unknown,
  path: string,
  slug: string,
  ext: string,
): string {
  const text = string(value, path);
  const name = text.startsWith(`${slug}/`) ? text.slice(slug.length + 1) : "";
  if (!FILE_NAME.test(name) || !name.endsWith(ext))
    throw new ManifestError(
      path,
      `${JSON.stringify(text)} must be a ${ext} file directly inside "${slug}/"`,
    );
  return text;
}

function parseFiles(value: unknown, path: string, slug: string): ManifestFiles {
  const raw = exactly(value, path, Object.keys(FILE_KINDS));
  const file = (key: keyof ManifestFiles) =>
    filePath(raw[key], `${path}.${key}`, slug, FILE_KINDS[key]);
  return {
    light: file("light"),
    dark: file("dark"),
    pdf: file("pdf"),
    png: file("png"),
    share: raw.share === null ? null : file("share"),
  };
}

const SHEET_KEYS = [
  "id",
  "slug",
  "title",
  "added",
  "caption",
  "alt",
  "credit",
  "files",
];

function parseSheet(value: unknown, path: string, post: string): ManifestSheet {
  const raw = exactly(value, path, SHEET_KEYS);
  const id = string(raw.id, `${path}.id`);
  if (!new RegExp(`^${post}-F\\d+$`).test(id))
    throw new ManifestError(
      `${path}.id`,
      `${JSON.stringify(id)} is not a figure of ${post} (${post}-F<n>)`,
    );
  const slug = matching(raw.slug, `${path}.slug`, SLUG, "a kebab-case slug");
  const title = nonEmpty(raw.title, `${path}.title`);
  if (/[\r\n]/.test(title))
    throw new ManifestError(`${path}.title`, "must be one line");
  if ([...title].length > TITLE_MAX)
    throw new ManifestError(
      `${path}.title`,
      `longer than ${TITLE_MAX} characters`,
    );
  return {
    id,
    slug,
    title,
    added: isoDate(raw.added, `${path}.added`),
    caption: nonEmpty(raw.caption, `${path}.caption`),
    // a string, possibly empty: valeon-figures doesn't require alt text, and a sheet it can export
    // must not be refused here (an empty alt is for the owner to fix in the spec)
    alt: string(raw.alt, `${path}.alt`),
    credit: parseCredit(raw.credit, `${path}.credit`),
    files: parseFiles(raw.files, `${path}.files`, slug),
  };
}

/** The figure number of an id (`LAT-F12` → 12). */
function figureNumber(id: string): number {
  return Number(id.slice(id.lastIndexOf("-F") + 2));
}

/** Refuses two sheets sharing `key`, naming both indices. */
function unique(sheets: ManifestSheet[], key: "slug" | "id"): void {
  const seen = new Map<string, number>();
  sheets.forEach((sheet, i) => {
    const first = seen.get(sheet[key]);
    if (first !== undefined)
      throw new ManifestError(
        `sheets[${first}] and sheets[${i}]`,
        `share the ${key} ${JSON.stringify(sheet[key])}`,
      );
    seen.set(sheet[key], i);
  });
}

/** Validates a parsed manifest.json; throws an Error naming the JSON path of the first problem. */
export function parseManifest(raw: unknown): Manifest {
  const top = exactly(raw, "(the manifest)", ["version", "post", "sheets"]);
  if (top.version !== 1)
    throw new ManifestError(
      "version",
      `${JSON.stringify(top.version)} is not 1, the only version this site reads`,
    );
  const post = matching(
    top.post,
    "post",
    POST,
    "a post key (upper-case, like LAT)",
  );
  if (!Array.isArray(top.sheets))
    throw new ManifestError("sheets", "must be an array");
  const sheets = top.sheets.map((sheet, i) =>
    parseSheet(sheet, `sheets[${i}]`, post),
  );
  unique(sheets, "slug");
  unique(sheets, "id");
  for (let i = 1; i < sheets.length; i++) {
    const a = sheets[i - 1] as ManifestSheet;
    const b = sheets[i] as ManifestSheet;
    const ordered =
      a.added > b.added ||
      (a.added === b.added && figureNumber(a.id) > figureNumber(b.id));
    if (!ordered)
      throw new ManifestError(
        "sheets",
        `not newest first: sheets[${i - 1}] (${a.id}, ${a.added}) comes before sheets[${i}] (${b.id}, ${b.added})`,
      );
  }
  return { version: 1, post, sheets };
}
