// syncSheets on temp copies of a minimal site root and of the fixture export
// (scripts/fixtures/export/): what it writes, what it removes, and everything it refuses before
// writing a thing.
import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { RollbackError, syncSheets } from "./sync-sheets";

const FIXTURE = join(import.meta.dir, "fixtures/export");
const INDEX = '---\ntitle: "Sheets"\n---\n';

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "lateral-sync-test-"));
  temps.push(dir);
  return dir;
}

/** A minimal site root: the sheets section's own _index.md, and whatever `files` adds. */
function site(files: Record<string, string> = {}): string {
  const root = tempDir();
  const all = { "content/sheets/_index.md": INDEX, ...files };
  for (const [path, contents] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  return root;
}

type Obj = Record<string, unknown>;

/** A temp copy of the fixture export, its manifest changed by `edit` first. */
function exported(edit: (manifest: { sheets: Obj[] }) => void = () => {}) {
  const dir = tempDir();
  cpSync(FIXTURE, dir, { recursive: true });
  const path = join(dir, "manifest.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  edit(manifest);
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  return dir;
}

/** Every file and folder under `root` (files with their sha256), so "nothing changed" can be
 *  asserted, an empty folder created by a refusal included. */
function treeHash(root: string): string {
  const entries = readdirSync(root, { recursive: true, withFileTypes: true })
    .map((entry) => ({
      path: relative(root, join(entry.parentPath, entry.name)),
      file: entry.isFile(),
    }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const hash = createHash("sha256");
  for (const { path, file } of entries) {
    hash.update(`${path}${file ? "" : "/"}\0`);
    if (file) hash.update(readFileSync(join(root, path)));
  }
  return hash.digest("hex");
}

/** A page's front matter (parsed) and the text after its closing `---`. */
function page(root: string, slug: string): { front: Obj; body: string } {
  const text = readFileSync(join(root, "content/sheets", `${slug}.md`), "utf8");
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  expect(match).not.toBeNull();
  return {
    front: Bun.YAML.parse(match?.[1] ?? "") as Obj,
    body: match?.[2] ?? "x",
  };
}

const COS = "integral-of-cos-cubed";
const EULER = "eulers-formula";

describe("syncSheets", () => {
  test("writes pages and files", () => {
    const root = site();
    const { written, removed } = syncSheets(exported(), root);
    expect(removed).toEqual([]);

    const cos = page(root, COS);
    expect(Object.keys(cos.front)).toEqual([
      "title",
      "date",
      "order",
      "figure",
      "caption",
      "alt",
      "description",
      "images",
      "credit",
      "files",
    ]);
    expect(cos.front).toMatchObject({
      title: "Integral of cos³x",
      date: "2026-12-18",
      order: 0,
      figure: "LAT-F4",
      images: [`/sheets/${COS}/share.png`],
      credit: {
        poser: "@sonukg4india",
        problem: "https://x.com/sonukg4india/status/1",
        solution: "https://x.com/sayedhfatimi/status/1747164600204775785",
        posted: "2024-01-16",
      },
      files: {
        light: `/sheets/${COS}/sheet.light.svg`,
        dark: `/sheets/${COS}/sheet.dark.svg`,
        pdf: `/sheets/${COS}/sheet.pdf`,
        png: `/sheets/${COS}/sheet.png`,
        share: `/sheets/${COS}/share.png`,
      },
    });
    expect(cos.body).toBe("");

    // a standard result: no credit key, no share key, the A4 png as its image
    const euler = page(root, EULER);
    expect(Object.keys(euler.front)).toEqual([
      "title",
      "date",
      "order",
      "figure",
      "caption",
      "alt",
      "description",
      "images",
      "files",
    ]);
    expect(euler.front.order).toBe(1);
    expect(euler.front.images).toEqual([`/sheets/${EULER}/sheet.png`]);
    expect(Object.keys(euler.front.files as Obj)).toEqual([
      "light",
      "dark",
      "pdf",
      "png",
    ]);
    expect(euler.body).toBe("");

    // the description is the caption without its $ delimiters, TeX commands left
    expect(euler.front.description).toBe(
      "Euler's formula, e^{i\\theta} = \\cos\\theta + i\\sin\\theta, from a function whose derivative is zero.",
    );

    // every listed file exists under static/, byte-identical to the export's
    for (const front of [cos.front, euler.front])
      for (const path of Object.values(front.files as Record<string, string>)) {
        const copy = join(root, "static", path);
        expect([path, existsSync(copy)]).toEqual([path, true]);
        expect(readFileSync(copy)).toEqual(
          readFileSync(join(FIXTURE, path.replace("/sheets/", ""))),
        );
      }
    expect(written.sort()).toEqual(
      [
        `content/sheets/${COS}.md`,
        `content/sheets/${EULER}.md`,
        ...[
          "sheet.light.svg",
          "sheet.dark.svg",
          "sheet.pdf",
          "sheet.png",
          "share.png",
        ].map((f) => `static/sheets/${COS}/${f}`),
        ...["sheet.light.svg", "sheet.dark.svg", "sheet.pdf", "sheet.png"].map(
          (f) => `static/sheets/${EULER}/${f}`,
        ),
      ].sort(),
    );
  });

  test("front matter round-trips awkward captions", () => {
    const awkward = [
      'He said "x\\\\y" & <b>$e^{i\\pi}+1=0$</b>: done.',
      "Colons: dashes - # hashes, [brackets] {braces} 'quotes' é ’ and a tab\there.",
      "Odd characters: \u0085 \u00a0 \u2028 \u2029 \ufeff \u007f end.",
      "- starts like a list item, ends with a backslash \\",
    ];
    for (const caption of awkward) {
      const root = site();
      syncSheets(
        exported((m) => {
          (m.sheets[0] as Obj).caption = caption;
          (m.sheets[0] as Obj).title = caption.slice(0, 60);
          (m.sheets[0] as Obj).alt = caption;
        }),
        root,
      );
      const { front } = page(root, COS);
      expect(front.caption).toBe(caption);
      expect(front.alt).toBe(caption);
      expect(front.title).toBe(caption.slice(0, 60));
      expect(front.description).toBe(caption.replaceAll("$", ""));
    }
  });

  test("resync removes files the export dropped", () => {
    const root = site();
    syncSheets(exported(), root);
    expect(existsSync(join(root, `static/sheets/${COS}/share.png`))).toBe(true);

    // the edited sheet stopped fitting 4:5: no share.png in the new export
    const next = exported((m) => {
      ((m.sheets[0] as Obj).files as Obj).share = null;
      (m.sheets[0] as Obj).caption = "Edited.";
    });
    rmSync(join(next, COS, "share.png"));
    writeFileSync(join(next, COS, "sheet.pdf"), "%PDF-1.4 edited\n");
    const { removed } = syncSheets(next, root);

    expect(removed).toEqual([`static/sheets/${COS}/share.png`]);
    expect(existsSync(join(root, `static/sheets/${COS}/share.png`))).toBe(
      false,
    );
    expect(
      readFileSync(join(root, `static/sheets/${COS}/sheet.pdf`), "utf8"),
    ).toBe("%PDF-1.4 edited\n");
    const { front } = page(root, COS);
    expect(front.caption).toBe("Edited.");
    expect(front.images).toEqual([`/sheets/${COS}/sheet.png`]);
    expect("share" in (front.files as Obj)).toBe(false);
  });

  test("a stray file in a sheet's folder goes too", () => {
    const root = site({ [`static/sheets/${EULER}/old.png`]: "x" });
    const { removed } = syncSheets(exported(), root);
    expect(removed).toEqual([`static/sheets/${EULER}/old.png`]);
  });

  test("refuses a removed slug, naming it, and changes nothing", () => {
    for (const leftover of [
      { "content/sheets/old-slug.md": '---\ntitle: "Old"\n---\n' },
      { "static/sheets/old-slug/sheet.pdf": "%PDF" },
    ]) {
      const root = site(leftover);
      const before = treeHash(root);
      expect(() => syncSheets(exported(), root)).toThrow("old-slug");
      expect(treeHash(root)).toBe(before);
    }
  });

  test("refuses a manifest whose files are missing, naming the path, and writes nothing", () => {
    const dir = exported();
    rmSync(join(dir, EULER, "sheet.dark.svg"));
    const root = site();
    const before = treeHash(root);
    expect(() => syncSheets(dir, root)).toThrow(`${EULER}/sheet.dark.svg`);
    expect(treeHash(root)).toBe(before);
  });

  test("refuses a file or a sheet folder that is a link out of the export", () => {
    const outside = exported();
    // a symlinked file
    const file = exported();
    rmSync(join(file, EULER, "sheet.pdf"));
    symlinkSync(
      join(outside, EULER, "sheet.pdf"),
      join(file, EULER, "sheet.pdf"),
    );
    // a symlinked folder
    const folder = exported();
    rmSync(join(folder, EULER), { recursive: true });
    symlinkSync(join(outside, EULER), join(folder, EULER));
    for (const dir of [file, folder]) {
      const root = site();
      const before = treeHash(root);
      expect(() => syncSheets(dir, root)).toThrow(
        `${EULER}/sheet.${dir === file ? "pdf" : "light.svg"} isn't a regular file inside the export`,
      );
      expect(treeHash(root)).toBe(before);
    }
  });

  test("refuses a manifest the parser refuses, and writes nothing", () => {
    const root = site();
    const before = treeHash(root);
    expect(() =>
      syncSheets(
        exported((m) => {
          (m.sheets[1] as Obj).slug = "Bad";
        }),
        root,
      ),
    ).toThrow("sheets[1].slug");
    expect(treeHash(root)).toBe(before);
  });

  test("refuses an export without a manifest, or with one that isn't JSON", () => {
    const empty = tempDir();
    expect(() => syncSheets(empty, site())).toThrow("manifest.json");
    const broken = tempDir();
    writeFileSync(join(broken, "manifest.json"), "{ not json");
    expect(() => syncSheets(broken, site())).toThrow("manifest.json");
  });

  test("a copy failing part-way leaves the site as it was", () => {
    for (const synced of [false, true]) {
      const root = site();
      if (synced) syncSheets(exported(), root);
      const before = treeHash(root);
      const next = exported((m) => {
        (m.sheets[0] as Obj).caption = "Edited.";
      });
      let copies = 0;
      expect(() =>
        syncSheets(next, root, {
          copyFile: (from, to) => {
            if (++copies === 3) throw new Error("disk full (injected)");
            copyFileSync(from, to);
          },
        }),
      ).toThrow("disk full (injected)");
      expect(copies).toBe(3);
      expect([synced, treeHash(root)]).toEqual([synced, before]);
    }
  });

  test("a rename failing part-way through the swap puts everything back", () => {
    // every rename of a full sync: fail at each one in turn
    const root = site();
    syncSheets(exported(), root);
    const before = treeHash(root);
    let total = 0;
    const counting = site();
    syncSheets(exported(), counting);
    syncSheets(exported(), counting, {
      rename: (from, to) => {
        total++;
        renameSync(from, to);
      },
    });
    expect(total).toBeGreaterThan(4);
    for (let failAt = 1; failAt <= total; failAt++) {
      let renames = 0;
      expect(() =>
        syncSheets(
          exported((m) => {
            (m.sheets[1] as Obj).caption = "Edited.";
          }),
          root,
          {
            rename: (from, to) => {
              if (++renames === failAt) throw new Error("rename (injected)");
              renameSync(from, to);
            },
          },
        ),
      ).toThrow("rename (injected)");
      expect([failAt, treeHash(root)]).toEqual([failAt, before]);
    }
    // and with nothing injected the same sync goes through
    syncSheets(
      exported((m) => {
        (m.sheets[1] as Obj).caption = "Edited.";
      }),
      root,
    );
    expect(page(root, EULER).front.caption).toBe("Edited.");
  });

  test("a rename failing during a first sync removes the folders it created", () => {
    for (let failAt = 1; failAt <= 4; failAt++) {
      const root = site();
      const before = treeHash(root);
      let renames = 0;
      expect(() =>
        syncSheets(exported(), root, {
          rename: (from, to) => {
            if (++renames === failAt) throw new Error("rename (injected)");
            renameSync(from, to);
          },
        }),
      ).toThrow("rename (injected)");
      expect([failAt, treeHash(root)]).toEqual([failAt, before]);
      expect(existsSync(join(root, "static"))).toBe(false);
    }
  });

  test("a failing undo keeps the originals in the staging folder and says so", () => {
    const root = site();
    syncSheets(exported(), root);
    const pdf = readFileSync(join(root, `static/sheets/${COS}/sheet.pdf`));
    const next = exported((m) => {
      (m.sheets[1] as Obj).caption = "Edited.";
    });
    writeFileSync(join(next, COS, "sheet.pdf"), "%PDF-1.4 new\n");
    let renames = 0;
    let undos = 0;
    let error: unknown;
    try {
      syncSheets(next, root, {
        // fail late in the swap, once COS's folder has been swapped
        rename: (from, to) => {
          if (++renames === 4) throw new Error("rename (injected)");
          renameSync(from, to);
        },
        // and fail the undo that would put COS's new folder back in staging
        undoRename: (from, to) => {
          if (++undos === 2) throw new Error("undo (injected)");
          renameSync(from, to);
        },
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(RollbackError);
    const rollback = error as RollbackError;
    // the sync's own error first, then every undo that failed (restoring COS's original over its
    // new folder fails too, since the new one couldn't be moved out)
    const messages = rollback.errors.map((e) => (e as Error).message);
    expect(messages[0]).toBe("rename (injected)");
    expect(messages).toContain("undo (injected)");
    expect(messages.some((m) => m.includes("ENOTEMPTY"))).toBe(true);
    expect(rollback.message).toContain("half-synced");
    // the staging folder is kept, named in the message, and still holds the original sheet
    const kept = readdirSync(root).filter((f) => f.startsWith(".sync-sheets-"));
    expect(kept).toHaveLength(1);
    expect(rollback.message).toContain(kept[0]);
    expect(
      readFileSync(join(root, kept[0] ?? "", `old-static/${COS}/sheet.pdf`)),
    ).toEqual(pdf);
  });

  test("a rename failing during a sync that creates content/ removes it again", () => {
    const root = tempDir();
    const before = treeHash(root);
    expect(() =>
      syncSheets(exported(), root, {
        rename: () => {
          throw new Error("rename (injected)");
        },
      }),
    ).toThrow("rename (injected)");
    expect(treeHash(root)).toBe(before);
    expect(readdirSync(root)).toEqual([]);
  });

  test("leaves no staging folder behind", () => {
    const root = site();
    syncSheets(exported(), root);
    expect(readdirSync(root).sort()).toEqual(["content", "static"]);
  });

  test("leaves _index.md alone", () => {
    const root = site();
    syncSheets(exported(), root);
    syncSheets(exported(), root);
    expect(readFileSync(join(root, "content/sheets/_index.md"), "utf8")).toBe(
      INDEX,
    );
  });
});
