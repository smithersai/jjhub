import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { checkTestReach } from "./test-reach";

const queryDir = "db/queries/";
const adapterDir = "apps/server/src/db/";

function declarations(text: string): string[] {
  return Array.from(text.matchAll(/--\s*name:\s*(\w+)\s+(:\w+)/g), m => m[1] + " " + m[2]).sort();
}

// sqlc copies the name and result mode into the generated query string.
// Compare declarations, not SQL text: sqlc rewrites parameters and expands "*".
export function checkProjections(files: string[], read: (file: string) => string): string[] {
  const errors: string[] = [];
  const queries = files.filter(f => f.startsWith(queryDir) && f.endsWith(".sql"));
  const adapters = new Set(files.filter(f => f.startsWith(adapterDir) && f.endsWith("_sql.ts")));
  if (!queries.length) errors.push("No sqlc queries found in " + queryDir);
  for (const file of queries) {
    const target = adapterDir + file.slice(queryDir.length, -4) + "_sql.ts";
    if (!adapters.delete(target)) {
      errors.push(file + ": missing " + target + ". Run bun run sqlc");
      continue;
    }
    const source = declarations(read(file));
    const generated = declarations(read(target));
    if (!source.length) errors.push(file + ": no named queries");
    if (source.join("\n") !== generated.join("\n")) {
      const index = source.findIndex((name, i) => generated[i] !== name);
      const first = index < 0 ? source.length : index;
      errors.push(target + ": expected " + (source[first] ?? "end of queries") +
        ", found " + (generated[first] ?? "end of queries") + ". Run bun run sqlc");
    }
  }
  for (const path of adapters) errors.push(path + ": generated adapter has no query file");
  return errors;
}

// Conditional feature and platform gates are legitimate. A committed
// test.only or describe.skip silently changes what the whole CI suite covers.
export function checkTestCalls(source: ts.SourceFile): string[] {
  const errors: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const call = node.expression;
      if (ts.isIdentifier(call.expression) && /^(describe|test|it)$/.test(call.expression.text)
        && /^(only|skip|todo)$/.test(call.name.text)) {
        const { line, character } = source.getLineAndCharacterOfPosition(call.getStart(source));
        errors.push(source.fileName + ":" + (line + 1) + ":" + (character + 1) +
          ": remove " + call.getText(source) + " or document a conditional gate");
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return errors;
}

export function lint(root: string): string[] {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
    cwd: root, encoding: "utf8",
  }).split("\0").filter(Boolean);
  const read = (file: string) => readFileSync(resolve(root, file), "utf8");
  const errors = [...checkProjections(files, read), ...checkTestReach(files, read)];
  const typescript = files.filter(file => /\.(?:[cm]?ts|tsx)$/.test(file));
  if (!typescript.length) errors.push("No TypeScript sources found");
  const program = ts.createProgram(typescript.map(file => resolve(root, file)), {
    noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest, jsx: ts.JsxEmit.Preserve,
  });
  for (const file of typescript) {
    const source = program.getSourceFile(resolve(root, file));
    if (!source) {
      errors.push(file + ": missing TypeScript source");
      continue;
    }
    for (const issue of program.getSyntacticDiagnostics(source)) {
      const { line, character } = source.getLineAndCharacterOfPosition(issue.start ?? 0);
      errors.push(file + ":" + (line + 1) + ":" + (character + 1) + " TS" + issue.code +
        " " + ts.flattenDiagnosticMessageText(issue.messageText, "\n"));
    }
    if (/\.(test|spec)\.[cm]?tsx?$/.test(file)) errors.push(...checkTestCalls(source));
  }
  return errors;
}

if (import.meta.main) {
  const errors = lint(resolve(import.meta.dir, ".."));
  for (const error of errors) console.error(error);
  if (errors.length) process.exitCode = 1;
  else console.log("TypeScript syntax, test selection, test reach and sqlc query declarations passed");
}
