[한국어](cts.md) | **English**

# CTS and writing

This document describes how a CTS is chosen and created when writing to SAP. A summary is in "Writes and CTS" of the [README](../README.en.md#writes-and-cts).

> RAPIA's messages are quoted as they appear with the English setting (`rapia setup language en`).

## Choosing a CTS

Before writing to SAP, a CTS is chosen.

1. The agent first asks "Is there a CTS to use?".
2. If there is, you give the number. The agent sets that number as this work's CTS with `rapia_work_cts` and passes it as the `transport` argument of the write tool.
3. If there is not, the agent asks only for the description of the new CTS. It does not ask you for a package. The agent finds the package by looking up the object it is about to change with `SearchObject` and passes it along (required); it does not make one up. The agent creates the CTS with `rapia_cts_create` and uses the number it gets back. The number it created is set automatically as this work's CTS, and a line `[RAPIA] The CTS of this work is set to <number>.` is added to the result (it is not set when SAP reported a target different from the requested one and a warning line was added). If another CTS is already set, it is not changed, and a line starting with `[RAPIA] CTS <number> is already set for this work, so it was not changed to the new CTS <number>.` is added.

The relay server refuses writes made before a CTS is set and writes called with a CTS other than the one set ("Work gate" in [safety.en.md](safety.en.md)). To use another CTS during the work, the agent asks you again and changes it with `rapia_work_cts` only after you said to change it. `$TMP` is also set with `rapia_work_cts`.

You release CTSs yourself. The agent does not release, delete or merge them, and RAPIA blocks tools that change a CTS.

The last line of a write tool's result carries "[RAPIA] Target system: <name> (SID/client)". Check that it is the system you meant.

## Creating a CTS: `rapia_cts_create`

For this one creation, RAPIA starts a separate short-lived vsp that logs in on its own (about 2 seconds), creates the CTS and ends it right away. The vsp of the usual connection has no function to change or release a CTS. Whether a CTS can be created this way still has to be checked on each system.

If this vsp does not support creation, the result carries the note "This vsp version cannot create a CTS. Ask the user to create it in ADT and tell you the number.".

## Task owner: SAP user ID (`sapUser`)

The owner of the CTS's task is the registered SAP user ID (`sapUser`).

- It is up to 12 letters, digits and underscores, and is stored in upper case.
- It is a different value from the SAML login ID (usually an email address) and is not used for logging in.
- With saml and cookie authentication, vsp cannot determine the owner from the login ID, so this value is needed. With basic authentication, the login ID is used as it is.
- It is passed as `--user <SAP user ID>` only to the short vsp used to create a CTS. The password is not passed, so no basic login is attempted. It is not passed to the usual connection or to the auxiliary connection.

When the value is empty

- The first time RAPIA creates a CTS, it looks for the owner by itself in the user's existing CTS list (`ListTransports`) and stores it. It uses the owner only when it is a single one, and adds the line `Found CTS owner <ID> in the existing CTS requests and saved it. Tell the user if it is not their own ID.` to the result.
- This list lookup goes through the same path as other tool calls (re-check of a login block, counting of login refusals).
- If the lookup itself fails, it does not say the owner is unknown; it answers `The list of existing CTS requests (ListTransports) could not be read, so the CTS owner or target could not be determined: <reason>`.
- If it finds none (no existing CTS, or several owners, in which case the candidates are listed), it does not create the CTS. The agent asks you for the SAP user ID (for example the owner shown in the Transport Organizer in ADT), saves it as `sapUser` of `rapia_system_save` and tries again. In a terminal, you can also enter it by registering the same name again with `rapia system add`.

If SAP does not accept the owner (its answer contains `tm:task`, or `조건 점검 실패`, the Korean-logon text for a failed condition check), the result carries the line "SAP did not accept the owner of the CTS task. Ask the user whether the registered SAP user ID (<value>) is right.".

When there is a value, `rapia_status` shows a line `SAP user ID: <value>`, and it is also included in export and import.

## CTS target (`transportTarget`)

The CTS target is the transport target a new CTS is placed in (for example `/XXX_ATO/`). RAPIA looks for it in the user's existing CTSs and remembers it as `transportTarget`. If it finds none, the agent asks you for the CTS target. A local request (no target, cannot be transported) is created only when you want a local request.

- It is up to 30 characters, without quotes or angle brackets, and is stored exactly as entered.
- It is a value of the same kind as `sapUser`: not a protected item, it can be set or changed with `rapia_system_save`, and passing an empty value clears it.
- A CTS created without a target becomes a local request and cannot be transported to another system.

`rapia_cts_create` decides the target in this order.

1. `target`, when you named a target and the agent passed it
2. The registered `transportTarget`
3. The user's existing CTS list (`ListTransports`, grouped by target). From the list, empty targets and `Local Change Requests` are left out, and the value is used only when a single target remains. It is remembered as `transportTarget`, and the line `Found CTS target <value> in the existing CTS requests and saved it.` is added to the result. If `sapUser` also has to be found, one lookup of the same list finds both.

If it finds none (no existing CTS, or several targets), it does not create the CTS. The agent asks you for the CTS target (the name of the folder the request goes to in the Transport Organizer in ADT), saves it as `transportTarget` of `rapia_system_save` and tries again. If there are several targets, the response lists the ones found.

A local request is created by the agent with `local: true` only when you want a local request.

When there is a value, `rapia_status` shows a line `CTS target: <value>`, and it is also included in export and import.

## Reading the created CTS back

Once the CTS is created, RAPIA reads it back with `GetTransport` over the usual connection and adds the target recorded in SAP to the result.

| Case | Line added |
| --- | --- |
| Target read | `Target: <value> (confirmed in SAP)` |
| Local request | `Target: none (local request) (confirmed in SAP)` |
| Differs from the requested target (including when a target was requested but the result is a local request) | `[RAPIA warning] The requested target (<requested>) differs from the actual target (<actual>). Do not use this CTS and tell the user right away.` |
| Could not be read back, or the response has no target | `Target: <requested value> (could not be confirmed in SAP)`. This is not a confirmed target |

- The response read back must be JSON whose top-level `number` equals the number of the CTS that was created, and only the top-level `target` is used as the target.
- The number is taken from the number field if the creation response is JSON; otherwise it is searched for in what is left after removing the text passed as the description.
- If the usual connection is lost while reading back (expiry or login refusal), that notice is appended as one line.

## Local objects: `$TMP`

Local objects are handled with `$TMP`. RAPIA drops the `transport` argument and passes the call to vsp.

Whether vsp then really picks no CTS has not yet been checked on a real system ([limits.en.md](limits.en.md)). So if a CTS number appears in the result of a write sent to `$TMP`, the line "[RAPIA warning] You said local ($TMP), but this appears to be registered in CTS <number>. Tell the user right away." is added at the end of the result.

## Creating packages

Creating packages (`CreatePackage`) is blocked by default. Unlike other blocked tools, it stays in the list (the first line of its description says it is not supported), and when it is called it is refused without being sent to SAP, with "Creating packages is not supported in RAPIA".

- Reason: vsp (as of v2.62.1) always sends an empty transport layer for the package, so on systems where the parent package has a transport layer, SAP refuses with "transport layer is invalid".
- Create packages in ADT.
- Local packages (starting with `$`) are blocked too.
- If vsp changes to send the transport layer, unblock it with `rapia tools unblock CreatePackage`.

### Software component (`softwareComponent`)

This section applies only after you have unblocked it with `rapia tools unblock CreatePackage`. For that reason `rapia system add` no longer asks for the software component (a new system gets an empty value, and when updating, the existing value is left as it is). The value is set with item 12 of `rapia system edit` or with `rapia_system_save`, or RAPIA remembers it when a package creation succeeds.

When a package for transport is created with `CreatePackage`, SAP requires a software component and does not inherit the parent package's value. So RAPIA fills in the software component (`softwareComponent`) it remembers for each system and sends it, and adds the line `[RAPIA] Sent with the software component <value> filled in.` to the result.

- The value is up to 30 letters, digits, underscores and slashes, and is stored in upper case.
- If the value is not known yet, the package is not created. The agent asks you just once (in ADT, open a package under the same parent package and it appears in Transport Properties), saves it as `softwareComponent` of `rapia_system_save` and tries again.
- The agent does not make this value up.
- If the call already contains a value, it is sent as it is, and if it succeeded and no value is remembered, that value is remembered.
- It is a value of the same kind as `sapUser` and `transportTarget`, so it is not a protected item, and passing an empty value clears it.
- A local package (starting with `$`) is sent as it is, as before.
- When there is a value, `rapia_status` shows a line `Software component: <value>`, and it is also included in export and import.
