import path from "node:path";
import { createRapiaConfig } from "./config.js";
import { resolveWorkspace, writeFileIfNeeded } from "./fs-utils.js";
import { generateAgentConfigs } from "./agents.js";
import { maybeDownloadVsp } from "./vsp.js";
import {
  cleanCoreSkill,
  contractTemplate,
  fullstackWorkflow,
  profilePublicCloud,
  rapSkill,
  readme,
  ui5Skill,
} from "./templates.js";

export async function init(options = {}) {
  const workspace = resolveWorkspace(options.workspace || ".");
  const force = Boolean(options.force);
  const config = createRapiaConfig(options);
  const sapVibeDir = path.join(workspace, ".sap-vibe");

  const writes = [
    writeFileIfNeeded(path.join(workspace, "README.md"), readme, { force }),
    writeFileIfNeeded(path.join(sapVibeDir, "config.json"), `${JSON.stringify(config, null, 2)}\n`, { force }),
    writeFileIfNeeded(path.join(sapVibeDir, "profiles", "public-cloud.json"), profilePublicCloud, { force }),
    writeFileIfNeeded(path.join(sapVibeDir, "contracts", "service-contract.template.md"), contractTemplate, { force }),
    writeFileIfNeeded(path.join(sapVibeDir, "skills", "rap-skill.md"), rapSkill, { force }),
    writeFileIfNeeded(path.join(sapVibeDir, "skills", "fullstack-vibe-workflow.md"), fullstackWorkflow, { force }),
    writeFileIfNeeded(path.join(sapVibeDir, "skills", "ui5-skill.md"), ui5Skill, { force }),
    writeFileIfNeeded(path.join(sapVibeDir, "skills", "clean-core-skill.md"), cleanCoreSkill, { force }),
    ...generateAgentConfigs(workspace, config, { force }),
  ];

  if (options.downloadVsp) {
    const result = await maybeDownloadVsp(path.join(sapVibeDir, "tools"));
    console.log(result.message);
  }

  console.log("RAPIA workspace initialized.");
  for (const write of writes) {
    console.log(`- ${write.status}: ${path.relative(workspace, write.file)}`);
  }

  console.log("\nNext:");
  console.log("- Export SAP_URL, SAP_USER, SAP_PASSWORD, and SAP_CLIENT.");
  console.log("- Run: node bin/rapia.js doctor --workspace <your BAS workspace>");
}
