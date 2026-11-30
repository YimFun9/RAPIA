[한국어](safety.md) | **English**

# Safeguards

This document lists the protections RAPIA applies and what they cannot stop. A summary is in "Safeguards" in the [README](../README.en.md).

> RAPIA's messages are quoted as they appear with the English setting (`rapia setup language en`).

## List of protections

| Safeguard | What it does |
| --- | --- |
| Read-only by default | A system whose environment is QA or PRD is read-only by default. On a read-only connection, RAPIA refuses write tools before sending them to vsp, and also passes `--read-only` to vsp. A system connects as writable only when the registration's read-only value is exactly false. The environment of an existing system cannot be changed through the conversation (`rapia_system_save`), and changing the environment of a writable system to QA or PRD in a terminal turns read-only on. |
| Registration checks | If the registration is not valid (for example it was broken by hand editing, or the address is not https), RAPIA does not connect and shows the commands to fix it (`rapia system readonly "<name>" on\|off`, `rapia system options "<name>" --`, `rapia system add`). If the system list file cannot be read, it answers "The system list file could not be read. Check it with rapia doctor in a terminal." and runs nothing. |
| Confirming systems registered in conversation | A system created through the conversation (`rapia_system_save`) is registered as "unconfirmed" and always connects read-only, whatever its environment or read-only value, until the user confirms it in a real terminal (both the main and the secondary connection, and `rapia_cts_create` is refused too). ` · read-only until confirmed in a terminal` is appended to the end of the connection result; while connected, `rapia_status` shows the line `Terminal confirmation: not yet (registered in conversation, so read-only)`, `rapia_setup_status` adds ` · not yet confirmed` to the end of the system line, and the status column of `rapia system list` shows `unconfirmed`. Confirmation happens only when `rapia system set-password`, `rapia system cookie`, `rapia system login` or `rapia system edit` shows the system, address, client, system ID (for a cookie system with no registered system ID, the system ID in the cookie after reading the cookie), environment, and the writable state after confirmation, and receives yes to `This system was registered in the conversation. Are the address and environment correct? (type yes)`. This keeps a system that an agent created with a wrong environment (for example a production address as DEV) or a look-alike name from becoming a writable connection without the user knowing. Confirmation cannot be set or changed with the conversation tools. An existing registration with no confirmation value is treated as confirmed. A system newly created by `rapia system import` and `import-mcp` is also unconfirmed. The conversation tool does not create a new system whose name differs from an existing name only in Unicode normalization, letter case, spacing, or invisible formatting characters, and a new name cannot contain control characters or formatting characters (zero-width spaces, direction marks, and so on). |
| System identity pinning | If a system ID is registered, RAPIA passes `--expect SID.client` to vsp, which refuses a system or client different from the registered one. The SID and client of an existing system cannot be changed through the conversation. For a cookie system whose system ID is empty, `rapia system cookie` or `rapia system login` saves the system ID contained in the name of the session cookie it received (`Read the system ID from the cookies and saved it: <SID>`), so the pinning applies from the next connection. A registered system ID is not changed this way. |
| Delete blocked | Tools whose names start with Delete, Remove, Drop, Undeploy or Purge (except DeleteBreakpoint) are hidden from the list, and calling them is refused. The delete-prohibiting option is also always passed to vsp. No setting can unlock this. |
| Execution tools blocked | `CallRFC`, `RunReport`, `RunReportAsync` and tools whose names start with Execute can run arbitrary functions or programs, so they are hidden and refused. No setting can unlock this. `RunUnitTests` and `TraceExecution` stay open ("Arbitrary code execution" in [limits.en.md](limits.en.md)). |
| CTS change tools blocked | Tools whose names start with Release or contain Transport (except ListTransports and GetTransport) are hidden and refused. Releasing and tidying CTS is done by the user. |
| Writes without a CTS refused | If a tool that is not a read tool and takes a `transport` argument is called without a CTS, it is refused before it is sent to vsp, whatever its name. So that vsp cannot pick a CTS on its own, `--transport-choice off` is passed to vsp. |
| Generic tool hidden | vsp's generic `SAP` tool is hidden and refused. CTS creation is done only with `rapia_cts_create`, and only that one creation call is sent to a short-lived vsp started separately for it. |
| Write tools that cannot take a CTS | `SetTextElements`, `CloneObject`, `MoveObject`, `DeployZip`, `InstallZADTVSP`, `InstallAbapGit` and `InstallDummyTest` are blocked by default (the case of the name does not matter). Check the status with `rapia tools list`, unblock with `rapia tools unblock <tool name>`, and block again with `rapia tools block <tool name>`. |
| Package creation not supported | `CreatePackage` is also blocked by default. The reason and the behavior are in "Creating packages" in [cts.en.md](cts.en.md). |
| Login failure block | Before trying a login, the number of attempts is reserved in the data folder, so even with several windows, a system usually gets at most 2 attempts in a row (the rare case where a 3rd goes out is in [limits.en.md](limits.en.md)). After 2 failures the connection to that system is blocked, to keep the SAP account from locking. If a tool result says the login was rejected (401 and so on), that also counts as a failure, the connection is dropped, and RAPIA does not try again. A basic connection re-reads the blocked state from the data folder before every call it sends; if another window blocked it, the call is not sent and the connection is dropped. A vsp start failure counts as a failure only when it looks like a login rejection (or when vsp ended with no output). Running `rapia system unblock "<name>"` in a terminal, or registering the password again, lifts the block. |
| Password only where registered | A stored password is tied to the address and login ID it was registered with. The address is changed with `rapia system set-url`, which asks for the password again in the same run. If `rapia system import` changes the protection items, login ID or environment of an existing system, it shows each item and asks for yes for each system. |
| Commands that lift protections only in a terminal | Registering and changing systems (including `system edit`), passwords, read-only, saving extra options, lifting a block, deleting, importing, unblocking tools, installing, updating and rolling back vsp, applying permissions, turning on verbose logging, and adding the folder to the user PATH (`setup path`) run only when the input is a real terminal. This blocks only answers fed through a pipe or automatic input; it does not stop an agent that can use a shell (see "What the protections cannot stop" below). |
| The user decides access to other systems | A plugin hook (`hooks/hooks.json`, `src/consent-hook.mjs`) asks the user directly through Claude Code's permission prompt. The agent cannot answer this prompt. `rapia_connect` proceeds without asking only when the user names the same system (by number or by name) with `/rapia:connect` in the same message; every other connection and switch (the agent's own judgment, or an instruction in a plain sentence) asks every time. `rapia_read_other` asks once per system per conversation (session), and the prompt shows the system, the tool, and the reason the agent wrote (`reason`). The consent given is recorded in the data folder at `state/consent/<session>.json` and deleted after a week. If the record cannot be read, RAPIA asks, and if the hook cannot run (`onFailure: block`), both tools are blocked. It was confirmed in real Claude Code (auto mode) that the prompt does not offer a "don't ask again" choice. |
| Allow-list of extra options | The only vsp options that can be added with `rapia system options` are `--allowed-packages <package>`, `--block-free-sql` and `--disallowed-ops <letters>`. They are checked when saved and every time vsp is run. Option names are accepted regardless of letter case and `_`, and are stored and passed to vsp in the standard form with lowercase and `-`. |
| Safe vsp environment | The vsp child process does not receive the parent's `SAP_*` and `VSP_*` environment variables, and `SAP_INSECURE=false` and `SAP_ENABLE_TRANSPORTS=false` are set explicitly. Only the short-lived vsp for CTS creation is started with `--enable-transports` rather than a `SAP_ENABLE_TRANSPORTS` variable ("CTS" in [limits.en.md](limits.en.md)). |
| vsp file check | When the managed copy is installed or updated, its SHA-256 is recorded and compared before it is run. If it differs, RAPIA does not run it and says "The vsp file is different from the one that was installed." If the record file (`vsp/state.json`) exists but cannot be read, RAPIA does not run it and says "Could not read the vsp install record." |

