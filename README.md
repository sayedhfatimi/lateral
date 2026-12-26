# Lateral

Worked maths solutions, rendered as sheets: https://lateralmaths.dev

The site of Lateral, a free collection of worked maths solutions, one result to a sheet: a gallery of every sheet, newest first, and a page per sheet with its A4 PDF, its PNG, its credit and its licence. This repo holds only the site. **The sheets come only from valeon-figures exports**: every sheet is written, checked and rendered in valeon-figures (where its result is also checked by computer), exported with a `manifest.json`, and copied in here by `scripts/sync-sheets.ts`. Nothing about a sheet is written here by hand, and the site's build reads only this repo.

Hugo **v0.171.0** (extended) lives in `.bin/` (not committed), installed by `scripts/install-hugo.sh` from the official GitHub release and checked against the SHA-256 pinned there. The **Hextra** theme is pinned at **v0.13.0** (copied into `themes/hextra/`, unmodified). It ships precompiled CSS, so no Node, npm or Dart Sass is needed. The site is served by a static-assets Cloudflare Worker (`wrangler.jsonc`). bun runs the scripts and tests; Biome checks the TypeScript.

Licences: the sheets (every file under `static/sheets/`, and the titles, captions and alt text in `content/sheets/`) are [CC BY 4.0](LICENSE-sheets); the site's code is [MIT](LICENSE).

