import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { strFromU8, strToU8 } from "fflate";
import { createLocalProjectStorage } from "../scripts/local-project.mjs";
import { PROJECT_SAVE_JOURNAL, fingerprintProjectFile } from "../src/lib/project-folder-files.js";
import { commitProjectFolder, recoverProjectFolder } from "../src/lib/project-folder-transaction.js";
import { projectPathOccupied } from "../src/lib/project-folder-storage.js";
import { saveProjectFolderSnapshot } from "../src/lib/project-folder-save.js";
import { createProjectKeycapEntry } from "../src/lib/project-data.js";
import { readProjectImport } from "../src/lib/project-import.js";
import { createLegacyProjectFixture } from "./support/legacy-project-fixture.js";

const encode = (data) => strToU8(JSON.stringify(data));
const manifestPath = "KeycapMaker.json";
const oldStep = "keycaps/Esc-0.STEP";
const missingStep = "keycaps/Esc-1.step";

function projectFiles() {
  const { files, manifest, keycaps } = createLegacyProjectFixture();
  for (const { editorDataPayload, jsonPath, threeMfPath } of keycaps) {
    delete editorDataPayload.params.legacyUnknown;
    files[jsonPath] = encode(editorDataPayload);
    files[threeMfPath] = strToU8("existing 3MF");
  }
  manifest.keycaps[1].stepPath = missingStep;
  files[manifestPath] = encode(manifest);
  files[oldStep] = strToU8("STEP from a previous release");
  files["cad/source.txt"] = strToU8("relative CAD references");
  files["keycaps/New/New.step"] = strToU8("unmanaged STEP");
  return { files, manifest, keycaps };
}

