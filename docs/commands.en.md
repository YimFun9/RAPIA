[한국어](commands.md) | **English**

# Commands and settings

This document describes the `rapia` terminal command and the ways to connect from inside Claude Code in detail. If you are new to RAPIA, start with the [README](../README.en.md). CTS is covered in [cts.en.md](cts.en.md), the safeguards in [safety.en.md](safety.en.md), and the limits in [limits.en.md](limits.en.md).

> RAPIA's messages are quoted as they appear with the English setting (`rapia setup language en`).

## For developers who modify RAPIA: installing from a local folder

Instead of GitHub, you can add the folder of this repository, once downloaded, as a local marketplace and install the `rapia` plugin from it. The commands below come from the Claude Code documentation and have not actually been run yet.

In a terminal:

```
claude plugin marketplace add <path to this repository folder>
claude plugin install rapia@rapia
```

Inside a Claude Code session:

```
/plugin marketplace add <path to this repository folder>
/plugin install rapia@rapia
```

- The path is this repository folder, which contains `.claude-plugin/marketplace.json`.
- A relative path must start with `./` or `../`.
- The marketplace name and the plugin name are both `rapia`.
- `/plugin install` inside a session opens the plugin detail screen and lets you choose the install scope.
- If a skill such as `/rapia:connect` shows up when you type `/` after installing, it is installed.

## Terminal-only commands

You run the commands below yourself in your own terminal. A command that lifts a protection or changes passwords or settings does nothing when its input is not a real terminal (for example the Bash tool of Claude Code); it only answers "The user must run this command directly in a terminal."

This check only blocks feeding answers through a pipe or automated input. It is not a device that stops an agent that can use a shell (see "What the protections cannot stop" in [safety.en.md](safety.en.md)).

In a terminal whose standard input is a pipe (for example Git Bash), these commands are refused even when you run them yourself. Run them in PowerShell or Windows Terminal instead ([limits.en.md](limits.en.md)).

The commands marked "terminal-only" in the lists below are the ones meant here.

## First-time setup: `/rapia:onboarding`

If this is your first time, run `/rapia:onboarding` in Claude Code. The agent asks one question at a time and goes through the following. Steps that are already done are skipped, so you can stop partway and run it again.

1. Check the status: it calls `rapia_setup_status` (read-only, no arguments). The tool returns the following lines. It does not return passwords, cookie values or names, the contents of the cookie file, or login IDs.
   - `vsp: installed (v<version>)` (only when the vsp file exists) or `vsp: not installed`
   - `rapia command: can be used directly in a terminal` or `rapia command: not on the PATH (full path: <the start of the command to paste>)`
   - One more line, only when it is not on the PATH: `PATH registration command: <the setup path command starting with the full path>`. While it is not on the PATH, a command starting with `rapia` does not run, so the registration command is also shown in the full-path form that can be pasted as it is.
   - `Registered systems: none` or `Registered systems: <n>`, followed by one line per system: `<number>. <name> · <environment> · <auth method> · <ready state>` (a system not yet confirmed has ` · not yet confirmed` at the end). For saml and basic the ready state is `password registered` or `no password`; for cookie it is `cookie present` or `no cookie`, depending on whether the cookie file holds a login session cookie.
   - `Current connection: <name>` or `Current connection: none`
2. If vsp is missing, it asks whether to install it and installs it if you agree.
3. Registering a system: it asks in turn for the name, customer, environment, address, client, whether there is two-factor authentication (cookie if yes, saml if no) and, for saml, the login ID, then registers the system with `rapia_system_save`. It does not ask for the password, passcode or cookies.
4. Password or cookies: you run `rapia system set-password <number>`, or `rapia system cookie <number>` or `rapia system login <number>`, in your terminal.
5. You run `/rapia:list` and `/rapia:connect <number>` yourself, and the agent checks the connection with one read query.

For a system that does not exist yet, `rapia_system_save` accepts `saml` or `cookie` as `auth`. The cookie file of a cookie system is always created as an empty file at the default location RAPIA decides (`cookies/<id>.txt`, the same as when you leave it empty in `rapia system add`); the tool cannot set the cookie file location. `basic` is not accepted. For a system that already exists, the auth method, environment, SID, client, address, read-only flag, cookie file, extra options and the confirmation state cannot be changed through the tool, as before. A new name that matches an existing name except for Unicode normalization, letter case or spacing is refused with `A system with a similar name already exists: <existing name>. Use a different name.`