## Work gate

The relay server itself checks some of the rules that used to be written in the skills. They apply only to write tool calls that have passed all of the protections above (always refused, blocked by default, read-only, writes without a CTS), in this order, and each refusal message names the tool to call. No setting or hidden argument turns this check off.

1. If the app folder has not been set, the call is refused. The message says to find the folder with `rapia_app_find` and set it with `rapia_work_app`; setting it with no folder (`none: true`) is only for when the user said so.
2. A tool that takes a `transport` argument is refused if the CTS of this work has not been set. The message says to ask the user `Is there a CTS to use?` and then set it with `rapia_work_cts` or create one with `rapia_cts_create`. Steps 2 and 3 do not apply to tools that do not take `transport` (for example `Activate`).
3. If the `transport` of the call differs from the CTS that was set (ignoring case), the call is refused with both values written out.
4. A tool that can create objects (`WriteSource`, `CreateTable`, `ImportFromFile`, `CloneObject`, and any other tool whose name starts with Create) passes if both the name and the type of the new object match what was registered (registered with `rapia_work_names` as `{ name, type }`). A call whose type is unknown passes if that name is registered under any type. Otherwise RAPIA asks the connected system with `SearchObject` whether an object of that name and the same type already exists; if it does, the call passes and RAPIA remembers it by type and name for that session. If it does not, the call is refused and the message says to register the name after the user confirms it; if the check itself fails, the call is refused with the reason.
   - Name: for `WriteSource`, `CreateTable` and `CreatePackage` it is `name`; for `CloneObject` it is `target_name`; for `ImportFromFile` it is the file name (abapGit format, `#` is the `/` of a namespace, and `<group>.fugr.<function>.abap` is a function module).
   - Type: for `WriteSource` and `CloneObject` it is `object_type`; for `CreateTable` it is TABL; for `CreatePackage` it is DEVC; for `ImportFromFile` it is the file type (`.prog`, `.clas`, `.intf`, `.fugr`, `.func`, `.ddls`, `.bdef`, `.srvd`). The type in a search result (for example `DDLS/DF`) is compared by the part before the `/`, and a function module is `FUGR/FF`. So even when a CDS view with the same name exists, a new behavior definition (BDEF) can be created only after it is registered. Registration is also per type, so even if you registered a CDS view of that name, the behavior definition (BDEF) must be registered separately, and the refusal message then tells you under which type that name is registered. If the type cannot be known from the call or the search result, only the name is compared. For search results, only the items of the top-level list are looked at; other names contained inside them are not counted.
   - `WriteSource` is always checked, regardless of `mode` or `method`. For an existing object it looks it up once and remembers it, so the next write in the same session does not look it up again. `EditSource` does not create objects, so it is not checked.
   - A tool that does not take `transport` and whose new object name cannot be known (`DeployZip`, tools starting with `Install`, a `CloneObject` with the name missing, and so on, when they were blocked by default and have been unblocked) is refused.
   - This lookup appears in the log as `internal: work_gate`.