async function directory(t, files = {}) {
  const dir = await mkdtemp(join(tmpdir(), "keycap-project-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [path, bytes] of Object.entries(files)) {
    const filename = join(dir, path);
    await mkdir(dirname(filename), { recursive: true });
    await writeFile(filename, bytes);
  }
  return dir;
}

const preview = () => "data:image/svg+xml,%3Csvg%2F%3E";
const generators = {
  stepSignature: ({ name, keyWidth }) => JSON.stringify([name, keyWidth]),
  generateStep: async ({ name }) => strToU8(`STEP: ${name}`),
  generateThreeMf: async () => strToU8("regenerated 3MF"),
  generateKeyboard: async () => strToU8("regenerated keyboard"),
  encodePreview: async () => strToU8("<svg/>"),
};

test("legacy paths, missing STEP and new keys are handled without replacing unrelated files", async (t) => {
  const { files } = projectFiles();
  const dir = await directory(t, files);
  const storage = await createLocalProjectStorage(dir);
  storage.occupied = (path) => projectPathOccupied(storage, path);
  storage.commit = (expected, changes, options) => commitProjectFolder(storage, expected, changes, options);
  const baseline = await readProjectImport({ ...storage, preview });
  assert.equal(baseline.report.blocksOverwrite, false);
  assert.equal(baseline.project.keycaps[0].stepPath, oldStep);
  const newEntry = createProjectKeycapEntry({}, { id: "new", name: "New", editorDataPayload: {
    name: "New", keyWidth: 18,
  } });
  const project = { ...baseline.project, keycaps: [...baseline.project.keycaps, newEntry] };
  const result = await saveProjectFolderSnapshot({ project, baseline, storage, ...generators });
  assert.deepEqual(result.stepPaths, [missingStep, "keycaps/New-2/New.step"]);
  assert.equal(strFromU8(await storage.read(oldStep)), strFromU8(files[oldStep]));
  assert.equal(strFromU8(await storage.read("cad/source.txt")), "relative CAD references");
  assert.equal(strFromU8(await storage.read("keycaps/New/New.step")), "unmanaged STEP");
  assert.equal(strFromU8(await storage.read("keycaps/New-2/New.step")), "STEP: New");
  assert.equal(JSON.parse(strFromU8(await storage.read("keycaps/New-2/New.json"))).name, "New");
  const reopened = await readProjectImport({ ...storage, preview });
  assert.equal(reopened.report.blocksOverwrite, false);
  assert.deepEqual(reopened.project.keycaps.map(({ stepPath }) => stepPath), [oldStep, missingStep, "keycaps/New-2/New.step"]);
  const noOp = await saveProjectFolderSnapshot({ project: reopened.project, baseline: reopened, storage, ...generators });
  assert.deepEqual(noOp.updatedPaths, []);
});

test("a legacy STEP candidate shared by multiple keycaps blocks overwrite", async () => {
  const { files, manifest } = projectFiles();
  const [first, second] = manifest.keycaps;
  const sharedStep = first.jsonPath.replace(/\.json$/, ".step");
  files[sharedStep] = files[oldStep];
  delete files[oldStep];
  files[first.jsonPath.replace(/\.json$/, ".3mf")] = files[second.threeMfPath];
  second.threeMfPath = first.jsonPath.replace(/\.json$/, ".3mf");
  delete second.stepPath;
  const source = { name: manifest.name, read: (path) => files[path] ?? null, preview };
  for (const keycaps of [[first, second], [second, first]]) {
    files[manifestPath] = encode({ ...manifest, keycaps });
    const result = await readProjectImport(source);
    assert.equal(result.report.blocksOverwrite, true);
    assert.deepEqual(result.project.keycaps.map(({ stepPath }) => stepPath), [undefined, undefined]);
    const ambiguous = result.report.diagnostics.filter(({ code }) => code === "ambiguous_step");
    assert.deepEqual(ambiguous.map(({ itemPath }) => itemPath).sort(), ["/keycaps/0/stepPath", "/keycaps/1/stepPath"]);
    assert.ok(ambiguous.every(({ originalValue, severity }) => originalValue[0] === sharedStep && severity === "error"));
  }

  files[manifestPath] = encode({ ...manifest, keycaps: [{ ...first, stepPath: sharedStep }, second] });
  const explicit = await readProjectImport(source);
  assert.equal(explicit.report.blocksOverwrite, false);
  assert.deepEqual(explicit.project.keycaps.map(({ stepPath }) => stepPath), [sharedStep, undefined]);
});

test("diagnostics describe malformed and unrecognized fields while retaining editor source data", async () => {
  const { files, manifest, keycaps } = projectFiles();
  const [first, second] = keycaps;
  const source = { name: manifest.name, read: (path) => files[path] ?? null, preview };
  manifest.placements[0].slotId = "unavailable";
  manifest.keyboard.keys[0].x = "1.5";
  manifest.unrecognized = { future: true };
  delete manifest.keycaps[0].displayOrder;
  delete files[second.previewPath];
  first.editorDataPayload.params.future = { opaque: true };
  first.editorDataPayload.params.keyWidth = "18.4";
  files[manifestPath] = encode(manifest);
  files[first.jsonPath] = encode(first.editorDataPayload);
  const result = await readProjectImport(source);
  const at = (path, item) => result.report.diagnostics.find(({ filePath, itemPath }) => filePath === path && itemPath === item);
  assert.equal(result.report.status, "loaded");
  assert.equal(result.report.blocksOverwrite, true);
  assert.equal(at(manifestPath, "/placements/0/slotId").disposition, "not_adopted");
  assert.equal(at(manifestPath, "/unrecognized").code, "unsupported_field");
  assert.equal(at(manifestPath, "/keycaps/0/displayOrder").adoptedValue, 0);
  assert.equal(at(manifestPath, "/keyboard/keys/0/x").adoptedValue, 1.5);
  assert.equal(at(second.previewPath, "").code, "missing_file");
  assert.equal(at(first.jsonPath, "/params/keyWidth").adoptedValue, 18.4);
  assert.equal(at(first.jsonPath, "/params/future").disposition, "preserved");
  assert.deepEqual(result.project.keycaps[0].editorDataPayload.params.future, { opaque: true });

  files[first.jsonPath] = strToU8("{");
  files[second.jsonPath] = encode({ ...second.editorDataPayload, schemaVersion: 999 });
  const failed = await readProjectImport(source);
  assert.equal(failed.project, null);
  assert.equal(failed.report.status, "failed");
  assert.ok(failed.report.diagnostics.some(({ code, filePath }) => code === "invalid_json" && filePath === first.jsonPath));
  assert.ok(failed.report.diagnostics.some(({ code, itemPath, detectedVersion, supportedVersions }) =>
    code === "unsupported_schema_version" && itemPath === "/schemaVersion" && detectedVersion === 999 && supportedVersions[0] === 5));
});

test("generation errors never write project files, and edits during generation stop commit", async (t) => {
  const { files } = projectFiles();
  const dir = await directory(t, files);
  const storage = await createLocalProjectStorage(dir);
  const baseline = await readProjectImport({ ...storage, preview });
  const project = structuredClone(baseline.project);
  const untouched = await readFile(join(dir, manifestPath));
  storage.occupied = (path) => projectPathOccupied(storage, path);
  storage.commit = (expected, changes, options) => commitProjectFolder(storage, expected, changes, options);
  await assert.rejects(saveProjectFolderSnapshot({ project, baseline, storage, ...generators,
    generateStep: async () => { throw new Error("generator failed"); },
  }), /generator failed/);
  assert.equal(await storage.hasJournal(), false);
  assert.equal(await storage.read(missingStep), null);

  await assert.rejects(saveProjectFolderSnapshot({ project, baseline, storage, ...generators,
    generateStep: async () => {
      await writeFile(join(dir, oldStep), "External edit");
      return strToU8("new STEP");
    },
  }), { code: "project_conflict", paths: [oldStep] });
  assert.deepEqual(await readFile(join(dir, manifestPath)), untouched);
  assert.equal(await storage.read(missingStep), null);
  assert.equal(strFromU8(await storage.read(oldStep)), "External edit");
});

test("abort during commit rolls back, and a new process recovers a forcibly interrupted commit", async (t) => {
  const files = { "design.json": strToU8("old JSON"), "design.step": strToU8("old STEP") };
  const dir = await directory(t, files);
  const storage = await createLocalProjectStorage(dir);
  const expected = new Map(await Promise.all(Object.entries(files).map(async ([path, bytes]) => [path, await fingerprintProjectFile(bytes)])));
  const changes = new Map([["design.json", strToU8("new JSON")], ["design.step", strToU8("new STEP")]]);
  const controller = new AbortController();
  await assert.rejects(commitProjectFolder({ ...storage, async write(path, bytes) {
    await storage.write(path, bytes);
    if (path === "design.json") {
      await assert.rejects(recoverProjectFolder(await createLocalProjectStorage(dir)), { code: "project_recovery_required" });
      controller.abort();
    }
  } }, expected, changes, { signal: controller.signal }), { name: "AbortError" });
  assert.equal(await storage.hasJournal(), false);
  assert.equal(strFromU8(await storage.read("design.json")), "old JSON");

  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { createLocalProjectStorage } from "./scripts/local-project.mjs";
    import { commitProjectFolder } from "./src/lib/project-folder-transaction.js";
    const storage = await createLocalProjectStorage(process.argv[1]);
    const changes = new Map(${JSON.stringify([...changes].map(([path, bytes]) => [path, [...bytes]]))}.map(([path, bytes]) => [path, Uint8Array.from(bytes)]));
    await commitProjectFolder({ ...storage, async write(path, bytes) {
      await storage.write(path, bytes);
      if (path === "design.json") process.exit(75);
    } }, new Map(${JSON.stringify([...expected])}), changes);
  `, dir], { cwd: new URL("../", import.meta.url), encoding: "utf8" });
  assert.equal(child.status, 75, child.stderr);
  assert.equal(strFromU8(await storage.read("design.json")), "new JSON");
  assert.equal(await recoverProjectFolder(await createLocalProjectStorage(dir)), true);
  assert.equal(strFromU8(await storage.read("design.json")), "old JSON");
  assert.equal(strFromU8(await storage.read("design.step")), "old STEP");
  assert.equal(await storage.hasJournal(), false);
});

test("local storage rejects a symlink and preserves an unrelated journal directory", async (t) => {
  const dir = await directory(t, { [`${PROJECT_SAVE_JOURNAL}/keep`]: strToU8("user file") });
  const target = await directory(t, { "outside.json": strToU8("outside") });
  await symlink(join(target, "outside.json"), join(dir, "symlink.json"));
  const storage = await createLocalProjectStorage(dir);
  await assert.rejects(storage.read("symlink.json"), { code: "path_conflict" });
  await assert.rejects(recoverProjectFolder(storage), { code: "project_recovery_required" });
  assert.equal(strFromU8(await storage.read(`${PROJECT_SAVE_JOURNAL}/keep`)), "user file");
});
