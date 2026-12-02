import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createServer } from "vite";
import { strFromU8, unzipSync } from "fflate";
import {
  LOCAL_PROJECT_ENDPOINT, PROJECT_JOURNAL_OWNER, PROJECT_SAVE_JOURNAL, ProjectFolderError, isSafeProjectPath,
} from "../src/lib/project-folder-files.js";
import { commitProjectFolder, recoverProjectFolder } from "../src/lib/project-folder-transaction.js";

const host = "127.0.0.1";
const maxBytes = 256 * 1024 * 1024;
const missing = (error) => error.code === "ENOENT";
const ignored = (error) => { if (!missing(error)) throw error; return null; };

export async function createLocalProjectStorage(path) {
  const root = await realpath(path);
  const rootStat = await stat(root);
  if (!rootStat.isDirectory()) throw new Error("Select a project directory.");
  async function walk(relativePath, { directory = false, create = false } = {}) {
    const currentRoot = await lstat(root);
    if (currentRoot.dev !== rootStat.dev || currentRoot.ino !== rootStat.ino) throw new Error("The project directory changed.");
    const parts = relativePath ? relativePath.split("/") : [];
    let current = root;
    for (const [index, part] of parts.entries()) {
      current = join(current, part);
      const isDirectory = directory || index < parts.length - 1;
      let info = await lstat(current).catch(ignored);
      if (!info && isDirectory && create) {
        await mkdir(current);
        info = await lstat(current);
      }
      if (!info) return null;
      if (info.isSymbolicLink() || (isDirectory ? !info.isDirectory() : !info.isFile())) {
        throw new ProjectFolderError("path_conflict", `Path is not an ordinary project file or directory: ${relativePath}`, [relativePath]);
      }
    }
    return current;
  }

  const storage = {
    name: basename(root),
    location: root,
    async list(path) {
      const dir = await walk(path, { directory: true });
      return dir ? readdir(dir) : [];
    },
    async read(path) {
      const target = await walk(path);
      if (!target) return null;
      const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW).catch(ignored);
      if (!file) return null;
      try {
        if (!(await file.stat()).isFile()) throw new Error("Not an ordinary file.");
        return await file.readFile();
      } finally {
        await file.close();
      }
    },
    async write(path, bytes) {
      const index = path.lastIndexOf("/");
      const directory = await walk(index < 0 ? "" : path.slice(0, index), { directory: true, create: true });
      const target = join(directory, path.slice(index + 1));
      const existing = await walk(path);
      const mode = existing ? (await lstat(existing)).mode & 0o777 : 0o644;
      const temp = join(root, PROJECT_SAVE_JOURNAL, `${randomBytes(12).toString("hex")}.tmp`);
      const file = await open(temp, "wx", mode);
      try {
        try {
          await file.writeFile(bytes);
          await file.sync();
        } finally {
          await file.close();
        }
        await rename(temp, target);
      } finally {
        await rm(temp, { force: true });
      }
    },
    async remove(path) {
      const target = await walk(path);
      if (target) await rm(target);
    },
    async hasJournal() {
      return Boolean(await walk(PROJECT_SAVE_JOURNAL, { directory: true }));
    },
    isWriterActive(pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
        return false;
      }
    },
    async createJournal() {
      const pending = await mkdtemp(join(root, ".keycapmaker-journal-"));
      try {
        // Publish the non-empty journal and its writer ID together. Another
        // launcher can neither replace it nor mistake an active save for a crash.
        await writeFile(join(pending, "owner"), `${PROJECT_JOURNAL_OWNER}:node:${process.pid}`);
        await rename(pending, join(root, PROJECT_SAVE_JOURNAL));
      } finally {
        await rm(pending, { force: true, recursive: true });
      }
    },
    removeJournal: () => rm(join(root, PROJECT_SAVE_JOURNAL), { force: true, recursive: true }),
  };
  return storage;
}

