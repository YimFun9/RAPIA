import path from "node:path";
import { writeFileIfNeeded } from "./fs-utils.js";

export function generateAgentConfigs(workspace, config, options = {}) {
  const writes = [];

  for (const agent of config.agents) {
    if (agent === "claude") {
      writes.push(writeFileIfNeeded(path.join(workspace, ".mcp.json"), claudeConfig(config), options));
    }

    if (agent === "codex") {
      writes.push(writeFileIfNeeded(path.join(workspace, "codex.toml"), codexConfig(config), options));
    }

    if (agent === "gemini") {
      writes.push(writeFileIfNeeded(path.join(workspace, ".gemini", "settings.json"), geminiConfig(config), options));
    }
  }

  return writes;
}

function env(config) {
  return {
    SAP_MODE: config.mcpServers.vsp.mode,
    SAP_ALLOWED_PACKAGES: config.sap.allowedPackages.join(","),
  };
}

function claudeConfig(config) {
  return `${JSON.stringify(
    {
      mcpServers: {
        "sap-adt": {
          command: config.mcpServers.vsp.command,
          env: env(config),
        },
      },
    },
    null,
    2,
  )}\n`;
}

function codexConfig(config) {
  return `[mcp_servers.sap-adt]
command = "${config.mcpServers.vsp.command}"
enabled = true

[mcp_servers.sap-adt.env]
SAP_MODE = "${config.mcpServers.vsp.mode}"
SAP_ALLOWED_PACKAGES = "${config.sap.allowedPackages.join(",")}"
`;
}

function geminiConfig(config) {
  return `${JSON.stringify(
    {
      mcpServers: {
        "sap-adt": {
          command: config.mcpServers.vsp.command,
          env: env(config),
        },
      },
    },
    null,
    2,
  )}\n`;
}
