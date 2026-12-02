import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import policy from "../.github/change-policy.json" with { type: "json" };
import { classifyGitRange } from "../scripts/change-classification.mjs";
import scopes from "./regression-scopes.json" with { type: "json" };

test("each regression scope has tests to run", () => {
  for (const [name, { node, browser }] of Object.entries(scopes)) {
    assert.ok(node.length + browser.length > 0, name);
  }
});

for (const [layer, pattern, directory] of [
  ["node", "**/*.test.js", new URL("./", import.meta.url)],
  ["browser", "**/*.spec.js", new URL("./e2e/", import.meta.url)],
]) {
  test(`every ${layer} regression file belongs to exactly one scope`, () => {
    const registered = Object.values(scopes).flatMap(scope => scope[layer]);
    const files = globSync(pattern, { cwd: directory }).map(path => path.replaceAll("\\", "/"));
    assert.deepEqual(registered.sort(), files.sort());
  });
}

test("regression path rules refer to registered scopes", () => {
  for (const rule of policy.regressionPaths) {
    assert.ok(rule.patterns.length > 0);
    assert.ok(rule.scopes.length > 0);
    for (const scope of rule.scopes) assert.ok(Object.hasOwn(scopes, scope), scope);
  }
});

function createGitFixture(t) {
  const repoRoot = mkdtempSync(join(tmpdir(), "keycap-regression-"));
  t.after(() => rmSync(repoRoot, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", [
    "-c", "user.name=Regression Test", "-c", "user.email=regression@example.invalid", "-c", "commit.gpgsign=false", ...args,
  ], { cwd: repoRoot, encoding: "utf8" }).trim();
  const write = (file, value = "fixture\n") => {
    const filename = join(repoRoot, file);
    mkdirSync(dirname(filename), { recursive: true });
    writeFileSync(filename, value);
  };
  const commit = (message) => {
    git("add", "-A");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  const plan = (options = {}) => classifyGitRange({ repoRoot, base: "HEAD", head: null, ...options });
  git("init", "-q");
  write(".github/change-policy.json", JSON.stringify(policy));
  write("README.md");
  write("src/i18n/project/ja.js");
  write("src/lib/keyboard-ui.js");
  write("package.json", JSON.stringify({ name: "fixture" }));
  const base = commit("Baseline");
  return { base, git, write, commit, plan, repoRoot };
}

function selectedScopes(plan) {
  return plan.regression.include.map(({ scope }) => scope);
}

test("variant copy selects only the project and repository scopes in both the worktree and a committed CI range", (t) => {
  const { base, git, write, commit, plan, repoRoot } = createGitFixture(t);
  write("src/i18n/project/ja.js", "バリエーション\n");
  git("add", "src/i18n/project/ja.js");
  write("src/i18n/project/新しい 言語.js");
  write("README.md", "Documentation update\n");
  write("package.json", JSON.stringify({ name: "fixture", description: "Metadata update" }));
  const expected = { include: [{ scope: "project", browser: true }, { scope: "repository", browser: false }] };
  assert.deepEqual(plan().regression, expected);
  assert.deepEqual(plan({ head: "HEAD" }).regression.include, []);
  const head = commit("Variant copy and documentation");
  assert.deepEqual(plan({ base, head }).regression, expected);
  assert.equal(plan({ base, head }).build, true);

  const classifier = fileURLToPath(new URL("../scripts/change-classification.mjs", import.meta.url));
  const githubOutput = join(repoRoot, "github-output");
  execFileSync(process.execPath, [classifier, "--repo", repoRoot, "--base", base, "--head", head], {
    env: { ...process.env, GITHUB_OUTPUT: githubOutput },
  });
  const matrix = readFileSync(githubOutput, "utf8").split("\n").find((line) => line.startsWith("test_matrix="));
  assert.equal(matrix, `test_matrix=${JSON.stringify(expected)}`);
});

test("registered tests select their owner and a rename includes the dependencies of the removed path", (t) => {
  const { git, write, plan } = createGitFixture(t);
  write("test/e2e/export.spec.js");
  assert.deepEqual(selectedScopes(plan()), ["export", "repository"]);
  git("mv", "src/lib/keyboard-ui.js", "src/i18n/project/renamed.js");
  assert.deepEqual(selectedScopes(plan()), ["project", "keyboard", "export", "preview", "webmcp", "repository"]);
});

test("a cumulative CI range includes changes from a skipped run before a docs-only push", (t) => {
  const { base, write, commit, plan } = createGitFixture(t);
  write("src/i18n/project/ja.js", "Variant copy\n");
  const skipped = commit("Unvalidated project edit");
  write("README.md", "Documentation update\n");
  const head = commit("Documentation push");
  assert.equal(plan({ base: skipped, head }).docs, true);
  assert.deepEqual(selectedScopes(plan({ base, head })), ["project", "repository"]);
  const fallback = plan({ base: "missing", fallbackBase: skipped, head });
  assert.equal(fallback.build, false);
  assert.deepEqual(selectedScopes(fallback), Object.keys(scopes));
});

test("shared paths, unknown tests, missing bases, and manual runs fall back to the full matrix", (t) => {
  const { write, plan } = createGitFixture(t);
  const full = Object.keys(scopes);
  assert.deepEqual(selectedScopes(plan({ base: "missing" })), full);
  assert.deepEqual(selectedScopes(plan({ manual: true })), full);
  write("test/new-unregistered.test.js");
  assert.deepEqual(selectedScopes(plan()), full);
  write("src/main.js");
  const shared = plan();
  assert.deepEqual(selectedScopes(shared), full);
  assert.match(shared.scopeFallback, /src\/main\.js/);
});
