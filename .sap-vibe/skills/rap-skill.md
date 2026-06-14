# RAPIA RAP Skill v0

Use this guide for SAP RAP backend work in a RAPIA workspace.

- Prefer VSP MCP for SAP object search, read, write, syntax check, activation, tests, and ATC.
- Use VSP in focused mode by default.
- For Public Cloud, prefer ABAP Cloud syntax, Clean Core rules, and released APIs.
- Before changing RAP objects, inspect existing packages, CDS views, behavior definitions, service definitions, and service bindings.
- After backend changes, create or update `.sap-vibe/contracts/<scenario>.contract.md`.
- Document CDS, behavior, service, draft, action, value help, and OData contract changes.
- Run syntax check, activation, tests, and ATC when available.
