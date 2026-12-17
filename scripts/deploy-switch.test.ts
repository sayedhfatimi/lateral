// deploy.yml's first step decides whether a run may deploy at all. It is run here as written in
// the workflow (its `run:` script, with the env GitHub would give it), so the workflow file itself
// is what's tested: production deploys only from a v* tag (a dispatch on any other ref fails,
// since it would put that ref live), and a tag push deploys only with AUTO_DEPLOY=true, saying so
// when it doesn't. Every workflow file is also scanned for who reads the Cloudflare token and who
// sets the analytics token.
import { afterAll, describe, expect, test } from "bun:test";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dir = join(root, ".github/workflows");
const temps: string[] = [];
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

interface Step {
  id?: string;
  name?: string;
  if?: string;
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}
interface Job {
  if?: string;
  needs?: string;
  environment?: unknown;
  concurrency?: { group?: string; "cancel-in-progress"?: boolean };
  outputs?: Record<string, string>;
  env?: Record<string, string>;
  steps: Step[];
}
interface Workflow {
  on: Record<string, unknown>;
  env?: unknown;
  jobs: Record<string, Job>;
}

const read = (file: string) =>
  Bun.YAML.parse(readFileSync(join(dir, file), "utf8")) as Workflow;
const deploy = read("deploy.yml");
const check = deploy.jobs.check as Job;
const step = check.steps.find((s) => s.id === "switch");

/** `${{ … }}`, as a workflow spells an expression (in pieces, so this file isn't one) */
const expr = (inner: string) => ["$", "{{ ", inner, " }}"].join("");

/** Runs the switch step's script; returns its exit code, log, outputs and job summary. */
function runSwitch(env: { EVENT: string; REF: string; AUTO_DEPLOY: string }) {
  const d = mkdtempSync(join(tmpdir(), "lateral-switch-"));
  temps.push(d);
  const output = join(d, "output");
  const summary = join(d, "summary");
  writeFileSync(output, "");
  writeFileSync(summary, "");
  // as GitHub runs a `run:` step with no `shell:` (bash -e {0}), plus pipefail to be stricter
  const shell = ["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c"];
  const run = Bun.spawnSync([...shell, step?.run ?? "exit 99"], {
    env: {
      PATH: process.env.PATH,
      ...env,
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
    },
  });
  return {
    code: run.exitCode,
    log: run.stdout.toString() + run.stderr.toString(),
    output: readFileSync(output, "utf8"),
    summary: readFileSync(summary, "utf8"),
  };
}

