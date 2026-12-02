#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import regressionScopes from "../test/regression-scopes.json" with { type: "json" };

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(MODULE_DIR, "..");
const ZERO_SHA = /^0+$/;
const SAFE_PACKAGE_METADATA_FIELDS = new Set([
  "author",
  "bugs",
  "contributors",
  "description",
  "funding",
  "homepage",
  "keywords",
  "license",
  "name",
  "private",
  "repository",
  "version",
]);

const CLASS_RANK = {
  dedicated: 0,
  metadata: 1,
  documentation: 2,
  validation: 3,
  artifact: 4,
};

function stableJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function changedObjectKeys(before = {}, after = {}) {
  return [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
    .filter((key) => stableJson(before?.[key]) !== stableJson(after?.[key]));
}

function globToRegExp(pattern) {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replaceAll("**/", "\u0001")
    .replaceAll("**", "\u0000")
    .replaceAll("*", "[^/]*")
    .replaceAll("\u0001", "(?:.*/)?")
    .replaceAll("\u0000", ".*");
  return new RegExp(`^${escaped}$`);
}

function matchesAny(file, patterns = []) {
  return patterns.some((pattern) => globToRegExp(pattern).test(file));
}

const scopeByTestFile = new Map(Object.entries(regressionScopes).flatMap(([scope, tests]) => [
  ...tests.node.map((file) => [`test/${file}`, scope]),
  ...tests.browser.map((file) => [`test/e2e/${file}`, scope]),
]));

function regressionMatrix(selected) {
  return {
    include: Object.entries(regressionScopes)
      .filter(([scope]) => selected.has(scope))
      .map(([scope, { browser }]) => ({ scope, browser: browser.length > 0 })),
  };
}

function planValidation(change) {
  const result = classifyChangeSet(change);
  if (!result.test) return { ...result, regression: regressionMatrix(new Set()) };

  const selected = new Set(["repository"]);
  if (!change.manual) {
    for (const file of change.files) {
      if (!classifyChangeSet({ ...change, files: [file] }).test) continue;
      const scope = scopeByTestFile.get(file);
      const matchingScopes = new Set((change.policy.regressionPaths ?? [])
        .filter(({ patterns }) => matchesAny(file, patterns))
        .flatMap(({ scopes }) => scopes));
      if (scope) matchingScopes.add(scope);
      if (matchingScopes.size === 0 || [...matchingScopes].some((name) => !Object.hasOwn(regressionScopes, name))) {
        return {
          ...result,
          regression: regressionMatrix(new Set(Object.keys(regressionScopes))),
          scopeFallback: `${file}: no complete regression scope mapping`,
        };
      }
      matchingScopes.forEach((name) => selected.add(name));
    }
  } else {
    Object.keys(regressionScopes).forEach((scope) => selected.add(scope));
  }
  return { ...result, regression: regressionMatrix(selected) };
}

function normalizeLockGraph(lock) {
  if (!lock) {
    return null;
  }

  const packages = {};
  for (const [packagePath, metadata] of Object.entries(lock.packages ?? {})) {
    if (packagePath === "") {
      packages[packagePath] = {
        dependencies: metadata.dependencies ?? {},
        devDependencies: metadata.devDependencies ?? {},
        optionalDependencies: metadata.optionalDependencies ?? {},
      };
      continue;
    }
    packages[packagePath] = {
      version: metadata.version,
      resolved: metadata.resolved,
      integrity: metadata.integrity,
      dependencies: metadata.dependencies ?? {},
      optionalDependencies: metadata.optionalDependencies ?? {},
      peerDependencies: metadata.peerDependencies ?? {},
      dev: Boolean(metadata.dev),
      optional: Boolean(metadata.optional),
      os: metadata.os ?? [],
      cpu: metadata.cpu ?? [],
    };
  }

  return {
    lockfileVersion: lock.lockfileVersion,
    packages,
  };
}

function packageChangeClass(beforePackage, afterPackage) {
  if (!beforePackage || !afterPackage) {
    return "artifact";
  }

  const changedKeys = changedObjectKeys(beforePackage, afterPackage);
  if (changedKeys.length === 0 || changedKeys.every((key) => SAFE_PACKAGE_METADATA_FIELDS.has(key))) {
    return "metadata";
  }

  const nonMetadataKeys = changedKeys.filter((key) => !SAFE_PACKAGE_METADATA_FIELDS.has(key));
  if (nonMetadataKeys.length === 1 && nonMetadataKeys[0] === "scripts") {
    const scriptKeys = changedObjectKeys(beforePackage.scripts, afterPackage.scripts);
    if (scriptKeys.every((key) => key === "test" || key.startsWith("test:") || key.startsWith("lint:"))) {
      return "validation";
    }
  }

  return "artifact";
}

export function classifyChangeSet({
  files,
  policy,
  beforePackage = null,
  afterPackage = null,
  beforeLock = null,
  afterLock = null,
  manual = false,
}) {
  if (manual) {
    return {
      classification: "artifact",
      docs: false,
      test: true,
      build: true,
      reasons: ["manual execution requests the complete release gate"],
    };
  }

  const normalizedFiles = [...new Set(files.map((file) => file.replaceAll("\\", "/")))].sort();
  const reasons = [];
  let classification = "dedicated";

  const raise = (nextClass, reason) => {
    if (CLASS_RANK[nextClass] > CLASS_RANK[classification]) {
      classification = nextClass;
    }
    reasons.push(reason);
  };

  for (const file of normalizedFiles) {
    if (file === "package.json") {
      const packageClass = packageChangeClass(beforePackage, afterPackage);
      raise(packageClass, `${file}: ${packageClass}`);
      continue;
    }

    if (file === "package-lock.json") {
      const graphChanged = stableJson(normalizeLockGraph(beforeLock)) !== stableJson(normalizeLockGraph(afterLock));
      raise(graphChanged ? "artifact" : "metadata", `${file}: ${graphChanged ? "dependency graph changed" : "metadata only"}`);
      continue;
    }

    if (matchesAny(file, policy.dedicatedWorkflowOwnership)) {
      reasons.push(`${file}: owned by a dedicated workflow`);
      continue;
    }
    if (matchesAny(file, policy.documentation)) {
      raise("documentation", `${file}: repository documentation`);
      continue;
    }
    if (matchesAny(file, policy.published)) {
      raise("artifact", `${file}: published source or asset`);
      continue;
    }
    if (matchesAny(file, policy.validation)) {
      raise("validation", `${file}: test, validation, automation, or workflow`);
      continue;
    }
    raise("artifact", `${file}: unclassified files use the safe artifact gate`);
  }

  if (normalizedFiles.length === 0) {
    classification = "metadata";
    reasons.push("no changed files");
  }

  return {
    classification,
    docs: classification === "documentation",
    test: classification === "validation" || classification === "artifact",
    build: classification === "artifact",
    reasons,
  };
}

function parseJson(text) {
  return text == null ? null : JSON.parse(text);
}

function git(repoRoot, args, { allowFailure = false } = {}) {
  try {
    return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    if (allowFailure) {
      return null;
    }
    throw error;
  }
}

function readAtRevision(repoRoot, revision, file) {
  return git(repoRoot, ["show", `${revision}:${file}`], { allowFailure: true });
}

function resolveCommit(repoRoot, revision) {
  if (!revision || ZERO_SHA.test(revision)) return null;
  return git(repoRoot, ["rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`], { allowFailure: true })?.trim() ?? null;
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--manual") {
      args.manual = true;
    } else if (value.startsWith("--")) {
      args[value.slice(2)] = argv[index + 1];
      index += 1;
    }
  }
  return args;
}

function appendGithubOutputs(result) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    return;
  }
  const output = [
    `classification=${result.classification}`,
    `docs=${result.docs}`,
    `test=${result.test}`,
    `build=${result.build}`,
    `test_matrix=${JSON.stringify(result.regression)}`,
  ].join("\n");
  fs.appendFileSync(outputPath, `${output}\n`);
}

