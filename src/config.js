export const DEFAULT_PROFILE = "public-cloud";
export const DEFAULT_AGENT = "claude";
export const DEFAULT_VSP_MODE = "focused";

export function createRapiaConfig(options = {}) {
  const agents = normalizeAgents(options.agent || DEFAULT_AGENT);

  return {
    name: "RAPIA",
    profile: options.profile || DEFAULT_PROFILE,
    agents,
    mcpServers: {
      vsp: {
        enabled: true,
        command: options.vspPath || ".sap-vibe/tools/vsp",
        mode: DEFAULT_VSP_MODE,
      },
      sapDocs: {
        enabled: true,
        command: "sap-docs-mcp",
      },
      ui5: {
        enabled: true,
        command: "ui5-mcp",
      },
    },
    sap: {
      urlEnv: "SAP_URL",
      userEnv: "SAP_USER",
      passwordEnv: "SAP_PASSWORD",
      clientEnv: "SAP_CLIENT",
      auth: "env-password",
      allowedPackages: ["Z*", "Y*", "$TMP"],
      profile: options.profile || DEFAULT_PROFILE,
    },
  };
}

export function normalizeAgents(agent) {
  if (agent === "all") {
    return ["claude", "codex", "gemini"];
  }

  return String(agent)
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}