describe("deploy.yml", () => {
  test("runs on v* tag pushes and by hand, nothing else", () => {
    expect(deploy.on).toEqual({
      push: { tags: ["v*"] },
      workflow_dispatch: null,
    });
  });

  test("the switch step exists, with GitHub's ref and event in its env", () => {
    expect(step?.run).toBeString();
    expect(step?.env).toEqual({
      EVENT: expr("github.event_name"),
      REF: expr("github.ref"),
      AUTO_DEPLOY: expr("vars.AUTO_DEPLOY"),
    });
    expect(check.environment).toBeUndefined();
  });

  test("a tag push with AUTO_DEPLOY true deploys that tag", () => {
    const { code, output } = runSwitch({
      EVENT: "push",
      REF: "refs/tags/v0.1.0",
      AUTO_DEPLOY: "true",
    });
    expect(code).toBe(0);
    expect(output).toBe("tag=v0.1.0\nversion=0.1.0\ndeploy=true\n");
  });

  test("a tag push without AUTO_DEPLOY skips, with a warning and a summary line", () => {
    for (const AUTO_DEPLOY of ["", "false", "1", "TRUE"]) {
      const { code, output, summary, log } = runSwitch({
        EVENT: "push",
        REF: "refs/tags/v0.1.0",
        AUTO_DEPLOY,
      });
      expect(code).toBe(0);
      expect(output).toContain("deploy=false\n");
      expect(output).not.toContain("deploy=true");
      expect(log).toContain("::warning::");
      expect(summary).toContain("deployed nothing");
    }
  });

  test("a dispatch on a v* tag deploys, whatever AUTO_DEPLOY is", () => {
    for (const AUTO_DEPLOY of ["", "true"]) {
      const { code, output } = runSwitch({
        EVENT: "workflow_dispatch",
        REF: "refs/tags/v0.1.0",
        AUTO_DEPLOY,
      });
      expect(code).toBe(0);
      expect(output).toBe("tag=v0.1.0\nversion=0.1.0\ndeploy=true\n");
    }
  });

  test("any other ref fails, a dispatch on main included", () => {
    for (const [EVENT, REF] of [
      ["workflow_dispatch", "refs/heads/main"],
      ["workflow_dispatch", "refs/heads/v0.1.0"],
      ["workflow_dispatch", "refs/tags/0.1.0"],
      ["workflow_dispatch", "refs/tags/release-v1"],
      ["push", "refs/heads/main"],
    ] as const) {
      const { code, output, log, summary } = runSwitch({
        EVENT,
        REF,
        AUTO_DEPLOY: "true",
      });
      expect([REF, code]).toEqual([REF, 1]);
      expect(output).not.toContain("deploy=true");
      expect(log).toContain("::error::");
      expect(summary).toContain("only from a v* tag");
    }
  });

  test("the deploy job runs only on the switch's word, one at a time, in the environment", () => {
    const job = deploy.jobs.deploy as Job;
    expect(job.needs).toBe("check");
    expect(job.if).toBe("needs.check.outputs.deploy == 'true'");
    expect(check.outputs?.deploy).toBe(expr("steps.switch.outputs.deploy"));
    expect(job.environment).toBe("cloudflare-production");
    expect(job.concurrency).toEqual({
      group: "lateral-deploy",
      "cancel-in-progress": false,
    });
    // it builds the tag, checks package.json's version against it, then deploys
    const names = job.steps.map((s) => s.name);
    const order = [
      "Check out the tagged commit",
      "Build",
      "Check version.txt",
      "Check links",
      "Deploy",
    ];
    for (const name of order) expect(names).toContain(name);
    expect(order.map((n) => names.indexOf(n))).toEqual(
      [...order.map((n) => names.indexOf(n))].sort((a, b) => a - b),
    );
    // the version the check compares is the tag's, as the switch worked it out
    expect(job.env).toEqual({
      WRANGLER_SEND_METRICS: "false",
      TAG: expr("needs.check.outputs.tag"),
      VERSION: expr("needs.check.outputs.version"),
      COMMIT: expr("needs.check.outputs.commit"),
    });
    // the commit the check job found on main, by SHA, not the tag looked up again
    const checkout = job.steps.find(
      (s) => s.name === "Check out the tagged commit",
    );
    expect(checkout?.with?.ref).toBe(expr("needs.check.outputs.commit"));
    expect(check.outputs?.commit).toBe(expr("steps.on-main.outputs.commit"));
  });

  test("the version check fails when package.json and the tag disagree", () => {
    const job = deploy.jobs.deploy as Job;
    const script =
      job.steps.find((s) => s.name === "Check version.txt")?.run ?? "exit 99";
    const run = (built: string) => {
      const d = mkdtempSync(join(tmpdir(), "lateral-version-"));
      temps.push(d);
      Bun.spawnSync(["mkdir", "-p", join(d, "public")]);
      writeFileSync(join(d, "public/version.txt"), `${built}\n`);
      const r = Bun.spawnSync(
        ["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", script],
        {
          cwd: d,
          env: { PATH: process.env.PATH, TAG: "v0.1.0", VERSION: "0.1.0" },
        },
      );
      return {
        code: r.exitCode,
        log: r.stdout.toString() + r.stderr.toString(),
      };
    };
    expect(run("0.1.0").code).toBe(0);
    const bad = run("0.0.0");
    expect(bad.code).toBe(1);
    expect(bad.log).toContain(
      "::error::package.json at v0.1.0 says '0.0.0', the tag says '0.1.0'",
    );
  });
});