### Confirming a system registered in conversation

A system created with `rapia_system_save` is "not yet confirmed", and until it is confirmed it connects only as read-only, whatever its environment and read-only value. ` · read-only until confirmed in a terminal` is added to the end of the connection result, and while it is connected `rapia_status` shows the line `Terminal confirmation: not yet (registered in conversation, so read-only)`, the system line of `rapia_setup_status` ends with ` · not yet confirmed`, and the status column of `rapia system list` shows `unconfirmed`. A system created with `rapia system add`, and old registrations that have no confirmation value, count as confirmed. A new system created by `rapia system import` or `rapia system import-mcp` is made unconfirmed whatever the file says, and the command announces once: `A newly imported system becomes writable only after you confirm its address and environment while registering a password or cookies in the terminal.` The confirmation state of a system that already exists stays as it is. If you update an unconfirmed system with `rapia system add`, it says `This system is not confirmed yet. It is confirmed when you register a password or cookies.` and leaves it unconfirmed.

- `rapia system set-password`, `rapia system cookie` and `rapia system login` first show, for every system, the system, the address, `Client: <value>`, `System ID: <value or none>`, the environment (upper case), the auth method, and writable or read-only (the state after confirmation).
- For an unconfirmed system they then ask `This system was registered in the conversation. Are the address and environment correct? (type yes)`. If the answer is not yes, they say `Cancelled.` and save nothing. If it is yes, they save the password or cookies and then mark the system confirmed (if saving fails it stays unconfirmed). For a cookie system whose system ID is not registered, `rapia system cookie` and `rapia system login` first read the cookies (for login, after the browser login too) and show the same screen again; if the cookies contain a system ID, it is shown as `System ID: <SID> (read from the cookies)` before the question. Nothing is saved before the yes.
- For an unconfirmed system, `rapia system edit` shows the same content before the menu and asks the same question. If the answer is yes, the system becomes confirmed; otherwise it says `Not confirmed. Until it is confirmed it connects as read-only.` and goes on to the menu. A registration whose confirmation value is neither true nor false (broken by editing the file by hand) is refused when connecting, and that message names `rapia system edit "<name>"`. `rapia system edit` asks the same question in this case too and corrects the value to true on yes and to false otherwise.
- When a confirmed state of an existing system would change, `rapia system import` shows it like the other protection items and asks for a yes for each system.
- For a cookie system with an empty system ID, if the session cookie names received by `rapia system cookie` or `rapia system login` contain a system ID, it is saved (`Read the system ID from the cookies and saved it: <SID>`). A registered system ID is not changed.

When no system is registered, `rapia_systems` and `rapia_connect` answer `No systems are registered. If this is your first time, run /rapia:onboarding.`

## Connecting in Claude Code

Run `/rapia:list` in Claude Code to get the registered systems with their numbers (it only shows them and does not connect). Running `/rapia:connect 2` with such a number connects to that system right away without asking. You can also give the name (`/rapia:connect ACME QA`).

Running `/rapia:connect` without a number shows the list and asks for a number or name. Each line has the name, the masked user and whether it is read-only, and the last line shows the system that is connected now. When you pick a number or name, it connects and shows one line, "name connected · SID/client · read-only or writable".

A new session starts without a connection, and no system is connected automatically.

To switch to another system, just connect again. It drops the current connection and switches to the new system, and you do not need to reload Claude Code. If you change the read-only flag or the extra options in a terminal, the change reaches an already connected session after it connects again.

To read another system such as QA while connected to a development system, use `rapia_read_other`. It leaves the current connection as it is and calls one read tool over a read-only secondary connection. The only tools accepted are those whose names start with Get, Search, Grep, List, Find, Compare, Analyze, Check, UI5Get or UI5List, and SyntaxCheck, RunQuery, GitTypes and PrettyPrint.

## Registering a system: `rapia system add`

```
rapia system add
```

It first shows the list of registered systems (or "No systems are registered." if there are none), then asks in turn for:

