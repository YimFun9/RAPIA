# RAPIA Architecture

RAPIA treats SAP Business Application Studio as one fullstack AI workspace.

```text
BAS Workspace
  +-- AI agent
  +-- Local UI5/Fiori files
  +-- .sap-vibe/
  |   +-- config.json
  |   +-- profiles/
  |   +-- contracts/
  |   +-- skills/
  |   +-- logs/
  |   +-- tools/vsp
  +-- MCP config
      +-- .mcp.json
      +-- codex.toml
      +-- .gemini/settings.json
```

The backend bridge is VSP in focused mode. It exposes SAP ADT operations to the agent.

The frontend workspace is the normal BAS file system. UI5 and Fiori files are edited locally.

The contract file connects both sides. After RAP backend work, the agent updates `.sap-vibe/contracts/*.contract.md`; frontend work then uses that contract as the source of truth.