describe("deploy.yml's main check", () => {
  // A v* tag on a commit that isn't on main (a tag pushed from a branch) must never deploy: the
  // check job checks the tagged commit out with full history and fails unless it is an ancestor
  // of origin/main, before the deploy job can start.
  const steps = check.steps;
  const switchAt = steps.findIndex((s) => s.id === "switch");
  const checkoutAt = steps.findIndex((s) => s.name === "Check out the history");
  const onMainAt = steps.findIndex((s) => s.id === "on-main");
  const onMain = steps[onMainAt];

  test("the check job checks out the history and runs the check after the switch", () => {
    expect(switchAt).toBe(0);
    expect(checkoutAt).toBeGreaterThan(switchAt);
    expect(onMainAt).toBeGreaterThan(checkoutAt);
    const checkout = steps[checkoutAt];
    expect(checkout?.uses?.startsWith("actions/checkout@")).toBe(true);
    expect(checkout?.with).toEqual({
      "fetch-depth": 0,
      "persist-credentials": false,
    });
    expect(onMain?.run).toContain("git merge-base --is-ancestor");
    // values come in through env, never as expressions inside the script
    expect(onMain?.run).not.toContain("$" + "{{");
    expect(onMain?.env).toEqual({ TAG: expr("steps.switch.outputs.tag") });
    // and the deploy job waits for the whole check job
    expect((deploy.jobs.deploy as Job).needs).toBe("check");
  });

  /** A remote with main and a side branch, a clone of it, and an annotated tag on `on`. */
  function repo(on: "main" | "side", lightweight = false) {
    const d = mkdtempSync(join(tmpdir(), "lateral-onmain-"));
    temps.push(d);
    const git = (cwd: string, ...args: string[]) => {
      const r = Bun.spawnSync(["git", ...args], {
        cwd,
        env: {
          PATH: process.env.PATH,
          HOME: d,
          GIT_AUTHOR_NAME: "t",
          GIT_AUTHOR_EMAIL: "t@example.invalid",
          GIT_COMMITTER_NAME: "t",
          GIT_COMMITTER_EMAIL: "t@example.invalid",
          GIT_CONFIG_NOSYSTEM: "1",
        },
      });
      if (r.exitCode !== 0) throw new Error(r.stderr.toString());
      return r.stdout.toString().trim();
    };
    const remote = join(d, "remote");
    Bun.spawnSync(["mkdir", "-p", remote]);
    git(remote, "init", "-q", "-b", "main");
    git(remote, "commit", "-q", "--allow-empty", "--no-gpg-sign", "-m", "one");
    git(remote, "checkout", "-q", "-b", "side");
    git(remote, "commit", "-q", "--allow-empty", "--no-gpg-sign", "-m", "side");
    git(remote, "checkout", "-q", "main");
    git(remote, "commit", "-q", "--allow-empty", "--no-gpg-sign", "-m", "two");
    if (lightweight) git(remote, "tag", "--no-sign", "v0.1.0", on);
    else git(remote, "tag", "-a", "--no-sign", "-m", "v0.1.0", "v0.1.0", on);
    const clone = join(d, "clone");
    git(d, "clone", "-q", remote, clone);
    // GITHUB_SHA for a tag push of an annotated tag may name the tag object; the script peels it
    const sha = git(clone, "rev-parse", "refs/tags/v0.1.0");
    return { clone, sha };
  }

  function runOnMain(clone: string, sha: string) {
    const summary = join(clone, "..", "summary");
    const output = join(clone, "..", "output");
    writeFileSync(summary, "");
    writeFileSync(output, "");
    const r = Bun.spawnSync(
      [
        "bash",
        "--noprofile",
        "--norc",
        "-eo",
        "pipefail",
        "-c",
        onMain?.run ?? "exit 99",
      ],
      {
        cwd: clone,
        env: {
          PATH: process.env.PATH,
          GITHUB_SHA: sha,
          TAG: "v0.1.0",
          GITHUB_STEP_SUMMARY: summary,
          GITHUB_OUTPUT: output,
        },
      },
    );
    return {
      code: r.exitCode,
      log: r.stdout.toString() + r.stderr.toString(),
      summary: readFileSync(summary, "utf8"),
      output: readFileSync(output, "utf8"),
    };
  }

  test("an annotated tag on main passes, and hands on its commit", () => {
    const { clone, sha } = repo("main");
    const { code, log, output } = runOnMain(clone, sha);
    expect([code, log]).toEqual([0, expect.stringContaining("is on main")]);
    const commit = Bun.spawnSync(["git", "rev-parse", "origin/main"], {
      cwd: clone,
    })
      .stdout.toString()
      .trim();
    expect(output).toBe(`commit=${commit}\n`);
  });

  test("a lightweight tag on main fails", () => {
    const { clone, sha } = repo("main", true);
    const { code, log, output } = runOnMain(clone, sha);
    expect(code).toBe(1);
    expect(log).toContain("::error::v0.1.0 is a lightweight tag");
    expect(output).toBe("");
  });

  test("a tag on a commit that isn't on main fails, with an error and a summary", () => {
    const { clone, sha } = repo("side");
    const { code, log, summary, output } = runOnMain(clone, sha);
    expect(code).toBe(1);
    expect(log).toContain("::error::");
    expect(summary).toContain("not on main");
    expect(output).toBe("");
  });

  test("a GITHUB_SHA that isn't the tag's commit fails", () => {
    const { clone } = repo("main");
    const other = Bun.spawnSync(["git", "rev-parse", "origin/main~1"], {
      cwd: clone,
    })
      .stdout.toString()
      .trim();
    const { code, log } = runOnMain(clone, other);
    expect(code).toBe(1);
    expect(log).toContain("::error::");
  });
});