| Path | What it does |
|---|---|
| `scripts/manifest.ts` | The manifest of a valeon-figures export (`version` 1), typed, and `parseManifest`, which validates it with hand-written guards mirroring valeon-figures' own rules. Anything unknown or malformed is refused, naming its JSON path (`sheets[1].files.share`). |
| `scripts/sync-sheets.ts` | `bun scripts/sync-sheets.ts <export dir>`: checks the whole export first (the manifest parses, every listed file is a regular file inside the export, no slug already on the site has gone), then replaces each sheet's `static/sheets/<slug>/` and writes `content/sheets/<slug>.md`, front matter only. All or nothing: everything is staged in `.sync-sheets-*/` and swapped into place, and any failure leaves the site as it was (should putting it back fail too, the staging folder is kept with the originals, and the error names it). A released slug is never removed by a sync. |
| `content/sheets/<slug>.md` | Written by the sync, never by hand: `title`, `date` (the day the sheet was added), `order` (0 = newest), `figure`, `caption`, `alt`, `description` (the caption without `$`), `images` (the 4:5 image, else the A4 PNG), `credit` (for a problem from X) and `files`. |
| `content/_index.md`, `content/about.md` | The home page's introduction and the About page: the only prose written here. |
| `hugo.toml` | Site settings: `$…$` maths through Goldmark's passthrough to KaTeX, HTML only (no taxonomies or RSS), sheets dated in the future still built, the navbar's compact lockup (a variant per mode) in place of the title, the brand's light 1200×630 card as the link preview of every page that isn't a sheet (a sheet's page sets its own), the menu, search, the theme toggle, and the theme imported under `[module]` so its own favicons, manifest and logos stay out. |
| `layouts/home.html`, `layouts/sheets/list.html`, `layouts/_partials/gallery.html` | The gallery on `/` and `/sheets/`: every sheet in the manifest's order, each a link with its sheet (light or dark with the theme) and its title. |
| `layouts/sheets/single.html`, `layouts/_partials/sheet-image.html` | A sheet's page: the sheet, its caption with its maths, the credit line for a problem from X, the downloads, the licence and a citation. |
| `layouts/_partials/custom/head-end.html` | theme-color, the link preview's alt text, KaTeX's stylesheet for a caption with maths, and the Cloudflare Web Analytics beacon, only when `HUGO_CF_BEACON_TOKEN` is set. |
| `layouts/_partials/custom/footer.html`, `layouts/404.html`, `layouts/_partials/favicons.html` | The footer (licences, the Valeon byline, the X link, the build date); the 404 page; the favicons (`/favicon.ico`, `/brand/icon.svg`, `/brand/icon-192.png`, `/brand/apple-icon.png`). |
| `assets/css/custom.css` | Hextra in the Valeon palette, with the page grounds the sheets' own (`#F2F8F4` light, `#161D19` dark) so a sheet has no visible edge, and the sheets' gold as the accent. |
| `assets/json/search-data.json` | Hextra's search index, with the sheet pages (title and caption) put back in. |
| `scripts/build.sh` | `[PREVIEW_BASE_URL=https://host/] scripts/build.sh`: builds `public/` and writes `public/version.txt` (the version in `package.json`). `PREVIEW_BASE_URL` makes it a preview build: Hugo's `baseURL` is the preview's address and `public/_headers` gains `X-Robots-Tag: noindex` for every path. |
| `scripts/check-links.ts` | `bun scripts/check-links.ts public`: exits non-zero listing every internal `href`/`src` whose file or `#fragment` doesn't exist in the built site. |
| `scripts/install-hugo.sh` | Installs the pinned Hugo into `.bin/hugo`, checksum-verified; a no-op when it is already there. |
| `wrangler.jsonc` | The Worker `lateral`: static assets from `public/` only (no script), no workers.dev route, Version URLs on (for previews), `404.html` for unknown paths. The custom domain is attached outside this file. |
| `static/brand/`, `static/favicon.ico` | The brand files, rendered from valeon-figures (`ff8aba6`, `specs/brand/lateral.yaml`) and used as rendered, never edited or resized here: the compact lockup and its `.on-dark` variant for the navbar, the light link-preview card, `favicon.ico`, `icon.svg`, `icon-192.png` and `apple-icon.png`. Re-render them there and copy them over; `scripts/brand.test.ts` pins every file's sha256 and fails on any file it doesn't list. |
| `static/_headers` | Workers static-assets headers (none yet); copied to `public/`, where a preview build appends its noindex rule. |
| `.github/workflows/` | `ci.yml`, `deploy.yml`, `preview.yml`: see "Releases". |
| `scripts/*.test.ts`, `scripts/fixtures/export/` | The tests (see "Tests") and a two-sheet fixture export. |

## Build locally

```bash
bun install
scripts/install-hugo.sh                                            # the pinned Hugo, into .bin/
scripts/build.sh
bun scripts/check-links.ts public
python3 -m http.server 4176 --bind 127.0.0.1 --directory public    # preview the built site
bunx wrangler dev                                                   # or as the Worker serves it (404s included)
```

Builds need the network: Hextra fetches KaTeX's stylesheet at build time for pages with maths.

## Sync an export from valeon-figures

Sheets arrive only this way. valeon-figures is a private repository (this one is public); its Python runs only in its `vf-dev` container. In a valeon-figures checkout at `~/Projects/valeon-org/figures`, at the commit whose sheets are to go live, export the collection in `vf-dev`; then sync it into this repo and commit the result:

```bash
# in ~/Projects/valeon-org/figures, inside vf-dev
# (docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/vf" -w /vf vf-dev <command>)
./vf export --post LAT --out out/lat-export

# here
bun scripts/sync-sheets.ts ~/Projects/valeon-org/figures/out/lat-export
bun run check && scripts/build.sh && bun scripts/check-links.ts public
git add content/sheets static/sheets
git commit -m "content: launch sheets from valeon-figures <short sha>"
```

`out/lat-export` must be absent or empty first (the export refuses a folder with anything in it); it is inside the mounted checkout, so it outlives the container. `<short sha>` is valeon-figures' commit. The sync refuses, writing nothing, when the export is malformed, a listed file is missing, or a slug already on the site is missing from the export: a published sheet's address never changes or disappears by accident. To change a sheet, change it in valeon-figures and export again; the sync replaces its files and removes any the new export no longer has (a 4:5 image that stopped fitting).

## Tests

```bash
bun run check    # Biome, then bun test
```

- `manifest.test.ts`: the parser on the fixture export and on every kind of drift it refuses.
- `sync-sheets.test.ts`: what a sync writes and removes, everything it refuses, and that a failure part-way leaves the site unchanged.
- `site.test.ts`: builds the fixture export with the pinned Hugo (skipped, with a message, when `.bin/hugo` is missing); any Hugo warning fails the build. The gallery order, the sheet page, maths, caption safety, credit, link previews, grounds, beacon, preview builds, 404 page, search index, footer, favicons, the navbar lockup and one og:image per page.
- `deploy-switch.test.ts`: runs `deploy.yml`'s checks as written (the tag switch, the annotated-tag and commit-on-main check, the version check) and scans every workflow for who reads the Cloudflare token, who sets the beacon token, and the action pins.
- `brand.test.ts`: every brand file is byte-identical to its render, and `static/` holds nothing unlisted.
- `check-links.test.ts`, `hextra-copies.test.ts` (the files copied from Hextra differ from it only in marked hunks), `names.test.ts` (no names left from the sites this one was copied from).

## Releases

Production deploys only from an annotated `v*` tag of a commit on `main` (`deploy.yml` checks both); a push to `main` deploys nothing.

1. Merge to `main`.
2. Bump the version in `package.json` in a commit of its own, holding only the bump (`chore: X.Y.Z`).
3. Tag it, annotated: `git tag -a vX.Y.Z -m vX.Y.Z`. Push `main` first, then the tag (`git push origin main`, then `git push origin vX.Y.Z`): a tag whose commit isn't on `main` yet fails the check.
4. `deploy.yml` runs on the tag push. Its `check` job fails unless the run is on an annotated `v*` tag of a commit on `main`, and hands that commit, by SHA, to the deploy job. A tag push deploys only when the repository variable `AUTO_DEPLOY` is `true`; otherwise it deploys nothing and says so in a warning and the job summary. Run `deploy.yml` by hand on the tag ("Use workflow from" → the tag) to deploy it whatever `AUTO_DEPLOY` says; a dispatch on a branch fails. The deploy job builds that commit with the analytics beacon, fails unless `public/version.txt` matches the tag, checks the links, and runs `wrangler deploy`.

`ci.yml` checks every push and pull request: Biome, `bun test`, a build, the link check and a wrangler dry run. `preview.yml`, run by hand from `main`, uploads a noindex build without analytics as a Worker version with the alias `preview` (https://preview-lateral.sayedhfatimi.workers.dev/), never touching the live site; it needs the Worker, which the first deploy creates.

## Repository settings

Set in the GitHub repository's settings; nothing here creates them.

- **Environment `cloudflare-production`**, with deployment rules admitting branch `main` (for `preview.yml`) and tags `v*`, holding the secret `CLOUDFLARE_API_TOKEN` (a token that can edit Workers scripts on the account, nothing else). No repository-level copy of the token: every job that reads it runs in this environment (`deploy.yml`'s deploy job, `preview.yml`'s job; `scripts/deploy-switch.test.ts` checks), so no other ref's workflow can read it.
- **Secret `CF_BEACON_TOKEN`** (repository level): the Cloudflare Web Analytics site token, public in every production page anyway. Without it production builds have no beacon.
- **Variable `CLOUDFLARE_ACCOUNT_ID`** (repository level).
- **Variable `AUTO_DEPLOY`** (repository level): unset until lateralmaths.dev serves the Worker, then `true`.