export function classifyGitRange({ repoRoot = DEFAULT_REPO_ROOT, base, fallbackBase, head = "HEAD", manual = false }) {
  const policy = JSON.parse(fs.readFileSync(path.join(repoRoot, ".github/change-policy.json"), "utf8"));
  if (manual) return planValidation({ files: [], policy, manual: true });

  const validatedBase = resolveCommit(repoRoot, base);
  const before = validatedBase ?? resolveCommit(repoRoot, fallbackBase);
  const after = head === null ? null : resolveCommit(repoRoot, head);
  if (head !== null && !after) throw new Error(`Head revision ${head} is unavailable.`);
  if (!before) {
    const full = planValidation({ files: [], policy, manual: true });
    return { ...full, reasons: ["No validated base revision is available; use the complete gate."] };
  }

  const files = git(repoRoot, ["diff", "--no-renames", "--name-only", "-z", before, ...(after ? [after] : []), "--"])
    .split("\0").filter(Boolean);
  if (!after) {
    files.push(...git(repoRoot, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean));
  }
  const readAfter = (file) => {
    if (after) return readAtRevision(repoRoot, after, file);
    const filename = path.join(repoRoot, file);
    return fs.existsSync(filename) ? fs.readFileSync(filename, "utf8") : null;
  };
  const plan = planValidation({
    files: [...new Set(files)].sort(),
    policy,
    beforePackage: parseJson(readAtRevision(repoRoot, before, "package.json")),
    afterPackage: parseJson(readAfter("package.json")),
    beforeLock: parseJson(readAtRevision(repoRoot, before, "package-lock.json")),
    afterLock: parseJson(readAfter("package-lock.json")),
  });
  if (validatedBase) return plan;

  return {
    ...plan,
    docs: false,
    test: true,
    regression: regressionMatrix(new Set(Object.keys(regressionScopes))),
    scopeFallback: "No validated base revision is available; use the pushed range for build classification and run all tests.",
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const result = classifyGitRange({
    repoRoot: path.resolve(args.repo ?? DEFAULT_REPO_ROOT),
    base: args.base,
    fallbackBase: args["fallback-base"],
    head: args.head ?? "HEAD",
    manual: Boolean(args.manual),
  });
  appendGithubOutputs(result);
  console.log(JSON.stringify(result, null, 2));
}
