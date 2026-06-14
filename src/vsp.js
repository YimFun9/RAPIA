import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { ensureDir } from "./fs-utils.js";

const RELEASE_BASE = "https://github.com/oisee/vibing-steampunk/releases/latest/download";

export async function maybeDownloadVsp(toolsDir) {
  ensureDir(toolsDir);

  const asset = assetName();
  const target = path.join(toolsDir, process.platform === "win32" ? "vsp.exe" : "vsp");

  if (fs.existsSync(target)) {
    return { target, message: `vsp already exists: ${target}` };
  }

  await download(`${RELEASE_BASE}/${asset}`, target);

  if (process.platform !== "win32") {
    fs.chmodSync(target, 0o755);
  }

  return { target, message: `vsp downloaded: ${target}` };
}

function assetName() {
  const platform = {
    linux: "linux",
    darwin: "darwin",
    win32: "windows",
  }[process.platform];

  const arch = {
    x64: "amd64",
    arm64: "arm64",
  }[process.arch];

  if (!platform || !arch) {
    throw new Error(`Unsupported platform for automatic vsp download: ${process.platform}/${process.arch}`);
  }

  const extension = process.platform === "win32" ? ".exe" : "";
  return `vsp-${platform}-${arch}${extension}`;
}

function download(url, target) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(target);

    https
      .get(url, (response) => {
        if ([301, 302, 307, 308].includes(response.statusCode)) {
          file.close();
          fs.unlinkSync(target);
          download(response.headers.location, target).then(resolve, reject);
          return;
        }

        if (response.statusCode !== 200) {
          file.close();
          fs.unlinkSync(target);
          reject(new Error(`Failed to download vsp: HTTP ${response.statusCode}`));
          return;
        }

        response.pipe(file);
        file.on("finish", () => {
          file.close(resolve);
        });
      })
      .on("error", (error) => {
        file.close();
        if (fs.existsSync(target)) {
          fs.unlinkSync(target);
        }
        reject(error);
      });
  });
}