1. Name
2. Customer
3. `Environment (development DEV / quality QA / production PRD)` (default `[DEV]`). Enter development, quality or production, or DEV, QA or PRD (case does not matter; the Korean words `개발`, `품질`, `운영` are accepted too). The screen shows DEV, QA or PRD. Any other value gets `Environment must be one of development (DEV), quality (QA) or production (PRD).` Item 3 of `rapia system edit` accepts the same values
4. Address
5. Client
6. System ID
7. Language
8. Auth method (saml, basic, cookie)
9. Login ID (for the cookie method, the cookie file location)
10. `SAP user ID (CTS owner, empty if unknown): `
11. `CTS target (e.g. /XXX_ATO/, empty if unknown): `

The password is asked for twice with hidden input. If the environment is not dev, the system is registered read-only. It does not ask for the software component. For the SAP user ID, the CTS target and the software component, see [cts.en.md](cts.en.md).

Input checks

- The name, environment, address, client (3 digits), system ID (3 letters or digits), language and auth method (accepted in any case and stored in lower case) are checked at the place where you type them.
- When one is wrong, it tells you why and asks the same item again (up to 3 times).
- A new name cannot be digits only and cannot contain `"` `` ` `` `$` `%` `;` `|` `&` `<` `>` or control characters (`The name has characters that are not allowed: <characters>`).
- An existing name is left as it is; in a guidance command that would contain such a name, `<name>` is written and ` (see the name in rapia system list)` is added.

Registering again with an existing name

- The same name updates the system. If the address or login ID changes, the password is entered again.
- It says `Updating the existing system "<name>". Leave an item empty to keep its current value.` and shows the current value in brackets at each question (the login ID masked). Leaving it empty keeps the current value.
- The questions for customer, SAP user ID and CTS target carry `(empty keeps it, - clears it)`, so a single `-` clears the value (`-` is not stored as a value).
- When the auth method changes from saml or basic to cookie, the stored password is deleted. When it changes away from cookie, the cookie file is not deleted and its location is shown.
- If you enter a name that differs only in case or spacing, it asks `A system with a similar name "<existing name>" exists. Register a new one? (type yes, or to update the existing system type its exact name) `. Yes registers a new one, typing the existing name exactly updates that system, and anything else cancels.

When it fails

- If the password cannot be saved, the registration is restored exactly as it was before the command.
- If even the restore fails, it says `Could not roll back. Some saved values may have changed, so check with rapia system edit "<name>".`

To change just one item, `rapia system edit "<name>"` is convenient (see "System commands" below).

### Importing an existing vsp setup

If you already use vsp, you can import from the existing `.mcp.json`.

```
rapia system import-mcp <path to .mcp.json>
```

- Imported systems are registered read-only.
- If a system that already existed was changed to read-only, it tells you in one line for each such system.
- A development system has to be released with `rapia system readonly "<name>" off` before it can be used.
- Passwords are not imported, so register them separately with `rapia system set-password "<name>"`.
- In an import (`import`, `import-mcp`), a new entry whose name has characters that are not allowed is reported as `<name>: the name has characters that are not allowed, so it is skipped.` and the rest is imported.

## Password storage

Passwords are not written in the conversation; you type them only in a terminal. The input does not appear on the screen.

- On Windows they are kept in storage protected by the operating system (DPAPI), elsewhere in a file with user-only permissions.
- The stored password is bound together with the address and login ID from when it was registered. If the address or login ID changes after registration, RAPIA does not connect until you register the password again.

## Installing vsp

When you do it yourself in a terminal, it asks for a yes before downloading.

```
rapia vsp install
```

You can also ask Claude Code to do it. In that case the agent calls `install` of `rapia_vsp`, and this tool downloads as soon as it is called. That the agent should ask the user first is only an instruction given to the agent; the tool does not ask.

vsp is downloaded from `oisee/vibing-steampunk` on GitHub and kept as a copy managed by RAPIA under the data folder. To use a file you downloaded yourself, set the environment variable `RAPIA_VSP_PATH` to its absolute path.

## Location of the `rapia` command and PATH registration

### The command files

Ask Claude Code to call `rapia_status` to get the full path of the terminal command.

- RAPIA places `rapia.cmd` (Windows) and `rapia` (elsewhere, with execute permission 755) under `bin/` in the data folder.
- When the relay server starts and every time you run the `rapia` command, they are adjusted to point at the plugin that is installed now. If the content is the same nothing is written; if it fails the command proceeds anyway and the log gets `shim_error`.

### PATH registration state

`rapia_status` reports this file as `Terminal command`, together with one of the following. `rapia doctor` judges it the same way.

- `PATH registered: yes`
- `PATH registered: yes (takes effect when this program is restarted)`: when it is not in the PATH of the current program but is in the user PATH in the registry (Windows)
- `PATH registered: no (in a terminal: & "<full path>" setup path)`

### Running by full path before registration

Before registration, the agent shows the command with its full path, and you can run the `rapia ...` examples in this document by replacing them with that full path.

- In PowerShell, a quoted path must be preceded by `& ` to run (without it there is a syntax error).
- In cmd, run it without the leading `& `.
- Shells on macOS and Linux do not need `& `.

### `rapia setup path`

To type just `rapia` anywhere, you run this once in a terminal (the agent does not run it).

```
& "<full path>" setup path
```

It shows the folder and asks `Add this folder to the user PATH? (type yes)`. On yes, on Windows it does the following.

1. It reads the user PATH in the registry (`Path` under `HKCU\Environment`) as it is, with variables unexpanded, together with its value type. If it cannot read the current value, it writes nothing.
2. Only when the folder is not already there, it appends `;<folder>` to the end and writes it back with the same value type. The comparison is made both with the entries as written and with the entries whose variables such as `%USERPROFILE%` are expanded, ignoring letter case and a trailing `\`.
3. After writing, it announces the settings change so that newly opened programs see the new value. This step can take about 20 seconds; it waits until it is done, with the display `Telling running programs` (the registration result is the same even if it fails).

PowerShell is started by the full path in the system folder. `setx` is not used (it truncates long values), and the system-wide PATH is not touched.

On other operating systems it does not edit shell profile files; it shows the one line to add (`export PATH="<folder>:$PATH"`) and where to add it (usually `~/.bashrc` or `~/.zshrc`). Open a new terminal after adding it.

When it ends on Windows, it announces:

```
Added.
- To use it right away in this terminal: $env:Path += ";<folder>"   (in cmd: set "PATH=%PATH%;<folder>")
- Otherwise open the terminal program again. A terminal inside an editor (Cursor, VS Code) needs the editor to be closed completely and started again.
```

This is because an already open terminal does not see the changed PATH, and a terminal inside an editor, even a new tab, inherits the environment from when the editor started.

If the step that tells running programs about the change fails, the registration stays and this line is shown in addition:

```
- Could not tell running programs about the change. If a newly opened terminal or a restarted editor still does not see it, sign out of Windows and sign in again.
```

`rapia setup path --remove` asks for the same confirmation, removes that folder from the user PATH and says `Removed. Terminals that are already open keep it.` Keys pressed while the registry is being read and written (for example an Enter pressed while waiting) are discarded and are not used as the answer to the next question.

### `rapia setup language`

It shows or sets the display language (Korean or English). Other SAP screens and what you type are not changed.

```
rapia setup language          # show the current language
rapia setup language kor      # Korean (ko)
rapia setup language en       # English (en)
```

It accepts `kor`, `ko`, `en` and `eng` (case-insensitive), and the language is Korean when it has not been set. Setting it leaves a `settings_changed` event in the log. In Claude Code, `rapia_ui_language` does the same. Tool descriptions change immediately, and the server instructions change after Claude Code is restarted.

### The registration offer on first run

The first time a terminal-only command is run in a real terminal, if the folder is not on the PATH, it asks once before running the command: `Add rapia to the PATH so you can use it anywhere? (type yes, or no to not be asked again)`

- Yes does the same as `setup path`.
- No means it is not asked again (the setting `pathOffer`).
- An empty answer means it asks again next time.
- If it is already in the user PATH in the registry (when only the current terminal was opened before the registration), it does not ask and records it as registered.
- It does not ask for read-only commands or for runs that are not in a real terminal.

## Progress display

For steps that can take time (adding and removing the PATH entry, checking, downloading and rolling back vsp, the `rapia doctor` checks, saving a password), after 0.3 seconds it shows an animated progress display on one line, such as `Checking...`, and clears it when done. When it is not a real terminal it prints only the name on one line, and keys pressed in the meantime are not used as the answer to the next question.

## Claude Code tool list

These are RAPIA's own tools. The ABAP tools of vsp follow this list after you connect.

| Tool | What it does |
| --- | --- |
| `rapia_systems` | The registered systems and the current connection |
| `rapia_connect` | Connect to a system or switch |
| `rapia_disconnect` | Drop the connection (including the secondary read connection) |
| `rapia_status` | Connection state, vsp version, terminal command location, work state (app folder, CTS, registered new object names, number of writes not yet recorded) |
| `rapia_system_save` | Register and edit systems (protection items excluded) |
| `rapia_log` | Show the event log |
| `rapia_cts_create` | Create a new CTS. The number it creates is set automatically as the CTS of that work (not set if SAP reports a different target) |
| `rapia_read_other` | Call one read tool on another system |
| `rapia_vsp` | Check, install, update and roll back vsp |
| `rapia_setup_status` | Show the first-time setup state |
| `rapia_ui_language` | Set the display language (`kor` or `en`) |
| `rapia_app_find` | Find an app folder |
| `rapia_wiki_find` | Find related pages in the customer's OpenWiki documents (`Dev/Openwiki/<customer>/openwiki`) |
| `rapia_app_create` | Create an app folder |
| `rapia_app_history` | Append one entry to the history file |
| `rapia_app_file { root, folder, source, env, content, date?, customer? }` | Move one verification data file into `data`, naming it `[customer]-environment-content-date` |
| `rapia_work_app { root, folder }` or `{ none: true }` | Set the work app folder of this conversation (without a folder, only when the user said so) |
| `rapia_work_cts { transport }` | Set the CTS of this work (a number or `$TMP`; needs a connected writable system) |
| `rapia_work_names { names: [{ name, type }] }` | Register the new objects the user confirmed, by name and type (additive). `type` is the 4-character type code (for example `DDLS`, `BDEF`, `CLAS`, `TABL`) |

The values set with `rapia_work_app`, `rapia_work_cts` and `rapia_work_names` are remembered only for this conversation (the relay server process). When you connect to another system or disconnect, the CTS and the registered names are cleared and the app folder stays. The rules by which write tools are refused because of these values are under "Work gate" in [safety.en.md](safety.en.md).

## Command list

The form is `rapia <command>`, and `rapia_status` gives the full path. Commands marked "terminal-only" run only in a real terminal.

### System commands

#### `rapia system list`

Shows the registered systems as a table.

- The columns are number, name, customer, environment, system (`SID/client`, or the client alone when there is no SID), auth, user (masked, `-` for the cookie method), write (`writable` or `read-only`) and status (`login blocked` when the login is blocked).
- Hangul counts as two cells when aligning columns, and no spaces are left at the end of a line.
- The list shown at the start when you run `rapia system add` and `rapia system edit` without arguments is the same table.
- `rapia_systems` and `/rapia:list` in Claude Code show numbered lines rather than this table.

#### `rapia system add`

Registers or updates a system. See "Registering a system: `rapia system add`" above. Terminal-only

#### `rapia system edit [number|name]`

Pick an item and change it, one at a time. Terminal-only

- Without an argument it shows the list and asks `System number or name to edit: `.
- The numbered menu (1 Name, 2 Customer, 3 Environment, 4 Address, 5 Client, 6 System ID, 7 SAP logon language, 8 Login id, 9 Password, 10 SAP user ID, 11 CTS target, 12 Software component, 13 Read-only) shows the current values (the login ID masked, the password as `(stored)` or `(none)`).
- It repeats `Item number to change (Enter to finish): ` until you enter nothing. A changed value is saved at once and reported in one line, `<item>: <old> -> <new value>`.
- If you change the address or login ID, the password is asked for again in the same step (leave it empty to leave it unchanged).
- For the address, client, system ID and read-only flag, it shows the old and new values and asks for a yes. When turning read-only off it also shows the address and environment.
- Changing the environment of a writable system to QA or PRD turns read-only on, and changing it to dev does not make it writable by itself; write access is turned on separately at item 13.
- Items 2 (customer), 6 (system ID, with a yes confirmation) and 10 to 12 are cleared with `-`; `-` in any other item gives `This item cannot be cleared.`
- If you change the address of a cookie system, the cookie file is emptied except for its first line.
- If the password cannot be saved, the system is restored exactly as before the change.
- The auth method and the cookie file are not changed here (to change the auth method, register again with `rapia system add`).
- Even if you rename a system, the password, its binding, the login failure record and the default cookie file are kept under an internal ID and so follow it.

#### `rapia system set-password <number|name>`

Registers the password with hidden input. Before receiving it, it shows the address, environment, auth method and whether the system is writable. Terminal-only

#### `rapia system cookie <number|name>`

Saves the cookies of a cookie-method system. Terminal-only

- Log in to that system in your browser, press Copy of the cookie extension, then run it; it reads from the clipboard (for example `rapia system cookie 1`).
- If you saved a file with the extension's Export, add the location of that file after it and it reads from the file (for example `rapia system cookie 1 "C:\Users\me\Downloads\cookies.txt"`).
- It keeps only the cookies of that system's address, and drops session cookies whose system ID or client differs from the registration (for example another client on the same server).
- It does not save when there is no login session cookie, or when there are session cookies carrying a system ID and client but none of them matches the registration.
- If it read the cookies from the clipboard, it empties the clipboard even when it does not save (it leaves the clipboard as it is only when there were no cookies on it). The screen shows only the cookie names and the count.
- If another system uses the same cookie file, it shows that name and overwrites only after you answer yes.

#### `rapia system login <number|name>`

Logs in to a cookie-method system in a browser window. Terminal-only

- When vsp opens a browser window (Edge first, Chrome if there is no Edge), you log in in that window (including two-factor authentication, up to 10 minutes). When it ends, RAPIA saves that session as the cookie file of this system.
- The system keeps connecting by the cookie method, so you can use it alternately with `rapia system cookie` on the same system.
- It uses a dedicated profile separate from your usual browser (the `browser/` folder, shared among the systems of the same customer), so you have to enter the ID and password in that window separately. If a login with that profile has succeeded before, it can finish without a window while that login remains.
- Only one login runs per profile; while one is running it answers `A browser login for this customer is already running. Run this again when it is done.` (a lock file older than 15 minutes is treated as belonging to a run that did not finish and is taken over).
- It does not save if the system ID and client of the logged-in session differ from the registration, or if the address you logged in to differs from the registered address.
- The files where vsp temporarily keeps the session (`~/.vsp/sso/`) and the configuration file for the run are deleted when it ends or the command is interrupted; if one cannot be deleted it tells you with `A file could not be deleted. Delete it yourself: <path>`.
- If another system uses the same cookie file, it asks for a yes.

#### `rapia system set-url <number|name> <https://...>`

