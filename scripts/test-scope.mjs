import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { classifyGitRange } from "./change-classification.mjs";
import scopes from "../test/regression-scopes.json" with { type: "json" };

const root = fileURLToPath(new URL("../", import.meta.url));
const [scope, ...args] = process.argv.slice(2);

function runTests(scope, layer, args, command = process.execPath) {
  console.log(`\n[${scope}] ${layer}`);
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.error) console.error(result.error);
  if (result.status !== 0) process.exitCode = 1;
  return `[${scope}] ${layer}: ${result.status === 0 ? "PASS" : "FAIL"}`;
}

function runScope(scope) {
  const { node, browser } = scopes[scope];
  const results = [];
  if (node.length) {
    const files = node.map(file => `test/${file}`);
    results.push(runTests(scope, "Node", ["--test", ...files]));
  }
  if (browser.length) {
    const cli = fileURLToPath(import.meta.resolve("@playwright/test/cli"));
    results.push(runTests(scope, "Playwright", [cli, "test", "--config", "test/e2e/playwright.config.js", `--project=${scope}`]));
  }
  console.log(results.join("\n"));
}

function runAffectedTests(args) {
  const { values } = parseArgs({
    args,
    options: {
      base: { type: "string", default: "HEAD" },
      head: { type: "string" },
      list: { type: "boolean" },
    },
  });
  const plan = classifyGitRange({ base: values.base, head: values.head ?? null });
  console.log(JSON.stringify(plan, null, 2));
  if (values.list) return;

  if (plan.docs) {
    console.log(runTests("documentation", "Documentation check", ["run", "test:docs"], "npm"));
  }
  for (const { scope } of plan.regression.include) runScope(scope);
  if (plan.regression.include.some(({ scope }) => scope === "repository")) {
    console.log(runTests("repository", "Workflow lint", [], "actionlint"));
  }
}

if (scope === "--affected") {
  runAffectedTests(args);
} else if (scope === "--matrix" && args.length === 0) {
  console.log(JSON.stringify(classifyGitRange({ manual: true }).regression));
} else if (args.length === 0 && Object.hasOwn(scopes, scope)) {
  runScope(scope);
} else {
  console.error(`Usage: npm run test:scope -- <${Object.keys(scopes).join("|")}>`);
  console.error("       npm run test:affected -- [--base <ref>] [--head <ref>] [--list]");
  process.exitCode = 1;
}
