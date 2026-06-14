# Contract File

The contract file is the durable handoff between RAP backend work and UI5/Fiori frontend work.

Recommended location:

```text
.sap-vibe/contracts/<scenario>.contract.md
```

It should capture:

- Package, service definition, service binding, protocol, and draft status.
- Entity sets, keys, fields, mandatory fields, readonly fields, and associations.
- Actions and allowed states.
- Value help behavior.
- Frontend expectations for list reports, object pages, actions, and tables.

Markdown is the MVP format because it is easy for humans and agents to read. JSON can be added later for validation and automation.