Changes the address and registers the password again. Terminal-only

- If the password cannot be saved, the registration is restored exactly as before the command.
- For a cookie-method system, it empties the cookie file except for the first line and says `The address changed, so the saved cookies were cleared. Get them again with rapia system cookie or rapia system login.` The same applies when you change the address with `rapia system add` and `rapia system edit`.
- If another system uses the same cookie file, it says `The cookies of the other systems that use the same cookie file (<names>) were cleared too.`

#### Other system commands

- `rapia system readonly <number|name> on|off`: turn read-only on and off. Terminal-only
- `rapia system options <number|name> [-- <options...>]`: show and save the extra vsp options (empty after `--` clears them). Saving shows the current and new values and asks for a yes, and is terminal-only. The options you can use are `--allowed-packages <package>`, `--block-free-sql` and `--disallowed-ops <letters>`.
- `rapia system unblock <number|name>`: lift a login block. Terminal-only
- `rapia system remove <number|name>`: delete the system and its password. Terminal-only
- `rapia system export <file>`: export the system list (without passwords)
- `rapia system import <file>`: import an exported file (when the protection items, login ID or environment of an existing system change, it shows them item by item and asks for confirmation for each system). Terminal-only
- `rapia system import-mcp <path to .mcp.json>`: import system candidates from an existing `.mcp.json` (see "Importing an existing vsp setup" above). Terminal-only

