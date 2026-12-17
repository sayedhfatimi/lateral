#!/usr/bin/env bash
# Installs the pinned Hugo extended release into .bin/hugo (linux-amd64), verified against the
# SHA-256 from the release's checksums file. Does nothing when .bin/hugo is already that version.
# To upgrade: change HUGO_VERSION and HUGO_SHA256 together, from
#   https://github.com/gohugoio/hugo/releases/download/v<version>/hugo_<version>_checksums.txt
set -euo pipefail
cd "$(dirname "$0")/.."
HUGO_VERSION="0.171.0"
HUGO_SHA256="1529ee0f88812ade2f8b3dbea82f5947e39af2e95e1d68b2c184deb066180150"
asset="hugo_extended_${HUGO_VERSION}_linux-amd64.tar.gz"

if [ -x .bin/hugo ] && .bin/hugo version | grep -q "^hugo v${HUGO_VERSION}-"; then
  echo "hugo v${HUGO_VERSION} already installed"
  exit 0
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 -o "$tmp/$asset" "https://github.com/gohugoio/hugo/releases/download/v${HUGO_VERSION}/${asset}"
echo "${HUGO_SHA256}  $tmp/$asset" | sha256sum --check --quiet -
tar -xzf "$tmp/$asset" -C "$tmp" hugo
mkdir -p .bin
mv "$tmp/hugo" .bin/hugo
chmod +x .bin/hugo
.bin/hugo version
