# MVP Plan

## Done in Current POC

- Node.js CLI scaffold.
- `init` command.
- `doctor` command.
- Project-local Claude, Codex, and Gemini config generation.
- `.sap-vibe` workspace scaffold.
- `public-cloud` profile.
- VSP focused mode default.
- Username/password environment variable placeholders.
- Optional VSP binary downloader.
- v0 skill and contract templates.

## Next BAS Validation

- Run `rapia init --agent all --profile public-cloud --download-vsp` inside BAS.
- Confirm VSP binary asset name matches the latest GitHub release.
- Export `SAP_URL`, `SAP_USER`, `SAP_PASSWORD`, and `SAP_CLIENT`.
- Start each agent and confirm it can see the `sap-adt` MCP server.
- Ask the agent to call VSP connection/system info.
- Create one contract file from an existing RAP service.

## Later

- Token/cookie auth profile.
- Private Cloud profile.
- Real sap-docs MCP and UI5 MCP installers.
- Contract validation command.
- Sample RAP plus UI5 fullstack scenario.
