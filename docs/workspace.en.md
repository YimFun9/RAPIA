[한국어](workspace.md) | **English**

# Working folder (app folder)

For each program, an app folder is kept under `Dev` in the working folder, and the request material, the work results and the change history are gathered there. Following the workspace skill (`/rapia:workspace`), the agent does this without being asked each time. When a request about a specific SAP program arrives, it first finds and reads that app folder, and when the work is done it brings the README up to date and records the work in the history. For a short lookup that needs no record, the agent proceeds without a folder if the user wants that.

> RAPIA's messages are quoted as they appear with the English setting (`rapia setup language en`).

## 1. Folder location

- The root of the app folders is `<working folder>/Dev`. The working folder is the folder Claude Code was opened in, and the agent passes it to the tools as an absolute path (`root`). The `Dev` folder is created when the first app folder is created.
- An app folder is `Dev/<customer>-<app name>` (for example `Dev/ACME-SalesSettlement`).
  - `<customer>` is the customer of the system being worked on (`customer` in the registration). If it is empty, the agent asks the user.
  - `<app name>` is asked of the user when the folder is created. The agent does not make it up.
- Existing folders are never moved or renamed.
- `Dev/Openwiki` is not an app folder. It holds each customer's OpenWiki documents in `Dev/Openwiki/<customer>/openwiki` (see "OpenWiki documents" below). `rapia_app_find` does not show this folder as an app folder, and the other app folder tools (`rapia_work_app`, `rapia_app_history`, `rapia_app_file`) refuse it with `Dev/Openwiki holds the OpenWiki documents, so it cannot be used as an app folder.` (They refuse it even when a link with another name points to `Dev/Openwiki`.)
- The three app folder tools never change or shorten existing content (they only create new files and append entries to the history). The agent updates an app folder's README with its normal file tools; it may correct what is written but does not delete sections the user wrote. `rapia_app_file`, which moves verification data files, moves one file into `data` and gives it a name; it does not change the file's content and does not overwrite anything (see "Verification data file names" below).
- The working folder must be on this PC's disk. A network share (a path starting with two backslashes such as `\\server\share`, or a drive mapped to such a place) is refused: `A network share cannot be used as the working folder.`

## 2. README header

A README that RAPIA creates starts with the following header. This header links the folder to the program.

```
# <app name>

- Customer: <customer>
- Program ID: <IDs>
- Package: <package>
- History file: HISTORY.md
```

- `Program ID` can list several IDs separated by commas, and `Package` may be empty. `History file` is the name of the history file used in that folder.
- For a new development that has no program ID yet, the `- Program ID:` line is created empty. Once the ID is decided, the agent fills in that one line.
- After the header come the empty sections `## Purpose`, `## Object structure`, `## Key filters and fields` and `## How to use`.
- What links a folder to a program is only the `- Program ID:` line within the first 40 lines of the README. RAPIA reads the labels in both languages: the Korean header labels (`- 고객사:`, `- 프로그램 ID:`, `- 패키지:`, `- 이력 파일:`) are recognized as well as the English ones.
- If a word shaped like a program ID appears elsewhere (in the first 40 lines), that folder is only a "link not confirmed" candidate. The shape is `Z` or `Y`, 2 to 4 letters, 3 to 5 digits, optionally followed by letters or `_` (case ignored, for example `ZSD0100`). If the ID being looked for starts with `Z`, `Y` or `/`, a folder whose README contains that ID as a whole word is also a candidate (for example `ZCL_SD_ORDER`). READMEs often mention programs that were consulted or copied from, so the user chooses among the candidates.
- RAPIA does not fix a README that has no header by itself. The agent asks whether to add the header, and adds it at the top only if the user agrees.

## 3. History file

- A new folder gets a `HISTORY.md` that starts with `# Change history` and a line explaining the entry format.
- If an existing folder already has `HISTORY.md`, `변경이력.md` or `CHANGELOG.md` (the first one found in this order, case ignored), that file is the history file and entries are appended to it. A second history file is not created.
- Entries are only appended at the bottom, never inserted or edited. The format is as follows.

```
## <YYYY-MM-DD> <one-line title>

- What: <what was changed>
- Why: <reason>
- CTS: <number or none>
- Objects: <names>
```

