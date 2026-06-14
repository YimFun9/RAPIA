import fs from "node:fs";
import path from "node:path";
import { exists, isExecutableOnPath, resolveWorkspace, writeFileIfNeeded } from "./fs-utils.js";

export async function doctor(options = {}) {
  const workspace = resolveWorkspace(options.workspace || ".");
  const sapVibeDir = path.join(workspace, ".sap-vibe");
  const checks = [
    check("node >= 18", Number(process.versions.node.split(".")[0]) >= 18, process.versions.node),
    check("git available", isExecutableOnPath("git")),
    check(".sap-vibe/config.json", exists(path.join(sapVibeDir, "config.json"))),
    check("Claude .mcp.json", exists(path.join(workspace, ".mcp.json"))),
    check("Codex codex.toml", exists(path.join(workspace, "codex.toml"))),
    check("Gemini settings", exists(path.join(workspace, ".gemini", "settings.json"))),
    check("SAP_URL env", Boolean(process.env.SAP_URL)),
    check("SAP_USER env", Boolean(process.env.SAP_USER)),
    check("SAP_PASSWORD env", Boolean(process.env.SAP_PASSWORD)),
    check("SAP_CLIENT env", Boolean(process.env.SAP_CLIENT)),
    check("vsp on PATH or local", isExecutableOnPath("vsp") || exists(path.join(sapVibeDir, "tools", platformVspName()))),
    check("BAS-like workspace", Boolean(process.env.WS_BASE_URL || process.env.BAS_WORKSPACE_ID || process.env.THEIA_WORKSPACE_ROOT), "best effort"),
  ];

  const log = {
    generatedAt: new Date().toISOString(),
    workspace,
    checks,
  };

  writeFileIfNeeded(path.join(sapVibeDir, "logs", "connection-test.json"), `${JSON.stringify(log, null, 2)}\n`, {
    force: true,
  });

  for (const item of checks) {
    const mark = item.ok ? "ok" : "warn";
    console.log(`[${mark}] ${item.name}${item.detail ? ` - ${item.detail}` : ""}`);
  }

  const failed = checks.filter((item) => !item.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed.`);
  console.log(`Log: ${path.relative(process.cwd(), path.join(sapVibeDir, "logs", "connection-test.json"))}`);
}

function check(name, ok, detail = "") {
  return { name, ok: Boolean(ok), detail };
}

function platformVspName() {
  return process.platform === "win32" ? "vsp.exe" : "vsp";
}
