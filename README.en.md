[한국어](README.md) | **English**

# RAPIA

RAPIA is a Claude Code plugin for SAP developers. You pick one of the SAP systems you have registered and connect to it; RAPIA then relays vsp, an existing ABAP MCP server, so that Claude Code can read and change that system. Switching systems does not require reloading Claude Code, passwords are typed only in a terminal, and every write must name a CTS (transport request).

If your customers' sources are documented with OpenWiki, questions about existing programs are answered from those documents before SAP is queried ([OpenWiki reference](#openwiki-reference)).

> RAPIA's messages are Korean by default. To get English, choose it in onboarding or run `rapia setup language en`. Where this guide quotes something RAPIA prints, the English text is shown. The skills are in Korean; the detailed documents under `docs/` have English versions (`*.en.md`).

## Requirements

- Node.js 20 or later
- vsp v2.40.0 or later. RAPIA can download and manage it for you.
- Claude Code

## Installation

```
claude plugin marketplace add YimFun9/RAPIA
claude plugin install rapia@rapia
```

Restart Claude Code after installing (in an editor, reload the window). When `/rapia:connect` appears after typing `/`, it is installed.

To update, run the following, then restart.

```
claude plugin marketplace update rapia
claude plugin update rapia@rapia
```

Where GitHub cannot be reached and only npm is available, install from the npm package `@rapia/rapia`. npm only downloads the files, so a second command registers the downloaded folder with Claude Code (shown for PowerShell; on macOS and Linux write `/` instead of `\` in the path).

```
npm install -g @rapia/rapia
claude plugin marketplace add "$(npm root -g)\@rapia\rapia"
claude plugin install rapia@rapia
```

Installed this way, the plugin reads the files in the npm folder directly. To update, get the new version with `npm install -g @rapia/rapia@latest`, then run the two update commands above and restart.

Finally, install vsp. Run from a terminal, it asks for a yes before downloading.

```
rapia vsp install
```

You can also ask Claude Code to do it. In that case the agent calls `install` of `rapia_vsp`, which downloads right away.

The terminal command `rapia` and eight skills (onboarding, list, connect, systems, doctor, cts, workspace, change) are installed with the plugin. Until `rapia` is on your PATH, ask Claude Code to call `rapia_status` to get its full path. How to add it to PATH (`rapia setup path`) and how developers install from a local folder are in [docs/commands.en.md](docs/commands.en.md).

RAPIA's messages are Korean by default. To use English, choose it at the first question of onboarding, run `rapia setup language kor|en` in a terminal, or ask Claude Code to call `rapia_ui_language`. After the change, RAPIA's screen text and the README and HISTORY it creates in new app folders come out in that language.

## Registering and connecting systems

If this is your first time, run `/rapia:onboarding` in Claude Code.
It walks you through installing vsp, registering a system, adding a password or cookies, and checking the first connection, asking one question at a time.

### Registering by hand

You run the registration commands yourself in PowerShell or Windows Terminal. Passwords are typed only in the terminal, never in the conversation.

#### Password systems (saml, basic)

1. Run `rapia system add` in a terminal and answer the questions: name, environment, address, client, authentication type, login ID.
2. The password is entered twice, hidden. A system whose environment is not DEV is registered read-only.
3. Run `/rapia:list` in Claude Code to see the system's number.
4. Connect with `/rapia:connect <number>`. A single line `<name> connected · SID/client · read-only or writable` means it is connected.

#### Cookie systems (two-factor authentication)

1. Run `rapia system add` in a terminal and enter `cookie` as the authentication type.
2. Store the cookies, in one of two ways:
   - While logged in to that system in your browser, press Copy in a cookie extension, then run `rapia system cookie 3` with the list number.
   - Or run `rapia system login 3` and log in in the browser window that opens (two-factor included, up to 10 minutes).
3. In Claude Code, check the number with `/rapia:list` and connect with `/rapia:connect <number>`.

When the cookies expire, you are told so when connecting or calling a tool. Repeat step 2 then.

A new session starts without a connection. To switch to another system, connect again with `/rapia:connect`.

## Common commands

| Command | Where | What it does |
| --- | --- | --- |
| `/rapia:onboarding` | Claude Code | First-time setup, one question at a time, from registration to the first connection |
| `/rapia:list` | Claude Code | Registered systems and their numbers (does not connect) |
| `/rapia:connect <number\|name>` | Claude Code | Connect, or switch to another system |
| `/rapia:workspace` | Claude Code | Find and create app folders, record the work (usually automatic) |
| `/rapia:change` | Claude Code | Before writing to SAP, show the change plan and new object names and get approval (usually automatic) |
| `rapia system list` | Terminal | Table of registered systems |
| `rapia system add` | Terminal | Register or update a system (same name updates it) |
| `rapia system edit [number\|name]` | Terminal | Change fields one at a time |
| `rapia system set-password <number\|name>` | Terminal | Register the password again |
| `rapia system cookie <number\|name>` | Terminal | Store cookies copied from the browser |
| `rapia system login <number\|name>` | Terminal | Log in through a browser window and store the cookies |
| `rapia system readonly <number\|name> on\|off` | Terminal | Turn read-only on or off |
| `rapia system unblock <number\|name>` | Terminal | Clear a login block |
| `rapia doctor` | Terminal | Check the setup |
| `rapia log` | Terminal | Last 50 log lines |

All commands and their details are in [docs/commands.en.md](docs/commands.en.md).

## Writes and CTS

- Before writing to SAP, the agent asks whether you have a CTS to use. If you do, give it the number.
- If not, the agent asks only for the new CTS's description and creates it with `rapia_cts_create`. It finds the package by looking up the object.
- The result carries the target read back from SAP as a line `Target: <value> (confirmed in SAP)`.
- The last line of a write result is "[RAPIA] Target system: <name> (SID/client)". Check that it is the system you meant.
- You release CTSs yourself.
- Creating packages is blocked: vsp always sends an empty transport layer for a package, which SAP refuses. Create packages in ADT.

Owner (`sapUser`), target (`transportTarget`) and `$TMP` are covered in [docs/cts.en.md](docs/cts.en.md).

## Change plan before writing

Before writing to SAP, the agent shows a change plan and gets your approval (the change skill). The plan includes the basis in the spec or request, what changes in each object and how, and the names of new objects together with the existing objects their names are based on. Giving a CTS is not approval to change anything, and if an object outside the plan has to be touched, the agent stops and asks again. The approval of the plan itself is a skill instruction; the server cannot check it.

The server enforces a work gate. Before writing, this conversation's app folder (`rapia_work_app`; no folder only when you say so) and CTS (`rapia_work_cts`; a CTS made with `rapia_cts_create` is set automatically) must be set. Writing with a different CTS than the one set is refused, and an object that does not exist in SAP yet can be created only after its name and type, confirmed by you, are registered with `rapia_work_names` (the same name with another type is registered separately). Once the app folder is set, write results carry a reminder line so the history is not forgotten. Details and limits are in [docs/safety.en.md](docs/safety.en.md).

## Working folder

Program work is organized under `Dev` in the working folder (the folder Claude Code was opened in), one folder per app. Four rules:

1. Each program has a folder `Dev/<customer>-<app name>/`.
2. A new request starts by reading that folder. If there is none, the folder is created with a README and HISTORY skeleton.
3. By-products are filed into fixed subfolders (`mail`, `spec`, `design`, `source`, `frontend`, `data`, `notes`).
4. When the work is done, the README is brought up to date and HISTORY records what changed and why.

Example: `Dev/ACME-SalesSettlement/README.md`, `Dev/ACME-SalesSettlement/HISTORY.md`, `Dev/ACME-SalesSettlement/spec/`

`Dev/Openwiki` is not an app folder; it holds each customer's OpenWiki documents ([OpenWiki reference](#openwiki-reference)).

Verification data files (spreadsheets exported from screens, query results) go into `data` named `[customer]-environment-content-date.extension` (for example `[ACME]-QA-Plant 1000 material A100-2026-11-23.xlsx`). For a file you put there, the agent asks which environment and what data it is, and only after you confirm the new name does it move and rename the file with `rapia_app_file` (the content is never changed and nothing is overwritten). `rapia_app_find` lists verification data files that do not follow this format.

The agent does this without being asked each time, following the workspace skill, and never moves or renames existing folders. The three app folder tools never change or shorten existing content (they only create new files and append to the history). The agent updates an app folder's README with its normal file tools; it may correct what is written but does not delete sections you wrote. Details are in [docs/workspace.en.md](docs/workspace.en.md).

## OpenWiki reference

If your customers' sources are documented with [OpenWiki](https://github.com/langchain-ai/openwiki), the agent reads those documents before SAP to answer questions about existing programs.

### Benefits

- When you ask about a program's structure, logic or object relations, the agent reads the prepared documents and answers right away instead of connecting to SAP and reading sources one by one. It is faster, it works without a SAP connection, and it makes fewer SAP calls.
- OpenWiki documents record the source location behind each statement, so the source can be followed when needed.

### How it works

- Questions about a program (structure, logic, relations, location) are looked up in this order: the app folder's README and history → that customer's OpenWiki documents → SAP (only when the documents lack it, are not enough, or the current SAP state is needed).
- The agent does not hand you a list of documents or paths; it answers your question directly from what it read. The answer ends with one line naming the wiki and its date, such as `based on the ACME wiki of 2026-11-20`.
- Data checks (table values, current state) are done in SAP, not from the documents.
- Before writing to SAP, the agent reads the source from SAP again, not from the documents: the documents reflect the source as it was when pulled with abapGit and may differ from SAP. If they differ, the agent tells you the wiki may be out of date.
- The customer is the connected system's customer. Another customer's documents are read only when you name that customer.
- The agent finds the documents and relevant pages with RAPIA's `rapia_wiki_find`. It only reads files and needs no SAP connection.

### Setup

1. Install OpenWiki (optional; `rapia doctor` reports whether it is installed and whether a newer version exists).

   ```
   npm install -g openwiki
   ```

   For usage, see the README of the OpenWiki repository <https://github.com/langchain-ai/openwiki>.

2. Create an `Openwiki` folder under `Dev` in the working folder, with one folder per customer. Name each customer folder exactly like the customer (`customer`) of the registered system (case does not matter). If the names differ, the agent sees the list of customer folders that exist and tells you.

   ```
   <working folder>/
   └─ Dev/
      ├─ ACME-SalesSettlement/          app folder
      ├─ ACME-StockInquiry/          app folder
      └─ Openwiki/
         ├─ ACME/                ACME sources (one abapGit repository)
         │  ├─ src/ ...
         │  └─ openwiki/         documents made by OpenWiki (quickstart.md and others)
         └─ BETA/
            └─ openwiki/
   ```

3. With abapGit in Eclipse ADT, pull that customer's sources into `Dev/Openwiki/<customer>/`. The repository must really be in this folder. A repository kept elsewhere and linked in is not read (so that one customer's wiki is never read as another's).
4. Generate the documents with OpenWiki in that folder. When the sources change, update the documents.

RAPIA does not run OpenWiki or create or update the documents. Creating them and keeping them current is up to you.

## Safeguards

| Safeguard | What it does |
| --- | --- |
| Read-only by default | QA and PRD systems are read-only by default. |
| Registration checks | A system whose registration is not valid is not connected. |
| Systems registered in conversation | A system registered through the conversation connects read-only until you confirm its address and environment in a terminal (yes). |
| Fixed system identity | Anything but the registered SID and client is refused. |
| Delete blocked | Delete tools are hidden and refused; no setting can unlock them. |
| Execution tools blocked | `CallRFC`, `RunReport*` and `Execute*` are refused. Running unit tests stays allowed. |
| CTS change tools blocked | CTS release and change tools are refused. |
| Writes without a CTS refused | A write tool called without a CTS is refused. |
| Work gate | Writes before the app folder and CTS are set, writes with another CTS, and unregistered new object names are refused. |
| Tools blocked by default | Write tools that cannot take a CTS, and package creation, are blocked by default. |
| Login failure block | After 2 failures the system is blocked to keep the SAP account from locking. |
| Password only where registered | The password is sent only to the address and login ID it was registered with. |
| Terminal-only commands | Commands that lift protections or change passwords and settings run only in a real terminal. |
| vsp checks | Only allowed extra options are passed, and the vsp file's SHA-256 is checked before running it. |

These protections apply only to calls that go through the RAPIA relay. RAPIA cannot stop an agent that can run programs from running the vsp executable directly, reading stored passwords, or changing RAPIA's files.

The full list is in [docs/safety.en.md](docs/safety.en.md).

## Limits to know

- It has been tried on real systems only with two S/4HANA Cloud Public systems (one with SAML login, one with cookies and two-factor authentication) and on Windows. `basic` authentication, BAS, Eclipse, macOS and Linux, and installing from GitHub have not been tried.
- `rapia_cts_create` worked, including the target check, on one system. If it does not work on another system, create the CTS in ADT and give the agent its number.
- With cookies, you must renew them yourself. Where one-time passcodes are used, you have to enter one again in the `rapia system login` window even if the browser is already logged in.
- Reading cookies from the clipboard works only on Windows. Elsewhere, pass a cookie file as an argument.
- Terminals that give standard input through a pipe, such as Git Bash's mintty, refuse terminal-only commands. Use PowerShell or Windows Terminal.
- Read-only and extra-option changes made in the terminal take effect after reconnecting.
- If the working folder is a network share (a path starting like `\\server\share`), the app folder tools refuse it. Keep the working folder on this PC's disk.

The full list is in [docs/limits.en.md](docs/limits.en.md).

## Planned

The following are plans and are not included yet.

- Object naming rules: rules for naming objects that the agent follows when creating new objects.
- Source templates: source templates for common kinds of development.

## Documentation

- [docs/commands.en.md](docs/commands.en.md): all terminal commands, PATH registration, logs, moving permissions, data locations
- [docs/cts.en.md](docs/cts.en.md): creating CTSs, owner, target, `$TMP`, package creation
- [docs/safety.en.md](docs/safety.en.md): all safeguards and what they cannot stop
- [docs/limits.en.md](docs/limits.en.md): all known limits
- [docs/workspace.en.md](docs/workspace.en.md): app folder location, README header, history file, subfolders, app folder tools, OpenWiki documents

## Development

Tests run with Node's built-in runner and work on Node 20. There are no runtime dependencies, so no `npm install` is needed.

```
npm test
```

Tests are in `test/`; the fake vsp and shared test helpers are in `test-support/`. Tests that touch the data folder run with `RAPIA_HOME` set to a temporary folder.

## License

- RAPIA is under the MIT license (see `LICENSE`).
- RAPIA does not include vsp. When you run the install, the vsp executable is downloaded from its author's GitHub releases (<https://github.com/oisee/vibing-steampunk>). vsp is under the MIT license, copyright Alice Vinogradova and contributors.
- RAPIA has no other runtime dependencies. `rapia doctor` only checks whether the optional tool openwiki (MIT, LangChain) is installed and whether a newer version exists; RAPIA does not otherwise include or call openwiki.