After the app folder is set, a successful write counts as an unrecorded write, and the result gets the line `[RAPIA] When the work is done, record the history with rapia_app_history (N unrecorded writes).`; recording in that folder with `rapia_app_history` sets it back to 0. While any remain, the same line is also added to the results of `rapia_status`, `rapia_connect` and `rapia_disconnect`.

Limits:

- The server cannot check that it really asked the user. Only the instructions in the skills and tool descriptions stop an agent from calling `rapia_work_cts` or `rapia_work_names` without asking.
- What this gate stops is writes made before the app folder and CTS are set, writing with a different CTS partway through the work, and creating a new object under a name that was not registered. It does not check whether the name follows the naming rules.
- The values that were set are remembered only for one relay server process (one conversation). Connecting to another system or disconnecting clears the CTS and the registered names.
- It cannot stop moving or renaming a verification data file with ordinary file commands or the shell instead of `rapia_app_file`.
- The format of a real vsp `SearchObject` result (an item in the top-level list that has `name` and `type`) has not yet been confirmed on a real system. If the format is different, every creation under an unregistered name is refused with `the search result could not be read`, and it passes once the name is registered.
- For a creation call that takes `transport` but whose name cannot be known, only the CTS rules apply and the name check is skipped. `ImportFromFile` judges the object by the file name, so a file that contains an object different from its file name is not recognized.
- If another CTS is already set, `rapia_cts_create` does not switch to the new number and says so.

## What the protections cannot stop

### Anything that does not go through the relay server

