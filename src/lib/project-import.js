import editorProfiles, { EDITOR_SELECTOR_KEYS } from "../data/keycap-shape-registry.js";
import {
  EDITOR_DATA_KIND, EDITOR_DATA_SCHEMA_VERSION, EDITOR_DATA_COMPAT_KIND,
  EDITOR_DATA_COMPAT_SCHEMA_VERSION, LEGACY_EDITOR_DATA_KINDS, listEditableParamKeys, parseEditorDataPayloadWithReport,
} from "./editor-data.js";
import { KEYBOARD_LAYOUT_KIND, normalizeKeyboardLayout, normalizeKeyboardPlacements } from "./keyboard-layout.js";
import {
  PROJECT_DATA_SCHEMA_VERSION, PROJECT_DATA_KIND, PROJECT_MANIFEST_FILENAME,
  PROJECT_KEYBOARD_THREE_MF_PATH, createProjectKeycapEntry, createProjectVariantEntry, normalizeProjectAssetPath, parseProjectManifest,
} from "./project-data.js";
import { fingerprintProjectFile, foldProjectPath, isSafeProjectPath } from "./project-folder-files.js";

const manifestPath = PROJECT_MANIFEST_FILENAME;
const keycapPathFields = { jsonPath: /\.json$/i, previewPath: /\.(png|svg|webp|jpe?g)$/i, threeMfPath: /\.3mf$/i, stepPath: /\.st(e)?p$/i };
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const pointer = (parent, key) => `${parent}/${String(key).replaceAll("~", "~0").replaceAll("/", "~1")}`;
// Normalizers for the keyboard layout report paths with fixed field names and indices.
const valueAt = (object, itemPath) => itemPath
  ? itemPath.slice(1).split("/").reduce((value, key) => value?.[key], object) : object;
const defined = (value, property) => value === undefined ? {} : { [property]: value };

export function createProjectImportReport(diagnostics, status) {
  return { status, blocksOverwrite: status === "failed" || diagnostics.some(({ severity }) => severity === "error"), diagnostics };
}

function legacyStepPaths(entry) {
  return [...new Set([entry.jsonPath, entry.threeMfPath].filter(Boolean)
    .flatMap((path) => [path.replace(/\.[^.\/]+$/, ".step"), path.replace(/\.[^.\/]+$/, ".stp")]))];
}

