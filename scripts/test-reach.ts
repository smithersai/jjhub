import { posix } from "node:path";

type Read = (file: string) => string;
interface Manifest { name?: string; workspaces?: string[]; scripts?: Record<string, string> }
interface Gate {
  if?: string | boolean;
  "continue-on-error"?: string | boolean;
}
interface Push { branches?: string[]; "branches-ignore"?: string[]; tags?: string[]; "tags-ignore"?: string[] }
interface Workflow {
  on?: string | string[] | { push?: Push | null };
  jobs?: Record<string, Gate & { steps?: (Gate & { run?: string; "working-directory"?: string })[] }>;
}

/** A manual run or a push of a release tag cannot protect commits on main. */
function runsOnMain(events: Workflow["on"]): boolean {
  if (typeof events === "string") return events === "push";
  if (Array.isArray(events)) return events.includes("push");
  if (!events || events.push === undefined) return false;
  const push = events.push;
  if (!push) return true;
  if (push.branches) {
    // GitHub processes positive and negative patterns in order.
    let included = false;
    for (const pattern of push.branches) {
      const exclude = pattern.startsWith("!");
      if (new Bun.Glob(exclude ? pattern.slice(1) : pattern).match("main")) included = !exclude;
    }
    return included;
  }
  if (push["branches-ignore"]) return !push["branches-ignore"].some((pattern) => new Bun.Glob(pattern).match("main"));
  return !push.tags && !push["tags-ignore"];
}

const literalFalse = (value: unknown) => /^(?:false|\$\{\{\s*false\s*\}\})$/i.test(String(value).trim());
const required = (gate: Gate) => !literalFalse(gate.if) && literalFalse(gate["continue-on-error"] ?? false);

const testFile = /\.(test|spec)\.[cm]?[jt]sx?$/;
const runner = /^(?:bun test|vitest run|(?:tsx|node) --test)(?=\s|$)(.*)$/;

/** The test files that one shell command, run in `cwd`, hands to its runner. */
function selected(command: string, cwd: string, tests: string[]): string[] {
  const match = runner.exec(command);
  if (!match) return [];
  const words = match[1]!.trim().split(/\s+/).filter(Boolean);
  if (words.some((word) => ["--list", "--dry-run", "--test-only", "--only"].includes(word))) return [];
  const paths = words.filter((word, i) => !word.startsWith("-") && !/^--(preload|config)$/.test(words[i - 1] ?? ""));
  if (!paths.length) return tests.filter((file) => file.startsWith(cwd ? cwd + "/" : ""));
  return paths.flatMap((path) => {
    const target = posix.join(cwd, path);
    const glob = new Bun.Glob(target);
    return tests.filter((file) => file === target || file.startsWith(target.replace(/\/?$/, "/")) || glob.match(file));
  });
}

/**
 * A test that no workflow runs protects nothing, and nobody sees it break.
 * Follow every push workflow's commands through the package scripts they name,
 * and report each test file that none of them reaches.
 */
export function checkTestReach(files: string[], read: Read): string[] {
  const tests = files.filter((file) => testFile.test(file));
  const reached = new Set<string>();
  const manifest = (dir: string): Manifest => {
    const path = posix.join(dir, "package.json");
    return files.includes(path) ? JSON.parse(read(path)) as Manifest : {};
  };
  const workspaces = (manifest("").workspaces ?? []).flatMap((pattern) =>
    files.filter((file) => new Bun.Glob(pattern + "/package.json").match(file)).map((file) => posix.dirname(file)));

  function follow(text: string, cwd: string, seen: string[] = []): void {
    for (const line of text.replaceAll("\\\n", " ").split("\n")) {
      // Be conservative about shell syntax that can mask a runner's exit status.
      const active = line.replace(/(^|\s)#.*$/, "").trim();
      if (/[|&]/.test(active.replaceAll("&&", ""))) continue;
      for (const part of active.split(/&&|;/)) {
        const command = part.trim().replace(/^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S+)\s+)+/, "");
        for (const file of selected(command, cwd, tests)) reached.add(file);
        const run = /^bun run (?:--filter '([^']+)' )?([\w:-]+)(?:\s|$)/.exec(command);
        if (!run) continue;
        const [, filter, name] = run;
        const dirs = filter === undefined ? [cwd]
          : workspaces.filter((dir) => filter === "*" || manifest(dir).name === filter);
        for (const dir of dirs) {
          const script = manifest(dir).scripts?.[name!];
          if (script && !seen.includes(dir + ":" + name)) follow(script, dir, [...seen, dir + ":" + name]);
        }
      }
    }
  }

  for (const file of files.filter((name) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(name))) {
    const { on, jobs } = Bun.YAML.parse(read(file)) as Workflow;
    if (!runsOnMain(on)) continue;
    for (const job of Object.values(jobs ?? {})) {
      if (!required(job)) continue;
      for (const step of job.steps ?? []) {
        if (step.run && required(step)) follow(step.run, step["working-directory"] ?? "");
      }
    }
  }
  return tests.filter((file) => !reached.has(file)).map((file) =>
    file + ": no workflow runs this test as a required check on pushes to main. Add it to its workspace's `test` script, or to a workflow step");
}
