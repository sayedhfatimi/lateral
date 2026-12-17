#!/usr/bin/env bash
# Builds the site into public/ from this repo alone (the sheets are already synced in by
# scripts/sync-sheets.ts and committed).
#   HUGO     hugo binary (default: .bin/hugo, installed by scripts/install-hugo.sh, else hugo on PATH)
#   PREVIEW_BASE_URL  only for preview builds: the address the preview is served at. It becomes
#            Hugo's baseURL (canonical and link-preview URLs), and public/_headers gets an
#            `X-Robots-Tag: noindex` rule for every path.
#   HUGO_CF_BEACON_TOKEN  only for production builds (deploy.yml): the Cloudflare Web Analytics
#            beacon on every page.
# Always writes public/version.txt: the version in package.json, bare (0.1.0).
set -euo pipefail
cd "$(dirname "$0")/.."
HUGO="${HUGO:-$( [ -x .bin/hugo ] && echo .bin/hugo || echo hugo )}"
PREVIEW_BASE_URL="${PREVIEW_BASE_URL:-}"

if [ -n "$PREVIEW_BASE_URL" ] && ! [[ "$PREVIEW_BASE_URL" =~ ^https://[A-Za-z0-9.-]+/$ ]]; then
  echo "error: PREVIEW_BASE_URL must look like https://host/ (with the trailing slash)" >&2
  exit 1
fi

hugo_args=(build --quiet --cleanDestinationDir --destination public)
[ -n "$PREVIEW_BASE_URL" ] && hugo_args+=(--baseURL "$PREVIEW_BASE_URL")
"$HUGO" "${hugo_args[@]}"

jq -r .version package.json > public/version.txt
if [ -n "$PREVIEW_BASE_URL" ]; then
  # a preview must never be indexed; the header covers every file type, unlike a <meta> tag
  printf '\n# preview build: never indexed\n/*\n  X-Robots-Tag: noindex\n' >> public/_headers
fi
echo "built public/ ($(find public -name index.html | wc -l) pages)${PREVIEW_BASE_URL:+ (preview at $PREVIEW_BASE_URL)}"
