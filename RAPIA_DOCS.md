# RAPIA

RAPIA bootstraps a BAS workspace for SAP RAP backend development and UI5/Fiori frontend work with one AI agent context.

## Quick Start

```bash
npx @rapia/bootstrap init --agent all --profile public-cloud --download-vsp
npx @rapia/bootstrap doctor
```

For local development from this repository:

```bash
node bin/rapia.js init --agent all --profile public-cloud --download-vsp
node bin/rapia.js doctor
```

## Environment

```bash
export SAP_URL="https://your-sap-host"
export SAP_USER="YOUR_USER"
export SAP_PASSWORD="YOUR_PASSWORD"
export SAP_CLIENT="100"
```

The default VSP mode is `focused` because this is the proven mode for the current workflow.

## What Init Creates

- `.sap-vibe/config.json`
- `.sap-vibe/profiles/public-cloud.json`
- `.sap-vibe/contracts/service-contract.template.md`
- `.sap-vibe/skills/*.md`
- `.mcp.json` for Claude
- `codex.toml` for Codex
- `.gemini/settings.json` for Gemini

## Docs

- `docs/architecture.md`
- `docs/bootstrap-flow.md`
- `docs/contract-file.md`
- `docs/mvp-plan.md`
