import { strToU8 } from "fflate";
import {
  PROJECT_MANIFEST_FILENAME, PROJECT_KEYBOARD_THREE_MF_PATH, createProjectManifest, createProjectPreviewPlaceholderDataUrl, getProjectPreviewImageExtension,
} from "./project-data.js";
import { sanitizeExportBaseName } from "./editor-data.js";
import { assertProjectFilesUnchanged, fingerprintProjectFile, foldProjectPath, isSafeProjectPath } from "./project-folder-files.js";

const json = (data) => strToU8(`${JSON.stringify(data, null, 2)}\n`);
const withoutTimestamp = ({ savedAt, ...data }) => data;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export async function saveProjectFolderSnapshot({
  project, baseline, storage, stepSignature, generateStep, generateThreeMf, generateKeyboard, encodePreview, signal,
}) {
  const expected = new Map(baseline.fingerprints);
  const previousEntries = new Map(baseline.project.keycaps.map((entry) => [entry.id, entry]));
  const assigned = (snapshot) => ({
    placements: snapshot.placements,
    keyboard: snapshot.placements.length ? snapshot.keyboard : null,
    params: snapshot.placements.map(({ keycapId }) =>
      snapshot.keycaps.find(({ id }) => id === keycapId)?.params),
  });
  const used = new Set([...expected].filter(([, hash]) => hash !== null).map(([path]) => foldProjectPath(path)));
  const reserved = new Set([...baseline.filesByKeycap.values()]
    .flatMap(({ jsonPath, previewPath, threeMfPath, stepPath }) => [jsonPath, previewPath, threeMfPath, stepPath])
    .filter(Boolean).map(foldProjectPath));
  const assetDirectories = new Set();
  const changes = new Map();
  const stepUpdates = [];
  const pathChanges = [];
  const reserveNewPath = async (preferred, fallback) => {
    let path = preferred;
    let index = 1;
    while (!isSafeProjectPath(path) || used.has(foldProjectPath(path)) || reserved.has(foldProjectPath(path))
      || await storage.occupied(path)) {
      if (index > 1000) throw new Error(`Could not reserve a project file path: ${preferred}`);
      path = fallback(++index);
    }
    used.add(foldProjectPath(path));
    expected.set(path, null);
    return path;
  };

  await assertProjectFilesUnchanged(storage, expected);
  const entries = [];
  for (const entry of project.keycaps) {
    signal?.throwIfAborted();
    const before = previousEntries.get(entry.id);
    const paths = baseline.filesByKeycap.get(entry.id) ?? {};
    let name = sanitizeExportBaseName(entry.name).replace(/^\.+|[ .]+$/g, "") || "keycap";
    if (!isSafeProjectPath(name)) name = `keycap-${name.replace(/[<>|?*":]/g, "-")}`;
    const baseDirectory = `keycaps/${name}`;
    let directory = baseDirectory;
    if (!before) {
      let index = 1;
      while (assetDirectories.has(foldProjectPath(directory)) || await storage.occupied(directory)) {
        if (index > 1000) throw new Error(`Could not reserve a project directory: ${baseDirectory}`);
        directory = `${baseDirectory}-${++index}`;
      }
      assetDirectories.add(foldProjectPath(directory));
    }
    const allocate = (extension, preferred = `${directory}/${name}.${extension}`) => reserveNewPath(preferred,
      (index) => `${directory}-${index}/${name}.${extension}`);
    const paramsChanged = !same(before?.params, entry.params);
    const previewImageDataUrl = before && paramsChanged && before.previewImageDataUrl === entry.previewImageDataUrl
      ? createProjectPreviewPlaceholderDataUrl(entry.params) : entry.previewImageDataUrl;
    const extension = getProjectPreviewImageExtension(previewImageDataUrl);
    const stepPath = paths.stepPath || await allocate("step",
      paths.jsonPath?.replace(/\.json$/i, ".step") ?? `${directory}/${name}.step`);
    const next = {
      ...entry,
      previewImageDataUrl,
      jsonPath: paths.jsonPath || await allocate("json"),
      previewPath: (paths.previewPath?.toLowerCase().endsWith(`.${extension}`) || extension === "jpg" && /\.jpeg$/i.test(paths.previewPath ?? ""))
        ? paths.previewPath : await allocate(extension, paths.previewPath?.replace(/\.[^.]+$/, `.${extension}`)),
      threeMfPath: paths.threeMfPath || await allocate("3mf"),
      stepPath,
    };
    for (const field of ["jsonPath", "previewPath", "threeMfPath", "stepPath"]) {
      if (paths[field] && paths[field] !== next[field]) {
        pathChanges.push({ keycapId: entry.id, oldPath: paths[field], newPath: next[field], oldFileRetained: true });
      }
    }
    if (!before?.editorDataPayload || !same(withoutTimestamp(before.editorDataPayload), withoutTimestamp(entry.editorDataPayload))) {
      changes.set(next.jsonPath, json(entry.editorDataPayload));
    }
    if (!expected.get(next.previewPath) || before?.previewImageDataUrl !== previewImageDataUrl) {
      changes.set(next.previewPath, await encodePreview(next));
    }
    if (!expected.get(next.threeMfPath) || paramsChanged) {
      changes.set(next.threeMfPath, await generateThreeMf(entry, { signal }));
    }
    if (!expected.get(stepPath) || !before?.params || stepSignature(before.params) !== stepSignature(entry.params)) {
      changes.set(stepPath, await generateStep(entry, { signal }));
      stepUpdates.push(stepPath);
    }
    entries.push(next);
  }
  for (const [id, before] of previousEntries) {
    if (entries.some(({ id: entryId }) => entryId === id) || !before.stepPath || !expected.get(before.stepPath)) continue;
    pathChanges.push({ keycapId: id, oldPath: before.stepPath, newPath: null, oldFileRetained: true });
  }
  const previousKeyboardPath = baseline.project.keyboardThreeMfPath;
  let keyboardThreeMfPath = "";
  if (project.placements.length) {
    keyboardThreeMfPath = previousKeyboardPath || await reserveNewPath(PROJECT_KEYBOARD_THREE_MF_PATH,
      (index) => `common/keyboard-${index}.3mf`);
    if (!expected.get(keyboardThreeMfPath) || !same(assigned(baseline.project), assigned(project))) {
      changes.set(keyboardThreeMfPath, await generateKeyboard(project, { signal }));
    }
  } else if (previousKeyboardPath && expected.get(previousKeyboardPath)) {
    changes.set(previousKeyboardPath, null);
  }
  const snapshot = { ...project, keycaps: entries, keyboardThreeMfPath };
  const manifest = createProjectManifest(snapshot);
  const manifestUnchanged = baseline.manifestPayload && same(withoutTimestamp(baseline.manifestPayload), withoutTimestamp(manifest));
  if (changes.size || !manifestUnchanged) changes.set(PROJECT_MANIFEST_FILENAME, json(manifest));
  signal?.throwIfAborted();
  const updatedPaths = await storage.commit(expected, changes, { signal });
  const managedPaths = new Set([PROJECT_MANIFEST_FILENAME, keyboardThreeMfPath, ...entries.flatMap(
    ({ jsonPath, previewPath, threeMfPath, stepPath }) => [jsonPath, previewPath, threeMfPath, stepPath],
  )].filter(Boolean));
  const newFingerprints = new Map([...expected].filter(([path]) => managedPaths.has(path)));
  for (const path of updatedPaths) {
    if (managedPaths.has(path)) newFingerprints.set(path, await fingerprintProjectFile(changes.get(path)));
  }
  return {
    baseline: {
      project: snapshot, manifestPayload: changes.has(PROJECT_MANIFEST_FILENAME) ? manifest : baseline.manifestPayload,
      fingerprints: newFingerprints, filesByKeycap: new Map(entries.map((entry) => [entry.id, entry])),
    },
    updatedPaths,
    stepPaths: stepUpdates.filter((path) => updatedPaths.includes(path)),
    pathChanges,
  };
}
