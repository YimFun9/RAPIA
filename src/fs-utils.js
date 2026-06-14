import fs from "node:fs";
import path from "node:path";

export function resolveWorkspace(value = ".") {
  return path.resolve(process.cwd(), value);
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function writeFileIfNeeded(file, content, { force = false } = {}) {
  ensureDir(path.dirname(file));

  if (fs.existsSync(file) && !force) {
    return { file, status: "exists" };
  }

  fs.writeFileSync(file, content);
  return { file, status: fs.existsSync(file) ? "written" : "created" };
}

export function exists(file) {
  return fs.existsSync(file);
}

export function isExecutableOnPath(command) {
  const paths = (process.env.PATH || "").split(path.delimiter);
  const extensions = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];

  return paths.some((dir) =>
    extensions.some((extension) => fs.existsSync(path.join(dir, `${command}${extension}`))),
  );
}