- The line-break style of the existing file (CRLF or LF) is followed, and if the file does not end with a line break, one is added first. Nothing else in the file is changed. Line breaks inside values are turned into spaces so that one entry stays in one block.
- An existing history file must be UTF-8 (a UTF-8 BOM is fine). Nothing is appended to a file saved as UTF-16 or an old code page (for example CP949); the reply is `The history file is not UTF-8, so nothing was added: <file>. Save it as UTF-8 and try again.`
- Nothing is written to a history file that is hard-linked to another place: `The history file is hard-linked to another place, so nothing was written: <file>`
- No entry is left for a question that only read. Existing documents whose nature differs from a history, such as `DevIssues.md`, are left alone.

## 4. Subfolders

| Subfolder | What goes in | Other names used as they are if they already exist |
| --- | --- | --- |
| `mail` | Request mails, reply drafts | `Mail` |
| `spec` | Consultant specs, requirement material | |
| `design` | Design documents, improvement plans | `plan`, `refactoring` |
| `source` | Backend source dumps, exports | `export-raw`, `import-ready`, `src` |
| `frontend` | Screen sources, service metadata | |
| `data` | Verification data, query results | `QA 검증데이터` (Korean for "QA verification data") |
| `notes` | Problem-solving records, guides, reference material | `troubleshooting`, `guide`, `reference` |

- A subfolder is created only when a file is put into it; no empty folders are created.
- If a folder with another name for the same purpose already exists (case ignored), that folder is used and no second one is created.
- Directly under the app folder, only the README and the history file are kept.
- Passwords, cookies and session values are never put into any file.

## 5. App folder tools

These are the three tools of the relay server (`rapia_app_find`, `rapia_app_create`, `rapia_app_history`), `rapia_app_file`, which moves verification data files (see "Verification data file names" below), and `rapia_work_app`, which sets the working app folder (section 6). They work without a SAP connection and do not touch SAP.

Every tool takes `root` (the absolute path of the working folder), and refuses with `root must be an absolute path of a working folder, and that folder must exist.` if it is not an absolute path or the folder does not exist. A `root` that is a network share is refused before any file is opened. Every path that is read or written must be inside `<root>/Dev` even after links (symbolic links and junctions) are followed. The following are refused: `..`, absolute paths, drive letters, Windows reserved names (`CON`, `NUL`, `COM1` and so on), a trailing dot or space, characters Windows forbids in file names (`< > : " / \ | ? *`), and control and format characters (zero-width characters, text direction marks and others that make a name look like another name). Names are normalized to NFC and compared without regard to case. It is refused even when the `Dev` folder itself is a link pointing elsewhere. A hard link cannot be recognized from its path, so it is checked, by link count, only when writing to a history file (it is not checked when reading a README).

### `rapia_app_find { root, query }`

- Finds app folders by program ID or part of a folder name, and shows all of them if `query` is empty.
- For each folder it shows the path (relative to the working folder, for example `Dev/ACME-SalesSettlement`), the customer, the program IDs, the history file name, whether there is a README, and the subfolders that exist.
- The result shows only the groups that exist, in this order.
  - `<n> app folder(s)`: folders linked by the header
  - Candidates: folders whose README only mentions the ID. When searching by program ID this is `<n> folder(s) whose README mentions this ID (link not confirmed)`, otherwise `<n> folder(s) whose README mentions a program ID (link not confirmed)` (together with the IDs that appear).
  - `<n> folder(s) whose program is unknown`: folders with neither a header nor a word shaped like an ID
- When searching by program ID, every folder that is in neither of the two groups above and is not linked by the header is shown in this group by name only (up to 30; if there are more, `and <n> more`). A folder whose README mentions only other ID-shaped words (for example a table name) is also included here. This is so that the user can pick a folder that looks right.
- For each folder in the `app folder(s)` group, if directly under the folder or inside a `data` folder (case ignored) there is a file with a verification data extension (`.xlsx .xls .xlsm .csv .tsv`) that is not in the `[customer]-environment-content-date` format, its name is shown under `Verification data files not following the name format:` (up to 20; if there are more, `and <n> more`). If there is none, this line is not added.
- Only folder names and the first 40 lines of each README are read. Folders whose names start with a dot and link folders pointing outside `Dev` are skipped.
- If there is no `Dev` folder, the reply is `There are no app folders yet.`

### `rapia_app_create { root, customer, name, programIds, package? }`

