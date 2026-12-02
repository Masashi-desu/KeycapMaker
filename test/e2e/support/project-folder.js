// Simulate only the OS file-handle boundary. File bytes, app import and the
// browser-side save transaction are exercised by the real application.
export async function dropProjectFiles(page, files, { directory = false, name = "Project", writable = false, reuse = false } = {}) {
  await page.evaluate(({ files, directory, name, writable, reuse }) => {
    const dataTransfer = new DataTransfer();
    const folder = reuse ? window.__testProjectFolder : {
      files: new Map(files.map(([path, bytes]) => [path, new Uint8Array(bytes)])),
      directories: new Set([""]),
      writable,
    };
    for (const [path, bytes] of folder.files) {
      const file = new File([bytes], path.split("/").pop());
      Object.defineProperty(file, "webkitRelativePath", { value: path });
      dataTransfer.items.add(file);
      const parts = path.split("/");
      parts.pop();
      while (parts.length) {
        folder.directories.add(parts.join("/"));
        parts.pop();
      }
    }
    if (directory) {
      window.__testProjectFolder = folder;
      const missing = () => new DOMException("Missing entry", "NotFoundError");
      const createHandle = (prefix, name) => ({
        kind: "directory", name,
        queryPermission: async () => folder.writable ? "granted" : "prompt",
        async requestPermission() {
          folder.writable = true;
          return "granted";
        },
        async *entries() {
          const names = new Set([...folder.files.keys(), ...folder.directories]
            .filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length).split("/")[0]).filter(Boolean));
          for (const name of names) yield [name, { name }];
        },
        async getFileHandle(fileName, { create } = {}) {
          const path = prefix + fileName;
          if (!folder.files.has(path) && !create) throw missing();
          if (!folder.files.has(path)) folder.files.set(path, new Uint8Array());
          return {
            kind: "file", name: fileName,
            getFile: async () => new File([folder.files.get(path)], fileName),
            async createWritable() {
              let next;
              return {
                write: async (bytes) => { next = bytes; },
                close: async () => {
                  if (folder.pausePath === path) {
                    folder.pausePath = null;
                    folder.paused.resolve();
                    await folder.release.promise;
                  }
                  if (folder.failPath === path) {
                    folder.failPath = null;
                    throw new Error("Injected write failure");
                  }
                  folder.files.set(path, next);
                },
                abort: async () => {},
              };
            },
          };
        },
        async getDirectoryHandle(directoryName, { create } = {}) {
          const path = prefix + directoryName;
          if (create) folder.directories.add(path);
          if (!folder.directories.has(path)) throw missing();
          return createHandle(`${path}/`, directoryName);
        },
        async removeEntry(name, { recursive } = {}) {
          const path = prefix + name;
          folder.files.delete(path);
          if (recursive) {
            for (const child of folder.files.keys()) if (child.startsWith(`${path}/`)) folder.files.delete(child);
            for (const child of folder.directories) if (child === path || child.startsWith(`${path}/`)) folder.directories.delete(child);
          }
        },
      });
      const items = Array.from(dataTransfer.items);
      Object.defineProperty(dataTransfer, "items", { value: items });
      Object.defineProperty(items[0], "getAsFileSystemHandle", {
        value: async () => createHandle("", name),
      });
    }
    window.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  }, { files: Object.entries(files).map(([path, bytes]) => [path, Array.from(bytes)]), directory, name, writable, reuse });
}

export class ProjectFolderFixture {
  constructor(page) {
    this.page = page;
  }

  snapshot() {
    return this.page.evaluate(() => Object.fromEntries([...window.__testProjectFolder.files].map(([path, bytes]) =>
      [path, new TextDecoder().decode(bytes)])));
  }

  replace(path, text) {
    return this.page.evaluate(({ path, text }) => {
      window.__testProjectFolder.files.set(path, new TextEncoder().encode(text));
    }, { path, text });
  }

  failNextWrite(path) {
    return this.page.evaluate((path) => { window.__testProjectFolder.failPath = path; }, path);
  }

  async pauseNextWrite(path) {
    await this.page.evaluate((path) => {
      Object.assign(window.__testProjectFolder, { pausePath: path, paused: Promise.withResolvers(), release: Promise.withResolvers() });
    }, path);
    return {
      wait: () => this.page.evaluate(() => window.__testProjectFolder.paused.promise),
      resume: () => this.page.evaluate(() => window.__testProjectFolder.release.resolve()),
    };
  }
}