### Permissions and tools

- `rapia permissions migrate <settings.json path> [--apply]`: copy the existing abap-adt permissions under the plugin name (`--apply` is terminal-only). See "Moving the permission allow list" below
- `rapia tools list`: the blocked state of the write tools
- `rapia tools unblock <tool name>`: unblock a blocked tool. For `CreatePackage` it asks `Package creation is blocked because vsp cannot send the transport layer. Have you confirmed that vsp is fixed? (type yes)`. Terminal-only
- `rapia tools block <tool name>`: block a tool again
- `rapia tools show-before-connect on|off`: choose whether the vsp tool list received last time is shown even before connecting (from the next session). For clients that do not refresh the tool list after connecting.

### vsp

- `rapia vsp status`: vsp location, version and the latest version
- `rapia vsp install`: download and install vsp. Terminal-only
- `rapia vsp update`: update vsp (the previous version is kept). Terminal-only
- `rapia vsp rollback`: go back to the kept previous version. Terminal-only

### Log and checks

- `rapia log [--today] [--all] [--errors] [--writes] [--system <name>] [--limit <number>]`: show the log (see "Log" below)
- `rapia log verbose on|off`: turn the detailed log on (terminal-only) and off
- `rapia doctor`: check the environment. It does not change system registrations, passwords or login records. For passwords it only looks at whether they exist and does not take them out. It may record the time of the latest vsp version check and the hash of the vsp file in `vsp/state.json`. The `PATH registration` item is shown as a note, not as a failure.