RAPIA's protections (refusing deletes and forcing `D`, tools that are always refused, the ban on CTS release, read-only, the CTS rules, and so on) apply only to calls that go through the RAPIA relay server. An agent that can run programs can run the vsp executable directly with its own options, take the stored password out as the same Windows user, or change RAPIA's files (the data folder and the plugin code). RAPIA cannot stop this.

### The permission prompt for access to other systems

- The hook is run by Claude Code. In a client that does not go through Claude Code (another MCP client) there is no prompt, and only the tool descriptions and the skill wording remain.
- An agent that can write files can write consent into the consent record (`state/consent/<session>.json`) in advance, or turn off the hook settings.
- The prompt was confirmed to appear in auto mode. Whether the hook's `ask` shows the prompt in bypassPermissions mode has not been confirmed. In dontAsk mode, or in a run that cannot answer the prompt (`-p`), a call that would ask is refused.
- If the user instructs in a sentence such as "connect to number 2" without a slash command, the hook cannot tell what it means, so the prompt appears once.

### The "terminal only" check

"Terminal only" is decided by whether the input is a real terminal, and it blocks only answers fed through a pipe or automatic input. An agent that can use a shell can open a new console window and run the command there (a new console counts as a terminal even with nobody at it), or edit the data files directly, so this check is not a barrier against such an agent.

### Passwords and registration data

- DPAPI and 600 files protect only against other users and against copies of the files. A program running as the same user (including an agent that can use a shell) can take the password out.
- The password passed to vsp is an environment variable, so other processes of the same user can see it.
- Values of a registered system such as the address, read-only, extra options and confirmation are in `systems.json` in plain text. The address binding of the password is inside the protected store.
- The cookie file of a cookie system (default location `cookies/<id>.txt`) can be written by any program of the same user. An agent that uses file tools can fill this file (for example by moving in the cookie of another system). Even so, a system that has not been confirmed in a terminal connects only read-only.

### The vsp executable

vsp is a third-party executable.

- The checksum at download time is compared with the checksum file of the same release, so it guards only against corruption in transit, not against the supply-chain risk of the upstream repository itself changing.
- After installation, SHA-256 is used to check whether it has changed, but if the record file is changed along with it, the change is not noticed.
- A file given with `RAPIA_VSP_PATH` is not checked.

### What remains when an agent can edit the data files

The table below assumes an agent that can edit data files but cannot run programs. For an agent that can run programs, none of the protections in the table remain (see "Anything that does not go through the relay server" above).

| Protection | Does it remain if the data files are edited? |
| --- | --- |
| Refusing deletes and forcing `D` | Remains (fixed in the code, cannot be turned off by a setting) |
| Refusing arbitrary-execution tools | Remains (fixed in the code) |
| Refusing CTS change tools | Remains (fixed in the code) |
| Generic tool hidden | Remains |
| Refusing writes without a CTS | Remains (except tools blocked by default that were unblocked with `unblockedTools`, and `$TMP`) |
| Read-only secondary connection | Remains |
| The permission prompt for access to other systems | Does not remain (if consent is written into `state/consent/<session>.json`, RAPIA does not ask). A broken format is read as "ask" |
| Allow-list of extra options | Remains (checked again every time it runs) |
| The password goes only to the registered address and login ID | Remains (editing the address or login ID in `systems.json` makes the connection refused). Does not remain if a shell is available (DPAPI decryption) |
| QA and production read-only | Does not remain (changing `readOnly` in `systems.json` to false makes it writable). Deleting the key or breaking the value makes the connection refused |
| Read-only until a system registered in conversation is confirmed | Not lifted just by using the conversation tools and filling the cookie file (`cookies/<id>.txt`). Does not remain if `confirmed` in `systems.json` is edited directly |
| SID and client identity pinning | Cannot be changed with the conversation tools. Does not remain if `systems.json` is edited directly |
| Login block after 2 failures | Does not remain (delete `state/auth-fail.json`). A broken format is read as blocked |
| Tools blocked by default | Does not remain (`unblockedTools` in `settings.json`) |
| vsp executable | Changing only the managed copy is caught by the hash. Does not remain if the hash in `vsp/state.json` can be edited too, or if `RAPIA_VSP_PATH` of the next session can be changed |
| Terminal commands that lift protections | Does not remain. It blocks only answers fed through a pipe, and opening a new console window or editing the data files directly gets around it |
