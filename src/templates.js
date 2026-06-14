export const readme = `# RAPIA

RAPIA bootstraps a BAS workspace for SAP RAP backend development and UI5/Fiori frontend work with one AI agent context.

## Quick Start

\`\`\`bash
node bin/rapia.js init --agent all --profile public-cloud --download-vsp
node bin/rapia.js doctor
\`\`\`

## Environment

\`\`\`bash
export SAP_URL="https://your-sap-host"
export SAP_USER="YOUR_USER"
export SAP_PASSWORD="YOUR_PASSWORD"
export SAP_CLIENT="100"
\`\`\`

The default VSP mode is \`focused\` because this is the proven mode for the current workflow.

## What Init Creates

- \`.sap-vibe/config.json\`
- \`.sap-vibe/profiles/public-cloud.json\`
- \`.sap-vibe/contracts/service-contract.template.md\`
- \`.sap-vibe/skills/*.md\`
- \`.mcp.json\` for Claude
- \`codex.toml\` for Codex
- \`.gemini/settings.json\` for Gemini

## Docs

- \`docs/architecture.md\`
- \`docs/bootstrap-flow.md\`
- \`docs/contract-file.md\`
- \`docs/mvp-plan.md\`
`;

export const profilePublicCloud = `{
  "name": "public-cloud",
  "sapProfile": "SAP S/4HANA Cloud Public Edition / ABAP Cloud",
  "cleanCore": true,
  "releasedApisOnly": true,
  "defaultProtocol": "OData V4",
  "vspMode": "focused",
  "allowedPackages": ["Z*", "Y*", "$TMP"]
}
`;

export const contractTemplate = `# Service Contract

## Backend

- Package:
- Service Definition:
- Service Binding:
- Protocol: OData V4
- Draft:

## Entity Sets

### EntityName

- Key:
- Fields:
  - FieldName:

## Actions

- ActionName:

## Value Help

- FieldName:

## Frontend Expectations

- List report:
- Object page:
- Actions:
`;

export const rapSkill = `# RAPIA RAP Skill v0

Use this guide for SAP RAP backend work in a RAPIA workspace.

- Prefer VSP MCP for SAP object search, read, write, syntax check, activation, tests, and ATC.
- Use VSP in focused mode by default.
- For Public Cloud, prefer ABAP Cloud syntax, Clean Core rules, and released APIs.
- Before changing RAP objects, inspect existing packages, CDS views, behavior definitions, service definitions, and service bindings.
- After backend changes, create or update \`.sap-vibe/contracts/<scenario>.contract.md\`.
- Document CDS, behavior, service, draft, action, value help, and OData contract changes.
- Run syntax check, activation, tests, and ATC when available.
`;

export const fullstackWorkflow = `# RAPIA Fullstack Vibe Workflow v0

1. Requirement Intake
   - Split backend RAP requirements from frontend UI5/Fiori requirements.

2. Backend Discovery
   - Use VSP to inspect packages, objects, and services.

3. RAP Design
   - Plan CDS, behavior, service definition, service binding, and Clean Core constraints.

4. Backend Implementation
   - Create or edit SAP objects through VSP.
   - Validate with syntax check, activation, tests, and ATC where possible.

5. Contract Update
   - Update \`.sap-vibe/contracts/*.contract.md\`.

6. Frontend Implementation
   - Use the contract for manifest, OData model, routing, views, controllers, annotations, and Fiori Elements settings.

7. Validation
   - Run UI5 build, lint, tests, OData checks, and deploy steps where available.

8. Handoff
   - Summarize changed backend objects, frontend files, validation results, and remaining issues.
`;

export const ui5Skill = `# RAPIA UI5 Skill v0

- Read the service contract before frontend work.
- Keep OData model, manifest, routing, views, controllers, and annotations aligned with the contract.
- Prefer Fiori Elements for standard RAP object pages and list reports.
- Use freestyle UI5 when interaction requirements exceed Fiori Elements configuration.
- Validate with UI5 tooling where available.
`;

export const cleanCoreSkill = `# RAPIA Clean Core Skill v0

- Public Cloud work must prefer released APIs and ABAP Cloud syntax.
- Avoid direct use of unreleased SAP tables, function modules, classes, and interfaces.
- Record any exception or migration-risk decision in the contract or handoff notes.
- Prefer extension points, released CDS views, released behavior/service APIs, and documented SAP BTP services.
`;