- Creates `Dev/<customer>-<name>` and puts in the README of section 2 and the `HISTORY.md` of section 3. Nothing else is created.
- `programIds` may be an empty list (a new development that has no ID yet).
- It refuses if a folder with the same name exists (NFC, case ignored).
- It refuses if a folder of the same customer (the `Customer` in the README header, ignoring surrounding spaces and case) is already linked by its header to one of the program IDs: `A folder of the same customer is already linked to this program: <folder>`
- Linked folders of other customers, and folders whose README only mentions the ID, are not blocked; they are shown in the result under `Note: other folders that mention this ID`.
- New files are created exclusively (failing if the file already exists), and if anything is in that place, nothing is replaced and the call fails. If it fails after creating, only the files this call created are deleted.
- It returns the path of the created folder (relative to the working folder).

### `rapia_app_history { root, folder, date?, title, what, why, transport?, objects? }`

- Appends one entry in the format of section 3 to that folder's history file. `HISTORY.md` is created only when there is no history file.
- `folder` is a path returned by another tool (for example `Dev/ACME-SalesSettlement`). If `date` is not given, it is today's date.
- It refuses if `title`, `what` or `why` is empty. If `transport` is missing it writes `CTS: none`, and if `objects` is missing it writes `Objects: none`.
- Existing lines are not changed. The file is opened only in append mode. Files that are not UTF-8 and files that are hard-linked are refused (section 3).
- An entry is written in the language of the existing history file (a Korean file gets Korean labels such as `- 무엇을:`); a new file uses the display language.

### Log

Each call (including `rapia_app_file`) is left in the event log as one `app_folder` event. Only the tool name, whether it succeeded and the folder name (for find, the number found) are kept; file content and entry content are not kept.

## OpenWiki documents

If a customer's source is pulled into `Dev/Openwiki/<customer>/` with abapGit in Eclipse ADT and documented with OpenWiki (<https://github.com/langchain-ai/openwiki>), the documents appear in `Dev/Openwiki/<customer>/openwiki`. There is one repository and one wiki per customer. The three folder names (`Openwiki`, the customer, `openwiki`) are looked up without regard to case.

For a question about a program, the agent reads these documents after the app folder and answers from them, and queries SAP only when the documents lack it or are not enough. Data checks and the source check before writing are done in SAP (the `OpenWiki 문서 참조` section of the workspace skill, which is written in Korean).

### `rapia_wiki_find { root, customer, query }`

