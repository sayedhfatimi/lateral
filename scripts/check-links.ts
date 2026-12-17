// Checks every internal `href`/`src` in a built site: the file it points at must exist and, when
// it has a `#fragment`, the target page must have that id.
//   bun scripts/check-links.ts public
// Exits non-zero and lists each broken link as `<page>: <link>`. External links (any scheme,
// or `//host`) are not checked.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ATTR = /\s(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const ID = /\sid\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function htmlFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".html"))
    .map((path) => join(dir, path));
}

function decodeEntities(value: string): string {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&#43;", "+")
    .replaceAll("&quot;", '"');
}

/** The built file a site path serves, or undefined when there is none. */
function resolveFile(root: string, pathname: string): string | undefined {
  const file = join(root, pathname);
  if (pathname.endsWith("/"))
    return existsSync(join(file, "index.html"))
      ? join(file, "index.html")
      : undefined;
  if (existsSync(file) && statSync(file).isFile()) return file;
  if (existsSync(join(file, "index.html"))) return join(file, "index.html");
  return undefined;
}

function findBrokenLinks(root: string): string[] {
  const idCache = new Map<string, Set<string>>();
  const idsOf = (file: string): Set<string> => {
    let ids = idCache.get(file);
    if (!ids) {
      ids = new Set(
        [...readFileSync(file, "utf8").matchAll(ID)].map((m) =>
          decodeEntities(m[1] ?? m[2] ?? ""),
        ),
      );
      idCache.set(file, ids);
    }
    return ids;
  };

  const broken: string[] = [];
  for (const file of htmlFiles(root).sort()) {
    const pagePath = `/${relative(root, file).split("\\").join("/")}`;
    const seen = new Set<string>();
    for (const match of readFileSync(file, "utf8").matchAll(ATTR)) {
      const link = decodeEntities((match[1] ?? match[2] ?? "").trim());
      if (
        !link ||
        link === "#" ||
        seen.has(link) ||
        SCHEME.test(link) ||
        link.startsWith("//")
      )
        continue;
      seen.add(link);

      const url = new URL(link, `https://site.invalid${pagePath}`);
      const target = resolveFile(root, decodeURIComponent(url.pathname));
      const fragment = decodeURIComponent(url.hash.slice(1));
      const ok =
        target !== undefined &&
        (!fragment || !target.endsWith(".html") || idsOf(target).has(fragment));
      if (!ok) broken.push(`${pagePath}: ${link}`);
    }
  }
  return broken;
}

if (import.meta.main) {
  const root = process.argv[2];
  if (!root || !existsSync(root)) {
    console.error("usage: bun scripts/check-links.ts <built site dir>");
    process.exit(2);
  }
  const broken = findBrokenLinks(root);
  if (broken.length > 0) {
    console.error(`${broken.length} broken internal link(s):`);
    for (const line of broken) console.error(`  ${line}`);
    process.exit(1);
  }
  console.log(
    `ok: every internal link in ${htmlFiles(root).length} pages resolves`,
  );
}
