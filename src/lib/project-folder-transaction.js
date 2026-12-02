import {
  PROJECT_SAVE_JOURNAL, PROJECT_JOURNAL_OWNER_PATH, PROJECT_JOURNAL_OWNER,
  ProjectFolderError, assertProjectFilesUnchanged,
  fingerprintProjectFile, foldProjectPath, isSafeProjectPath,
} from "./project-folder-files.js";

const journalPlan = `${PROJECT_SAVE_JOURNAL}/plan.json`;
const journalReady = `${PROJECT_SAVE_JOURNAL}/ready`;
const journalCommitted = `${PROJECT_SAVE_JOURNAL}/committed`;
const backupPath = (index) => `${PROJECT_SAVE_JOURNAL}/${index}.old`;
const marker = new Uint8Array([1]);
const marked = (bytes) => bytes?.length === 1 && bytes[0] === marker[0];
const encode = (value) => new TextEncoder().encode(JSON.stringify(value));
const decode = (bytes) => JSON.parse(new TextDecoder().decode(bytes));
const isFingerprint = (value) => value === null || (typeof value === "string" && /^[a-f0-9]{64}$/.test(value));

function validatePlan(plan) {
  const paths = new Set();
  if (!Array.isArray(plan)) throw new Error("Invalid project save journal.");
  for (const { path, before, after } of plan) {
    if (!isSafeProjectPath(path) || !isFingerprint(before) || !isFingerprint(after) || paths.has(foldProjectPath(path))) {
      throw new Error("Invalid project save journal.");
    }
    paths.add(foldProjectPath(path));
  }
}

async function restoreProjectFiles(storage, indexedPlan) {
  const unresolved = [];
  for (const [index, { path, before, after }] of [...indexedPlan].reverse()) {
    try {
      const actual = await fingerprintProjectFile(await storage.read(path));
      if (actual === before) continue;
      // A browser may create the directory entry before its first stream closes.
      const emptyNewFile = before === null && actual === await fingerprintProjectFile(new Uint8Array());
      if (actual !== after && !emptyNewFile) throw new Error("File changed during recovery.");
      if (before === null) await storage.remove(path);
      else {
        const backup = await storage.read(backupPath(index));
        if (await fingerprintProjectFile(backup) !== before) throw new Error("Backup is unavailable.");
        await storage.write(path, backup);
      }
    } catch {
      unresolved.push(path);
    }
  }
  if (unresolved.length) {
    throw new ProjectFolderError("project_recovery_required", `Recovery needs attention: ${unresolved.join(", ")}`, unresolved);
  }
}

export async function recoverProjectFolder(storage) {
  if (!await storage.hasJournal()) return false;
  const owner = await storage.read(PROJECT_JOURNAL_OWNER_PATH);
  const signature = owner?.length ? new TextDecoder().decode(owner) : "";
  if (!signature) {
    const names = await storage.list(PROJECT_SAVE_JOURNAL);
    if (!names?.every((name) => name === "owner")) {
      throw new ProjectFolderError("project_recovery_required", "The reserved save journal is not recognized.", [PROJECT_SAVE_JOURNAL]);
    }
  } else if (signature === PROJECT_JOURNAL_OWNER) {
    if (storage.isWriterActive) {
      throw new ProjectFolderError("project_recovery_required", "Reopen this folder through the browser to recover its browser save.", [PROJECT_SAVE_JOURNAL]);
    }
  } else {
    const [, pid] = /:node:(\d+)$/.exec(signature) ?? [];
    if (!pid || signature !== `${PROJECT_JOURNAL_OWNER}:node:${pid}`) {
      throw new ProjectFolderError("project_recovery_required", "The reserved save journal is not recognized.", [PROJECT_SAVE_JOURNAL]);
    }
    if (!storage.isWriterActive || storage.isWriterActive(Number(pid))) {
      throw new ProjectFolderError("project_recovery_required", "Restart the local project launcher after its current save has stopped.", [PROJECT_SAVE_JOURNAL]);
    }
  }
  if (marked(await storage.read(journalReady)) && !marked(await storage.read(journalCommitted))) {
    const entries = decode(await storage.read(journalPlan));
    validatePlan(entries);
    await restoreProjectFiles(storage, entries.entries());
  }
  await storage.removeJournal();
  return true;
}

export async function commitProjectFolder(storage, expected, changes, { signal } = {}) {
  if (await storage.hasJournal()) {
    throw new ProjectFolderError("project_recovery_required", "Reopen the folder to recover its previous save.");
  }
  await assertProjectFilesUnchanged(storage, expected);
  const plan = [];
  for (const [path, bytes] of changes) {
    if (!expected.has(path)) throw new Error(`Missing file baseline: ${path}`);
    const before = expected.get(path);
    const after = await fingerprintProjectFile(bytes);
    if (before !== after) plan.push({ path, before, after });
  }
  validatePlan(plan);
  signal?.throwIfAborted();
  if (!plan.length) return [];

  await storage.createJournal();
  const attempted = [];
  let committed = false;
  try {
    for (const [index, { path, before }] of plan.entries()) {
      const original = await storage.read(path);
      await assertProjectFilesUnchanged({ read: () => original }, [[path, before]]);
      if (original !== null) await storage.write(backupPath(index), original);
      signal?.throwIfAborted();
    }
    await storage.write(journalPlan, encode(plan));
    await assertProjectFilesUnchanged(storage, expected);
    await storage.write(journalReady, marker);
    for (const [index, entry] of plan.entries()) {
      signal?.throwIfAborted();
      await assertProjectFilesUnchanged(storage, [[entry.path, entry.before]]);
      attempted.push([index, entry]);
      const bytes = changes.get(entry.path);
      if (bytes === null) await storage.remove(entry.path);
      else await storage.write(entry.path, bytes);
    }
    const updated = new Map(expected);
    for (const { path, after } of plan) updated.set(path, after);
    await assertProjectFilesUnchanged(storage, updated);
    signal?.throwIfAborted();
    await storage.write(journalCommitted, marker);
    committed = true;
  } catch (error) {
    // Live rollback can ignore untouched paths, including an external edit
    // that caused the transaction to stop partway through.
    await restoreProjectFiles(storage, attempted);
    await storage.removeJournal();
    throw error;
  } finally {
    if (committed) {
      // A leftover committed journal is safe and can be cleaned on reopen.
      await storage.removeJournal().catch(() => {});
    }
  }
  return plan.map(({ path }) => path);
}