- If `customer` is missing, the customer of the connected system is used. If both are missing, it answers with an error that says to ask for the customer. If a customer different from the connected system's customer is given, a note line is added at the top of the result.
- If the wiki folder does not exist, the reply is `There is no wiki for customer <customer> (Dev/Openwiki/<customer>/openwiki). Look it up in SAP.` (not an error). If the customer folder does not exist, a `Customer folders found: ...` line names the folders that actually exist (to help find a setup mistake where the registered customer name and the folder name differ). This line lists only real folders, sorted by name, up to 30 (`and N more` beyond that), and is not added when there is no folder at all. If the customer folder is a broken link or not a folder, the reply is `The customer folder (<path>) is not a folder or is a broken link. Tell the user.`; if the customer folder exists but has no `openwiki` folder, it says that there are no documents yet.
- The `Openwiki`, customer and `openwiki` folders must be real folders in place, not links. If one of them is a link pointing outside `Dev`, it is refused with `The wiki folder (<path>) is a link pointing outside Dev, so it was not read. ...`, and if it is a link pointing to another place inside `Dev` (another customer's folder, a repository kept elsewhere), with `The wiki folder (<path>) is a link pointing to another place, so it was not read. ...` (an error). This is so that one customer's wiki is never read as another's.
- A non-string value for `customer` or `query` is refused.
- Result: the wiki path, the start page (`quickstart.md` directly under the `openwiki` folder, or `index.md` if there is none; it is found regardless of the entry limit), the last update date (`.last-update.json`, or `log.md` if there is none, or the modification date of the most recent page if there is none of those), and the pages containing `query`, most matching lines first, up to 10 (one first matching line per page).
- `query` is compared line by line as a case-insensitive substring. If it is empty, only the location is given.
- Only `.md` files under `openwiki` are searched. Files and folders whose names start with a dot are skipped. Files and folders that point outside the wiki folder after links are followed are skipped (links leading to another customer's wiki are not followed either). The same folder is visited only once (so it ends even if links form a loop).
- Limits: leaving out names that start with a dot, only the first 2000 entries (files and folders together) are looked at, pages over 1 MiB are not searched, and the total amount searched in one call is at most 64 MiB. When a limit is hit, these lines are added to the result: `Note: there are many files, so only the first 2000 entries were looked at.`, `Note: <N> page(s) over 1 MiB were not searched: <paths>` (up to 5 paths; `and N more` beyond that), `Note: a lot was read already, so <N> page(s) were not searched.` The agent can read a large page directly with a file tool.
- The last line is guidance: when there are related pages, to read the pages and answer; when there is no query, to read the start page first (or, if there is no start page, to look through the pages of the wiki folder). When there are no related pages, the result ends with a line saying so. An unexpected error is answered with `Reading the wiki failed (<code>).`
- It only reads files and needs no SAP connection. RAPIA does not run OpenWiki or change the wiki.
- The event log keeps one `wiki` event with only the tool name, whether it succeeded and the number of pages found. The query and page content are not kept.

## Verification data file names

A verification data file put into `data` (a spreadsheet exported from a screen, a query result and so on) is named `[customer]-environment-content-date.extension` (for example `[ACME]-QA-Plant 1000 material A100-2026-11-23.xlsx`). The environment is one of `DEV`, `QA` and `PRD`, and the date is the day the data was pulled.

- For a file the user has put in the app folder, the agent asks which environment and what data it is, shows the new name, and once the user confirms moves it into `data` with `rapia_app_file`, which renames it at the same time. It does not guess the environment or the content. It does not move the file with its normal file tools or a shell.
- When the agent saves a query result, it names it in the same format using the connected system's customer and environment.
- If the same name exists, ` (2)` is added and nothing is overwritten. This rule is not applied to other files such as mails, specs and design documents.

### `rapia_app_file { root, folder, source, env, content, date?, customer? }`

- Moves `source` (the absolute path of the file to move) to `<folder>/data/[<customer>]-<ENV>-<content>-<date><extension>`. The result is one line, `original name -> new path`.
- `source` must be a regular file on this PC's disk. A network share path, a file that is a link, and a folder are refused. A path that goes through a link (junction) or a short name (8.3) is refused with the real path in the message, so call again with that real path. Files inside the RAPIA data folder (`RAPIA_HOME`, default `~/.rapia`: system list, cookies, settings) and the vsp folder (`~/.vsp`) are refused, compared by real path (case ignored on Windows). Only the extensions `.xlsx .xls .xlsm .csv .tsv` are accepted (case ignored), and the original spelling is kept.
- `env` is dev, qa or prd (case ignored) and goes into the name in capitals. `content` must not be empty, cannot contain `\ / : * ? " < >`, `|` or control characters, and cannot start or end with a dot or space (at most 80 characters). `date` is a real date `YYYY-MM-DD`, and is today if not given.
- The customer is the value of `- Customer:` in that folder's README header (first 40 lines). `customer` is needed only when the header lacks it or it is empty; if both are present, the header wins. The customer also cannot contain `[` or `]`.
- If a `data` folder exists (case ignored) it is used; if not, `data` is created.
- The new name is reserved first by exclusive creation, so if the same name exists ` (2)`, ` (3)` is added and nothing is overwritten. The move is done as a rename; if the rename is not possible because the drive differs, the file is copied onto the reserved file, the size is checked, and then the original is deleted. On failure the original is left as it is and the reserved file is deleted. If the copy and the size check succeed but the original cannot be deleted (for example another program has it open), the copy is kept and the second line of the result says `Could not delete the original file`.

## 6. Setting the working app folder: `rapia_work_app { root, folder }` or `{ none: true }`

SAP write tools are refused until this conversation's app folder is set ("Work gate" in [safety.en.md](safety.en.md)). The agent finds or creates an app folder and then sets it with `rapia_work_app`. `folder` goes through the same check as `rapia_app_history` (an existing folder directly under `<root>/Dev`). A successful `rapia_app_create` does not set it automatically. `none: true` is used only when the user said to work without a folder. Calling it again changes the setting.

After the app folder is set, each successful write carries the line `[RAPIA] When the work is done, record the history with rapia_app_history (N unrecorded writes).` in its result, and recording in that folder with `rapia_app_history` returns the number to 0.
