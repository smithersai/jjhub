import { posix } from "node:path";

type Read = (file: string) => string;
interface Manifest { name?: string; workspaces?: string[]; scripts?: Record<string, string> }
interface Workflow { jobs?: Record<string, { steps?: { run?: string; "working-directory"?: string }[] }> }

const testFile = /\.(test|spec)\.[cm]?[jt]sx?$/;
const runner = /(?:^|\s)(?:bun test|vitest run|(?:tsx|node) --test)(?=\s|$)(.*)$/;

/** The test files that one shell command, run in `cwd`, hands to its runner. */
function selected(command: string, cwd: string, tests: string[]): string[] {
  const match = runner.exec(command);
  if (!match) return [];
  const words = match[1]!.trim().split(/\s+/).filter(Boolean);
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
    for (const line of text.replaceAll("\\\n", " ").split(/\n|&&|;/)) {
      const command = line.replace(/(^|\s)#.*$/, "").trim();
      for (const file of selected(command, cwd, tests)) reached.add(file);
      const run = /(?:^|\s)bun run (?:--filter '([^']+)' )?([\w:-]+)/.exec(command);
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

  for (const file of files.filter((name) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(name))) {
    const { jobs } = Bun.YAML.parse(read(file)) as Workflow;
    for (const job of Object.values(jobs ?? {})) {
      for (const step of job.steps ?? []) if (step.run) follow(step.run, step["working-directory"] ?? "");
    }
  }
  return tests.filter((file) => !reached.has(file)).map((file) =>
    file + ": no workflow runs this test. Add it to its workspace's `test` script, or to a workflow step");
}
