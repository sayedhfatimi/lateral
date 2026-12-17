// The brand files are used as rendered (FleetDeck's brand rule): each one is the byte-for-byte
// output of valeon-figures ff8aba6 (`./vf brand --spec specs/brand/lateral.yaml`, rendered in
// vf-dev; the same bytes as that PR's CI render, and matching snapshots/golden.sha256 at ff8aba6
// by tools/regress.py's digest), pinned here by sha256, and the brand folders hold nothing else.
// To change one, re-render it in valeon-figures, copy it over and update its hash here; never edit
// or resize a brand file in this repo.
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

/** site path → sha256 of the rendered file it is a copy of (its path in the render above it) */
const RENDERED: Record<string, string> = {
  // lockup/lateral-compact.svg
  "static/brand/lateral-compact.svg":
    "105d82e1822badcfc12f88dd7f2e1d62ec52bae4845f8e703d801d663bf0e11a",
  // lockup/lateral-compact.on-dark.svg
  "static/brand/lateral-compact.on-dark.svg":
    "11aed10bbe6efe62ca0a4796cedfea9db30675e6d7190ade7239d22b13ca3584",
  // social/lateral-og-light.png
  "static/brand/lateral-og-light.png":
    "e60ab86d7c640b9a0fb418deedf8b0a641bc081d5649bc7ca1dd9442df0d5a6d",
  // icons/icon.svg
  "static/brand/icon.svg":
    "948db8331904a557734d35e4091e7d3d7bd0fd52d029507b33d80f7b7fa2e2c4",
  // icons/apple-icon.png
  "static/brand/apple-icon.png":
    "2ca0e04af4ce387e18510d29e4c7f2a2d40807c78a1356ea2cad3ba15095c662",
  // icons/icon-192.png
  "static/brand/icon-192.png":
    "4f247fba3b389c4cd7d50700ada92a4cf2d5f2cb671f07f3fbd904cdfb5e5022",
  // icons/favicon.ico
  "static/favicon.ico":
    "730c9999ce06a5b3a7841cdb28c1f8b3a63d0633bac11c1c73cce508b6a9507b",
};

const sha256 = (path: string) =>
  createHash("sha256")
    .update(readFileSync(join(root, path)))
    .digest("hex");

test("every brand file is its rendered file, byte for byte", () => {
  for (const [path, hash] of Object.entries(RENDERED))
    expect([path, existsSync(join(root, path)) && sha256(path)]).toEqual([
      path,
      hash,
    ]);
});

test("static/brand holds only rendered files", () => {
  const dir = join(root, "static/brand");
  const listed = existsSync(dir)
    ? readdirSync(dir).map((name) => `static/brand/${name}`)
    : [];
  expect(listed.sort()).toEqual(
    Object.keys(RENDERED)
      .filter((path) => path.startsWith("static/brand/"))
      .sort(),
  );
});

test("static/ holds only the rendered files, the brand folder, the sheets and the Workers headers", () => {
  // a stray icon or manifest at the root (apple-touch-icon.png, site.webmanifest) fails here;
  // sheets/ appears once an export is synced in
  const names = readdirSync(join(root, "static")).filter((n) => n !== "sheets");
  expect(names.sort()).toEqual(
    [
      "_headers",
      "brand",
      ...Object.keys(RENDERED)
        .filter((path) => /^static\/[^/]+$/.test(path))
        .map((path) => path.slice("static/".length)),
    ].sort(),
  );
});