export async function readProjectImport(source) {
  const diagnostics = [];
  const fingerprints = new Map();
  const filesByKeycap = new Map();
  const claimed = new Map([[foldProjectPath(manifestPath), "/"]]);
  let failed = false;
  const add = (filePath, itemPath, code, reason, {
    severity = "error", disposition = "not_adopted", original, adopted, ...details
  } = {}) => diagnostics.push({
    filePath, itemPath, code, severity, reason, disposition,
    ...defined(original, "originalValue"), ...defined(adopted, "adoptedValue"), ...details,
  });
  const fatal = (...args) => { failed = true; add(...args); };
  const unsupportedSchema = (filePath, itemPath, detected, supported) => fatal(filePath, itemPath,
    "unsupported_schema_version", "This schema version cannot be interpreted.", {
      original: detected, detectedVersion: detected ?? null, supportedVersions: [supported],
    });
  const unknown = (raw, names, filePath, itemPath, preserve = false) => {
    if (!plain(raw)) return;
    for (const [name, original] of Object.entries(raw)) {
      if (!names.includes(name)) add(filePath, pointer(itemPath, name), "unsupported_field",
        "This field is not supported by the editor.", { original, disposition: preserve ? "preserved" : "not_adopted" });
    }
  };
  const compare = (raw, normalized, filePath, itemPath) => {
    if (raw === normalized) return;
    if ((plain(raw) && plain(normalized)) || (Array.isArray(raw) && Array.isArray(normalized))) {
      for (const key of new Set([...Object.keys(raw), ...Object.keys(normalized)])) {
        compare(Object.hasOwn(raw, key) ? raw[key] : undefined,
          Object.hasOwn(normalized, key) ? normalized[key] : undefined, filePath, pointer(itemPath, key));
      }
      return;
    }
    if (normalized === undefined) {
      add(filePath, itemPath, "value_discarded", "The value could not be adopted.", { original: raw });
    } else if (raw === undefined) {
      add(filePath, itemPath, "value_defaulted", "A default value was supplied.", { severity: "info", disposition: "defaulted", adopted: normalized });
    } else {
      const lossless = (typeof normalized === "number" && typeof raw === "string" && raw.trim() && Number(raw) === normalized)
        || (typeof normalized === "string" && typeof raw === "string" && (raw.trim() === normalized || raw.toLowerCase() === normalized.toLowerCase()))
        || raw === null;
      add(filePath, itemPath, "value_normalized", "The editor adopted a normalized value.", {
        severity: lossless ? "warning" : "error", disposition: "normalized", original: raw, adopted: normalized,
      });
    }
  };
  const read = async (path, referencingPath, { required = false, probe = false } = {}) => {
    try {
      const bytes = await source.read(path);
      if (!fingerprints.has(path)) fingerprints.set(path, await fingerprintProjectFile(bytes));
      if (bytes) return bytes;
      if (!probe) (required ? fatal : add)(path, "", "missing_file", "The referenced file was not found.", {
        severity: required ? "error" : "warning", referencingFilePath: manifestPath, referencingItemPath: referencingPath,
      });
    } catch (error) {
      if (!probe) (required ? fatal : add)(path, "", "file_unreadable", String(error.message ?? error), {
        referencingFilePath: manifestPath, referencingItemPath: referencingPath,
      });
      else if (error.name !== "TypeMismatchError" && error.code !== "path_conflict") throw error;
    }
    return null;
  };
  const parse = (bytes, path) => {
    try {
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch (error) {
      fatal(path, "", "invalid_json", String(error.message ?? error));
      return undefined;
    }
  };
  const finish = (project = null, manifestPayload = null) => ({
    project: failed ? null : project, manifestPayload, fingerprints, filesByKeycap,
    report: createProjectImportReport(diagnostics, failed ? "failed" : "loaded"),
  });
  const claimPath = (raw, itemPath, extension, required = false) => {
    if (!required && (raw === undefined || raw === "")) return "";
    const path = typeof raw === "string" ? normalizeProjectAssetPath(raw) : "";
    if (!isSafeProjectPath(path) || !extension.test(path) || /^[\\/]|^[A-Za-z]:/.test(raw)) {
      (required ? fatal : add)(manifestPath, itemPath, "invalid_reference", "The reference is not a valid project-relative file path.", { original: raw });
      return "";
    }
    if (path !== raw) add(manifestPath, itemPath, "value_normalized", "The relative path spelling was normalized.", {
      severity: "warning", disposition: "normalized", original: raw, adopted: path,
    });
    const folded = foldProjectPath(path);
    if (claimed.has(folded)) {
      (required ? fatal : add)(manifestPath, itemPath, "duplicate_reference", "Another entry already uses this file path.", {
        original: raw, referencingItemPath: claimed.get(folded),
      });
      return "";
    }
    claimed.set(folded, itemPath);
    return path;
  };

  const manifestBytes = await read(manifestPath, "", { required: true });
  if (!manifestBytes) return finish();
  const raw = parse(manifestBytes, manifestPath);
  if (raw === undefined) return finish();
  if (!plain(raw) || raw.kind !== PROJECT_DATA_KIND) {
    fatal(manifestPath, "/kind", "invalid_project", "This JSON does not identify a KeycapMaker project.", { original: raw?.kind });
    return finish();
  }
  if (raw.schemaVersion !== PROJECT_DATA_SCHEMA_VERSION) {
    unsupportedSchema(manifestPath, "/schemaVersion", raw.schemaVersion, PROJECT_DATA_SCHEMA_VERSION);
    return finish();
  }
  unknown(raw, ["kind", "schemaVersion", "name", "editorUrl", "editInstructions", "savedAt",
    "activeKeycapId", "keycaps", "keyboard", "placements", "keyboardThreeMfPath"], manifestPath, "");
  const manifestInput = { ...raw, keyboard: null, placements: [] };
  const keycaps = Array.isArray(raw.keycaps) ? raw.keycaps : [];
  if (!Array.isArray(raw.keycaps) && raw.keycaps !== undefined) {
    fatal(manifestPath, "/keycaps", "invalid_project", "The keycap list must be an array.", { original: raw.keycaps });
  }
  const sourceEntries = new Map();
  manifestInput.keycaps = keycaps.flatMap((entry, index) => {
    const itemPath = `/keycaps/${index}`;
    if (!plain(entry)) {
      fatal(manifestPath, itemPath, "invalid_project", "A keycap entry must be an object.", { original: entry });
      return [];
    }
    unknown(entry, ["id", "name", "displayOrder", "previewViewState", "parentKeycapId", "parameterOverrides",
      ...Object.keys(keycapPathFields)], manifestPath, itemPath);
    const paths = Object.fromEntries(Object.entries(keycapPathFields).map(([key, extension]) =>
      [key, claimPath(entry[key], pointer(itemPath, key), extension, key === "jsonPath")]));
    if (!paths.jsonPath) return [];
    sourceEntries.set(paths.jsonPath, { entry, itemPath });
    return [{ ...entry, ...paths }];
  });
  let manifest;
  try {
    manifest = parseProjectManifest(manifestInput, source.name);
  } catch (error) {
    const match = /^\/keycaps\/(\d+)(\/.*)$/.exec(error.itemPath ?? "");
    if (!match) throw error;
    const { itemPath } = sourceEntries.get(manifestInput.keycaps[Number(match[1])].jsonPath);
    fatal(manifestPath, itemPath + match[2], "invalid_keycap_inheritance", error.message);
    return finish();
  }
  const seenIds = new Set();
  for (const entry of manifest.keycaps) {
    const original = sourceEntries.get(entry.jsonPath);
    if (seenIds.has(entry.id)) fatal(manifestPath, `${original.itemPath}/id`, "duplicate_id", "Keycap IDs must be unique.", { original: original.entry.id });
    seenIds.add(entry.id);
    for (const key of ["id", "name", "displayOrder", "previewViewState"]) {
      if (key === "previewViewState" && original.entry[key] == null) continue;
      if (key === "displayOrder") {
        if (original.entry[key] !== entry[key]) add(manifestPath, pointer(original.itemPath, key),
          original.entry[key] === undefined ? "value_defaulted" : "value_normalized", "The display order was assigned from the sorted list.", {
            severity: "info", disposition: original.entry[key] === undefined ? "defaulted" : "normalized",
            original: original.entry[key], adopted: entry[key],
          });
        continue;
      }
      compare(original.entry[key], entry[key], manifestPath, pointer(original.itemPath, key));
    }
  }
  compare(raw.name, manifest.name, manifestPath, "/name");
  const activeKeycapId = manifest.activeKeycapId || manifest.keycaps[0]?.id || "";
  if (raw.activeKeycapId !== activeKeycapId) {
    add(manifestPath, "/activeKeycapId", raw.activeKeycapId ? "invalid_reference" : "value_defaulted",
      "The first keycap is selected when the active keycap reference is unavailable.", {
        severity: raw.activeKeycapId ? "warning" : "info", disposition: "defaulted", original: raw.activeKeycapId, adopted: activeKeycapId,
      });
  }
  if (!keycaps.length && (raw.keycaps === undefined || Array.isArray(raw.keycaps))) add(manifestPath, "/keycaps", "value_defaulted", "The editor supplies an initial keycap.", {
    severity: "info", disposition: "defaulted", original: raw.keycaps,
  });

  let keyboard = null;
  const placements = [];
  if (raw.keyboard != null) {
    if (raw.keyboard.kind === KEYBOARD_LAYOUT_KIND && raw.keyboard.schemaVersion !== 1) {
      unsupportedSchema(manifestPath, "/keyboard/schemaVersion", raw.keyboard.schemaVersion, 1);
    } else {
      try {
        keyboard = normalizeKeyboardLayout(raw.keyboard);
        compare(raw.keyboard, keyboard, manifestPath, "/keyboard");
      } catch (error) {
        const path = error.itemPath ?? "";
        fatal(manifestPath, `/keyboard${path}`, "invalid_keyboard", String(error.message ?? error), { original: valueAt(raw.keyboard, path) });
      }
    }
  }
  if (raw.placements != null && !Array.isArray(raw.placements)) {
    add(manifestPath, "/placements", "invalid_placement", "Placements must be an array.", { original: raw.placements });
  }
  const occupiedSlots = new Set();
  const slots = new Set(keyboard?.keys.map(({ id }) => id));
  (Array.isArray(raw.placements) ? raw.placements : []).forEach((placement, index) => {
    const itemPath = `/placements/${index}`;
    const invalid = !plain(placement) ? itemPath
      : !slots.has(placement.slotId) || occupiedSlots.has(placement.slotId) ? `${itemPath}/slotId`
      : !seenIds.has(placement.keycapId) ? `${itemPath}/keycapId` : null;
    if (invalid) {
      add(manifestPath, invalid, "invalid_placement", "The placement refers to a missing keycap or slot, or repeats a slot.", {
        original: invalid === itemPath ? placement : placement[invalid.split("/").at(-1)],
      });
      return;
    }
    try {
      const [normalized] = normalizeKeyboardPlacements([placement], keyboard, manifest.keycaps);
      compare(placement, normalized, manifestPath, itemPath);
      placements.push(normalized);
      occupiedSlots.add(placement.slotId);
    } catch (error) {
      const path = error.itemPath ?? "";
      add(manifestPath, `${itemPath}${path}`, "invalid_placement", String(error.message ?? error), { original: valueAt(placement, path) });
    }
  });
  const keyboardThreeMfPath = claimPath(raw.keyboardThreeMfPath, "/keyboardThreeMfPath", /\.3mf$/i)
    || (placements.length && !claimed.has(foldProjectPath(PROJECT_KEYBOARD_THREE_MF_PATH)) ? PROJECT_KEYBOARD_THREE_MF_PATH : "");
  if (keyboardThreeMfPath) await read(keyboardThreeMfPath, "/keyboardThreeMfPath", { probe: !raw.keyboardThreeMfPath });

  // Evaluate legacy matches across the whole manifest so an implicit STEP
  // reference cannot depend on the order in which keycaps are displayed.
  const candidatesByKeycap = new Map();
  const stepOwners = new Map();
  for (const entry of manifest.keycaps) {
    if (entry.stepPath) continue;
    const { itemPath } = sourceEntries.get(entry.jsonPath);
    const candidates = [];
    const defaultPaths = legacyStepPaths(entry);
    const directories = [...new Set(defaultPaths.map((path) => path.slice(0, Math.max(0, path.lastIndexOf("/")))))];
    const possible = new Set();
    for (const directory of directories) {
      const prefix = directory ? `${directory}/` : "";
      let names;
      try {
        names = await source.list?.(directory);
      } catch (error) {
        if (error.name !== "TypeMismatchError" && error.code !== "path_conflict") throw error;
      }
      const fallback = defaultPaths.filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes("/"));
      const folded = new Set(fallback.map(foldProjectPath));
      const matching = (names ?? []).map((name) => prefix + name).filter((path) => folded.has(foldProjectPath(path)));
      for (const path of matching.length ? matching : fallback) possible.add(path);
    }
    for (const path of possible) {
      if (claimed.has(foldProjectPath(path)) || !await read(path, `${itemPath}/stepPath`, { probe: true })) continue;
      candidates.push(path);
      const owners = stepOwners.get(foldProjectPath(path)) ?? new Set();
      owners.add(entry.jsonPath);
      stepOwners.set(foldProjectPath(path), owners);
    }

    candidatesByKeycap.set(entry.jsonPath, candidates);
  }

  const resultEntries = [];
  for (const entry of manifest.keycaps) {
    const { itemPath } = sourceEntries.get(entry.jsonPath);
    const editorBytes = await read(entry.jsonPath, `${itemPath}/jsonPath`, { required: !entry.parentKeycapId });
    const previewBytes = entry.previewPath ? await read(entry.previewPath, `${itemPath}/previewPath`) : null;
    if (entry.threeMfPath) await read(entry.threeMfPath, `${itemPath}/threeMfPath`);
    let stepPath = entry.stepPath;
    if (stepPath) await read(stepPath, `${itemPath}/stepPath`);
    else {
      const candidates = candidatesByKeycap.get(entry.jsonPath);
      if (candidates.length > 1 || candidates.length === 1 && stepOwners.get(foldProjectPath(candidates[0])).size > 1) {
        add(manifestPath, `${itemPath}/stepPath`, "ambiguous_step", "The existing STEP file cannot be uniquely matched to this keycap.", {
          original: candidates,
        });
      } else if (candidates.length === 1) {
        [stepPath] = candidates;
        add(manifestPath, `${itemPath}/stepPath`, "step_path_inferred", "An existing STEP file was matched by basename.", {
          severity: "info", disposition: "adopted", adopted: stepPath,
        });
      }
    }
    filesByKeycap.set(entry.id, { ...entry, stepPath });
    const entryOptions = {
      manifestEntry: { ...entry, stepPath },
      previewImageDataUrl: previewBytes ? await source.preview(previewBytes, entry.previewPath) : undefined,
    };
    if (!editorBytes) {
      if (entry.parentKeycapId) resultEntries.push(createProjectVariantEntry({}, entryOptions));
      continue;
    }
    const editorDataPayload = parse(editorBytes, entry.jsonPath);
    if (editorDataPayload === undefined) continue;
    const full = [EDITOR_DATA_KIND, ...LEGACY_EDITOR_DATA_KINDS].includes(editorDataPayload?.kind);
    const version = full ? EDITOR_DATA_SCHEMA_VERSION : EDITOR_DATA_COMPAT_SCHEMA_VERSION;
    if ((full || editorDataPayload?.kind === EDITOR_DATA_COMPAT_KIND || editorDataPayload?.kind == null)
      && (full || editorDataPayload?.schemaVersion != null) && editorDataPayload?.schemaVersion !== version) {
      unsupportedSchema(entry.jsonPath, "/schemaVersion", editorDataPayload?.schemaVersion, version);
      continue;
    }
    const profileVersion = editorProfiles.schemaVersion ?? 1;
    if (editorDataPayload?.profileSchemaVersion !== undefined && editorDataPayload.profileSchemaVersion !== profileVersion) {
      const detected = editorDataPayload.profileSchemaVersion;
      if (!Number.isInteger(detected) || detected < 1 || detected > profileVersion) {
        unsupportedSchema(entry.jsonPath, "/profileSchemaVersion", detected, profileVersion);
        continue;
      }
      add(entry.jsonPath, "/profileSchemaVersion", "legacy_profile_schema", "The editor accepts this earlier profile schema.", {
        severity: "info", disposition: "adopted", original: detected, adopted: detected,
      });
    }
    let parsed;
    try {
      parsed = parseEditorDataPayloadWithReport(editorDataPayload);
    } catch (error) {
      const shapeFromSelector = editorDataPayload?.selectors?.shapeProfile != null;
      const shape = editorDataPayload?.selectors?.shapeProfile ?? editorDataPayload?.params?.shapeProfile ?? editorDataPayload?.shapeProfile;
      const shapePath = shapeFromSelector ? "/selectors/shapeProfile"
        : editorDataPayload?.params?.shapeProfile != null ? "/params/shapeProfile" : "/shapeProfile";
      fatal(entry.jsonPath, String(error.message).includes("形のベース") ? shapePath : "", "invalid_editor_data", String(error.message ?? error),
        { original: String(error.message).includes("形のベース") ? shape : undefined });
      continue;
    }
    const { params, bindingReport } = parsed;
    const reservedKeys = ["kind", "schemaVersion", "profileSchemaVersion", "savedAt", "selectors", "params"];
    if (full) unknown(editorDataPayload, reservedKeys, entry.jsonPath, "", true);
    unknown(editorDataPayload.selectors, EDITOR_SELECTOR_KEYS, entry.jsonPath, "/selectors", true);
    for (const field of ["params", "selectors"]) {
      if (editorDataPayload[field] !== undefined && !plain(editorDataPayload[field])) {
        add(entry.jsonPath, `/${field}`, "invalid_editor_data", "This field must be an object.", { original: editorDataPayload[field] });
      }
    }
    for (const { key, value, source: origin } of bindingReport.unboundParams) {
      if (full && origin === "top-level") continue;
      add(entry.jsonPath, pointer(origin === "params" ? "/params" : "", key), "unsupported_field",
        "The editor keeps this field in the original JSON.", { original: value, disposition: "preserved" });
    }
    for (const key of listEditableParamKeys(params.shapeProfile)) {
      const value = params[key];
      if (plain(editorDataPayload.params) && Object.hasOwn(editorDataPayload.params, key)) {
        compare(editorDataPayload.params[key], value, entry.jsonPath, pointer("/params", key));
      }
      if (plain(editorDataPayload.selectors) && Object.hasOwn(editorDataPayload.selectors, key)) {
        compare(editorDataPayload.selectors[key], value, entry.jsonPath, pointer("/selectors", key));
      }
      if (!full && Object.hasOwn(editorDataPayload, key)) compare(editorDataPayload[key], value, entry.jsonPath, pointer("", key));
      if (Object.hasOwn(editorDataPayload.params ?? {}, key) || Object.hasOwn(editorDataPayload.selectors ?? {}, key) || !full && Object.hasOwn(editorDataPayload, key)) continue;
      compare(undefined, value, entry.jsonPath, pointer("/params", key));
    }
    resultEntries.push(createProjectKeycapEntry(params, { ...entryOptions, editorDataPayload }));
  }
  return finish({ ...manifest, activeKeycapId, keyboard, placements, keyboardThreeMfPath, keycaps: resultEntries }, raw);
}