function unpackChanges(bytes) {
  let expandedBytes = 0;
  const files = unzipSync(bytes, { filter: ({ name, originalSize }) => {
    expandedBytes += originalSize;
    if (expandedBytes > maxBytes || !/^(plan\.json|\d+)$/.test(name)) throw new Error("Invalid project save bundle.");
    return true;
  } });
  const plan = JSON.parse(strFromU8(files["plan.json"]));
  const expected = new Map(plan.expected);
  const changes = new Map(plan.changes.map(([path, remove], index) => {
    if (typeof remove !== "boolean" || !remove && !Object.hasOwn(files, String(index))) throw new Error("Missing file in save bundle.");
    return [path, remove ? null : files[String(index)]];
  }));
  if (![...expected.keys(), ...changes.keys()].every(isSafeProjectPath)) throw new Error("Invalid relative project path.");
  return { expected, changes };
}

export async function startLocalProject(path, port = 4173) {
  const storage = await createLocalProjectStorage(path);
  const token = randomBytes(24).toString("hex");
  const origin = `http://${host}:${port}`;
  await recoverProjectFolder(storage);
  // Opening a missing/invalid manifest still goes through the browser importer,
  // so its diagnostic report is available from the UI and WebMCP.
  let saving = false;
  const plugin = {
    name: "keycapmaker-local-project",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url, origin);
        if (url.pathname !== LOCAL_PROJECT_ENDPOINT) return next();
        const json = (status, value) => {
          response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end(JSON.stringify(value));
        };
        const { authorization, host: requestHost, origin: requestOrigin, "sec-fetch-site": site } = request.headers;
        if (requestHost !== `${host}:${port}` || authorization !== `Bearer ${token}`
          || requestOrigin && requestOrigin !== origin || site && !["same-origin", "none"].includes(site)) {
          return json(403, { code: "local_project_unavailable", message: "Open the URL printed by the local project launcher." });
        }
        const action = url.searchParams.get("action");
        const filePath = url.searchParams.get("path");
        try {
          if (request.method === "GET" && action === "info") return json(200, { name: storage.name, location: storage.location });
          if (request.method === "GET" && ["read", "list"].includes(action)) {
            if (saving) return json(409, { code: "busy", message: "A folder save is in progress." });
            if (!isSafeProjectPath(filePath) && !(action === "list" && filePath === "")) return json(400, { code: "invalid_path" });
            if (action === "list") return json(200, await storage.list(filePath));
            const bytes = await storage.read(filePath);
            if (bytes === null) return json(404, { code: "missing_file" });
            response.writeHead(200, { "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" });
            return response.end(bytes);
          }
          if (request.method !== "POST" || action !== "commit") return json(405, { code: "invalid_request" });
          if (saving) return json(409, { code: "busy", message: "A folder save is in progress." });
          saving = true;
          try {
            const chunks = [];
            let size = 0;
            for await (const chunk of request) {
              size += chunk.length;
              if (size > maxBytes) throw new Error("Project data exceeds the local save limit.");
              chunks.push(chunk);
            }
            const { expected, changes } = unpackChanges(Buffer.concat(chunks));
            const updatedPaths = await commitProjectFolder(storage, expected, changes);
            return json(200, { updatedPaths });
          } finally {
            saving = false;
          }
        } catch (error) {
          return json(409, { code: error.code ?? "project_save_failed", message: error.message, paths: error.paths ?? [] });
        }
      });
    },
  };
  const server = await createServer({
    cacheDir: ".tmp/vite-local-project",
    plugins: [plugin],
    server: { host, port, strictPort: true, cors: false },
  });
  await server.listen();
  return { server, url: `${origin}/#keycapmaker-local-project=${token}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [path, port = "4173"] = process.argv.slice(2);
  if (!path || !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    console.error("Usage: npm run dev:project -- <project-directory> [port]");
    process.exitCode = 1;
  } else {
    try {
      const { url } = await startLocalProject(path, Number(port));
      console.log(`Open this session URL: ${url}`);
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
