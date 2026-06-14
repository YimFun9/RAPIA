# Bootstrap Flow

`rapia init` creates a project-local workspace scaffold.

1. Create `.sap-vibe/`.
2. Write `.sap-vibe/config.json`.
3. Write the `public-cloud` profile.
4. Install v0 skills for RAP, UI5, Clean Core, and the fullstack workflow.
5. Install the service contract template.
6. Generate agent config for Claude, Codex, and Gemini.
7. Optionally download `vsp` into `.sap-vibe/tools/`.

`rapia doctor` checks local readiness.

1. Node.js version.
2. Git availability.
3. `.sap-vibe` config presence.
4. Agent config presence.
5. SAP credential environment variables.
6. VSP availability.
7. BAS-like environment hints.
8. Writes `.sap-vibe/logs/connection-test.json`.