describe("the Cloudflare token", () => {
  // The token lives only in the `cloudflare-production` environment, which admits main and v*
  // tags: a job outside it can't read the token, whatever its workflow file says. Every workflow
  // file is scanned for any way of reading the secret; READS_TOKEN is matched against
  // JSON.stringify'd YAML, where a " in secrets["…"] is escaped as \".
  const READS_TOKEN = /secrets\s*(\.\s*|\[\s*\\?['"])CLOUDFLARE_API_TOKEN/;
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));

  test("is read only by jobs in the cloudflare-production environment, never at workflow level", () => {
    const users: string[] = [];
    for (const file of files) {
      const parsed = read(file);
      expect([
        file,
        READS_TOKEN.test(JSON.stringify(parsed.env ?? {})),
      ]).toEqual([file, false]);
      for (const [name, job] of Object.entries(parsed.jobs)) {
        if (!READS_TOKEN.test(JSON.stringify(job))) continue;
        users.push(`${file}:${name}`);
        expect([`${file}:${name}`, job.environment]).toEqual([
          `${file}:${name}`,
          "cloudflare-production",
        ]);
      }
    }
    expect(users.sort()).toEqual(["deploy.yml:deploy", "preview.yml:preview"]);
  });

  test("the pattern catches every spelling of the secret", () => {
    for (const inner of [
      "secrets.CLOUDFLARE_API_TOKEN",
      "secrets['CLOUDFLARE_API_TOKEN']",
      'secrets["CLOUDFLARE_API_TOKEN"]',
    ])
      for (const text of [expr(inner), JSON.stringify({ T: expr(inner) })])
        expect(READS_TOKEN.test(text)).toBe(true);
    expect(READS_TOKEN.test(expr("vars.CLOUDFLARE_ACCOUNT_ID"))).toBe(false);
  });
});

describe("analytics in the workflows", () => {
  // Only production pages load analytics: deploy.yml's build step is the one place the beacon
  // token is set. Every workflow file is scanned (parsed, so comments don't count) for its names,
  // anywhere: a workflow-level or job-level env, another step's env, or a `run:` line setting one.
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
  const NAMES = ["HUGO_CF_BEACON_TOKEN", "CF_BEACON_TOKEN"];

  test("are set only on deploy.yml's build", () => {
    const places: string[] = [];
    for (const file of files) {
      const parsed = read(file);
      const mentions = (value: unknown) =>
        NAMES.some((n) => JSON.stringify(value ?? {}).includes(n));
      if (mentions(parsed.env)) places.push(`${file}:env`);
      for (const [name, job] of Object.entries(parsed.jobs)) {
        const { steps, ...rest } = job;
        if (mentions(rest)) places.push(`${file}:${name}`);
        for (const s of steps ?? [])
          if (mentions(s)) places.push(`${file}:${name}:${s.name ?? s.id}`);
      }
    }
    expect(places).toEqual(["deploy.yml:deploy:Build"]);
  });

  test("the build sets the beacon token from the secret, and nothing else", () => {
    const build = (deploy.jobs.deploy as Job).steps.find(
      (s) => s.name === "Build",
    );
    expect(build?.env).toEqual({
      HUGO_CF_BEACON_TOKEN: expr("secrets.CF_BEACON_TOKEN"),
    });
  });
});

describe("pins", () => {
  // the action SHAs and the bun version of the reference sites, exactly
  const PINNED: Record<string, string> = {
    "actions/checkout": "3d3c42e5aac5ba805825da76410c181273ba90b1",
    "oven-sh/setup-bun": "0c5077e51419868618aeaa5fe8019c62421857d6",
    "actions/cache": "55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
  };
  test("every job has a timeout, and every job that runs wrangler sends no metrics", () => {
    const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
    for (const file of files)
      for (const [name, job] of Object.entries(read(file).jobs)) {
        const raw = job as Job & { "timeout-minutes"?: number };
        expect([file, name, typeof raw["timeout-minutes"]]).toEqual([
          file,
          name,
          "number",
        ]);
        if (job.steps.some((s) => s.run?.includes("wrangler")))
          expect([file, name, job.env?.WRANGLER_SEND_METRICS]).toEqual([
            file,
            name,
            "false",
          ]);
      }
  });

  test("every action is pinned by commit SHA, and bun is 1.4.5", () => {
    const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
    expect(files.sort()).toEqual(["ci.yml", "deploy.yml", "preview.yml"]);
    for (const file of files)
      for (const [name, job] of Object.entries(read(file).jobs))
        for (const s of job.steps) {
          if (!s.uses) continue;
          const [action, sha] = s.uses.split("@");
          expect([file, name, action, sha]).toEqual([
            file,
            name,
            action,
            PINNED[action ?? ""],
          ]);
          if (action === "oven-sh/setup-bun")
            expect(s.with?.["bun-version"]).toBe("1.4.5");
          if (action === "actions/checkout")
            expect([file, name, s.with?.["persist-credentials"]]).toEqual([
              file,
              name,
              false,
            ]);
        }
  });
});
