import { strToU8, zipSync } from "fflate";
import {
  LOCAL_PROJECT_ENDPOINT, PROJECT_SAVE_JOURNAL, PROJECT_JOURNAL_OWNER_PATH, PROJECT_JOURNAL_OWNER, ProjectFolderError, foldProjectPath,
} from "./project-folder-files.js";
import { commitProjectFolder, recoverProjectFolder } from "./project-folder-transaction.js";

async function getDirectory(root, parts, options) {
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, options);
  return dir;
}

async function getParent(root, path, options) {
  const parts = path.split("/");
  const name = parts.pop();
  return [await getDirectory(root, parts, options), name];
}

export function createBrowserProjectStorage(handle) {
  const storage = {
    name: handle.name,
    async read(path) {
      try {
        const [dir, name] = await getParent(handle, path);
        const file = await (await dir.getFileHandle(name)).getFile();
        return new Uint8Array(await file.arrayBuffer());
      } catch (error) {
        if (error.name !== "NotFoundError") throw error;
        return null;
      }
    },
    async write(path, bytes) {
      const [dir, name] = await getParent(handle, path, { create: true });
      const file = await dir.getFileHandle(name, { create: true });
      const stream = await file.createWritable({ mode: "exclusive" });
      try {
        await stream.write(bytes);
        await stream.close();
      } catch (error) {
        await stream.abort().catch(() => {});
        throw error;
      }
    },
    async remove(path) {
      const [dir, name] = await getParent(handle, path);
      await dir.removeEntry(name);
    },
    async list(directory = "") {
      try {
        const dir = await getDirectory(handle, directory ? directory.split("/") : []);
        if (!dir.entries) return null;
        const names = [];
        for await (const [name] of dir.entries()) names.push(name);
        return names;
      } catch (error) {
        if (error.name !== "NotFoundError") throw error;
        return [];
      }
    },
    async createJournal() {
      await handle.getDirectoryHandle(PROJECT_SAVE_JOURNAL, { create: true });
      await storage.write(PROJECT_JOURNAL_OWNER_PATH, new TextEncoder().encode(PROJECT_JOURNAL_OWNER));
    },
    removeJournal: () => handle.removeEntry(PROJECT_SAVE_JOURNAL, { recursive: true }),
    async hasJournal() {
      try {
        await handle.getDirectoryHandle(PROJECT_SAVE_JOURNAL);
        return true;
      } catch (error) {
        if (error.name !== "NotFoundError") throw error;
        return false;
      }
    },
  };
  storage.occupied = (path) => projectPathOccupied(storage, path);
  storage.commit = (expected, changes, options) => withProjectFolderLock(() => commitProjectFolder(storage, expected, changes, options));
  storage.recover = () => withProjectFolderLock(() => recoverProjectFolder(storage));
  return storage;
}

function withProjectFolderLock(operation) {
  // One lock for this origin also covers different handles to the same folder.
  return navigator.locks ? navigator.locks.request("keycapmaker-project-folder", operation) : operation();
}

export async function projectPathOccupied(storage, path) {
  try {
    if (await storage.read(path) !== null) return true;
    const index = path.lastIndexOf("/");
    const directory = index < 0 ? "" : path.slice(0, index);
    const name = foldProjectPath(path.slice(index + 1));
    return Boolean((await storage.list(directory))?.some((entry) => foldProjectPath(entry) === name));
  } catch (error) {
    if (error.name === "TypeMismatchError" || error.code === "path_conflict") return true;
    throw error;
  }
}

export function getLocalProjectConnection() {
  if (!["127.0.0.1", "localhost"].includes(window.location.hostname)) return null;
  const key = "keycapmaker-local-project";
  const token = new URLSearchParams(window.location.hash.slice(1)).get(key);
  if (token && /^[a-f0-9]{48}$/.test(token)) {
    sessionStorage.setItem(key, token);
    history.replaceState(history.state, "", window.location.pathname + window.location.search);
  }
  const credential = sessionStorage.getItem(key);
  if (!credential) return null;
  const request = async (action, query, options = {}) => {
    const params = new URLSearchParams({ action, ...query });
    const response = await fetch(`${LOCAL_PROJECT_ENDPOINT}?${params}`, {
      ...options, headers: { Authorization: `Bearer ${credential}`, ...options.headers }, cache: "no-store",
    });
    if (response.ok || response.status === 404 && action === "read") return response;
    const error = await response.json().catch(() => ({}));
    throw new ProjectFolderError(error.code ?? "local_project_unavailable", error.message ?? "The local project session is unavailable.", error.paths);
  };
  return {
    async open() {
      const info = await (await request("info")).json();
      const storage = {
        ...info,
        async read(path) {
          const response = await request("read", { path });
          return response.status === 404 ? null : new Uint8Array(await response.arrayBuffer());
        },
        async list(path = "") {
          return (await request("list", { path })).json();
        },
        async commit(expected, changes, { signal } = {}) {
          signal?.throwIfAborted();
          const files = Object.create(null);
          files["plan.json"] = strToU8(JSON.stringify({
            expected: [...expected], changes: Array.from(changes, ([path, bytes]) => [path, bytes === null]),
          }));
          let index = 0;
          for (const bytes of changes.values()) {
            if (bytes !== null) files[String(index)] = bytes;
            index++;
          }
          // The server owns the transaction once submitted. Keep waiting for its
          // result so the browser can advance its file baseline after commit.
          const response = await request("commit", {}, { method: "POST", body: zipSync(files, { level: 0 }),
            headers: { "Content-Type": "application/zip" } });
          return (await response.json()).updatedPaths;
        },
      };
      storage.occupied = (path) => projectPathOccupied(storage, path);
      return storage;
    },
  };
}
