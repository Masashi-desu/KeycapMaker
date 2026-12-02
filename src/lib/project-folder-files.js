export const PROJECT_SAVE_JOURNAL = ".keycapmaker-save";
export const PROJECT_JOURNAL_OWNER_PATH = `${PROJECT_SAVE_JOURNAL}/owner`;
export const PROJECT_JOURNAL_OWNER = "keycapmaker/project-save-v1";
export const LOCAL_PROJECT_ENDPOINT = "/__keycapmaker_project";

export class ProjectFolderError extends Error {
  constructor(code, message, paths = []) {
    super(message);
    this.code = code;
    this.paths = paths;
  }
}

export function isSafeProjectPath(path) {
  return typeof path === "string" && path.length <= 2048 && path.split("/").every((part) =>
    part && !part.startsWith(".") && !/[\\:\x00-\x1f<>|?*"]/.test(part) && !/[ .]$/.test(part) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}

export const foldProjectPath = (path) => path.normalize("NFC").toLowerCase();

export async function fingerprintProjectFile(bytes) {
  if (bytes === null) return null;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function assertProjectFilesUnchanged(storage, expected) {
  const conflicts = [];
  for (const [path, fingerprint] of expected) {
    let actual;
    try {
      actual = await fingerprintProjectFile(await storage.read(path));
    } catch (error) {
      if (error.name !== "TypeMismatchError" && error.code !== "path_conflict") throw error;
      conflicts.push(path);
      continue;
    }
    if (actual !== fingerprint) conflicts.push(path);
  }
  if (conflicts.length) {
    throw new ProjectFolderError("project_conflict", `Files changed after opening: ${conflicts.join(", ")}`, conflicts);
  }
}
