# RAPIA Fullstack Vibe Workflow v0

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
   - Update `.sap-vibe/contracts/*.contract.md`.

6. Frontend Implementation
   - Use the contract for manifest, OData model, routing, views, controllers, annotations, and Fiori Elements settings.

7. Validation
   - Run UI5 build, lint, tests, OData checks, and deploy steps where available.

8. Handoff
   - Summarize changed backend objects, frontend files, validation results, and remaining issues.