### Settings

- `rapia setup path [--remove]`: add the folder of the `rapia` command (`bin/` in the data folder) to the user PATH, or remove it. It changes things only after a yes (see "`rapia setup path`" above). Terminal-only

## Log

RAPIA records events, one line each, in a file per date.

- What is kept: time, session, event type (connection, disconnection, tool call, block, expiry, login refusal, system save and so on), system name, tool name, name of the target object (the first 200 characters), success or not, time taken, and response size.
- If vsp ends abruptly, the tail of its standard error (up to 2000 characters, after masking passwords) is kept.
- Source code, query results and passwords are not recorded.
- Logs are kept for 14 days, and date files older than that are deleted (14 days if the setting `logKeepDays` is less than 1 or not a number).

`rapia log` shows the last 50 lines.

| Option | Meaning |
| --- | --- |
| `--today` | Today only |
| `--all` | Everything, with no line limit |
| `--errors` | Errors only |
| `--writes` | Write tool calls only |
| `--system <name>` | That system only |
| `--limit <number>` | Number of lines |

If you turn on `rapia log verbose on`, the arguments of tool calls and the start of the responses are kept in the log, up to 2000 characters each. They can contain customer source and data, so turn it on only when needed and turn it off with `rapia log verbose off` when you are done.

## Moving the permission allow list

If you used to register vsp directly, the names in the tool allow list were `mcp__abap-adt__*`. Used as a plugin, the names become `mcp__plugin_rapia_sap__*`, so if you leave the old allow list as it is, a permission prompt appears on every tool call.

```
rapia permissions migrate <settings file>
```

This command only shows in advance the entries that would be added. If it looks right, run it in a terminal with `--apply`. It keeps the original as a `.bak` file and then adds the new names (existing entries are left as they are). You run this command yourself; the agent does not.

Note: if the old list has a wildcard such as `mcp__abap-adt__*`, after the move it becomes `mcp__plugin_rapia_sap__*`, and RAPIA's own tools (`rapia_vsp`, `rapia_cts_create`, `rapia_system_save` and so on) are allowed without asking too. If you do not want that, write the tool names one by one instead of the wildcard.

## Data location

The default is `~/.rapia`, and you can change it with the environment variable `RAPIA_HOME`.

| Name | Content |
| --- | --- |
| `systems.json` | Registered system information (without passwords) |
| `secrets/` | Protected passwords per system (bound together with the address and login ID from the time of registration) |
| `settings.json` | Settings (detailed log, log retention days, call timeout, secondary connection idle time, the list of unblocked tools, showing the tool list before connecting, and `pathOffer`, the answer to the PATH registration offer) |
| `bin/` | `rapia.cmd` and `rapia`, which run the terminal command of the plugin installed now |
| `logs/` | Log files per date |
| `state/` | The record of login failure counts and its lock file |
| `cache/` | The vsp tool list cache |
| `vsp/` | The vsp copy managed by RAPIA, the kept previous versions, and the version and SHA-256 record (`state.json`) |
| `cookies/` | The default cookie file location for cookie-method systems |
| `browser/` | The browser profile used by `rapia system login` (the logged-in state stays), and the lock file and configuration folder that exist only during a login |

Removing the plugin does not delete this folder. To get rid of the passwords and logs too, delete the folder yourself.
