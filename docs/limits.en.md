[한국어](limits.md) | **English**

# Known limits

This is the full list of limits that remain in RAPIA and behavior that has not been verified yet. A summary of the ones you meet most often is in "Limits to know" in the [README](../README.en.md). What the protections cannot stop (the agent, password storage, the vsp supply chain) is in "What the protections cannot stop" in [safety.en.md](safety.en.md).

> RAPIA's messages are quoted as they appear with the English setting (`rapia setup language en`).

## What has been verified on real systems

- So far, RAPIA has been verified on two real S/4HANA Cloud Public systems (one with SAML login, one cookie system with two-factor authentication), both on Windows. `basic` authentication, BAS, Eclipse, macOS and Linux, and the path of downloading and installing from GitHub have not been verified.
- It has never been observed that `--read-only` and `--disallowed-ops D` actually block a write or a delete. RAPIA's own refusal is the first layer.
- It has not been verified whether vsp reads a `.env` file in the working folder. The two safety-related values (`SAP_INSECURE`, `SAP_ENABLE_TRANSPORTS`) are set explicitly as environment variables, but whether other values can come in from `.env` is unknown.
- Installing and updating vsp (`rapia_vsp`) has not been verified on a real system yet.
- Ctrl+C handling in a real console and running from two terminals at the same time were not examined in the review.

## Login and passwords

- The actual error text for a wrong password, when it appears, and whether vsp retries by itself during one startup are unknown.
- A vsp startup failure counts as a login failure only when the connection-check query or standard error contains text that looks like a login rejection (401, Unauthorized, logon failed, login failed, invalid credentials, authentication failed, or a trace of the login page coming back), or when it ended with no output at all. If the actual text differs, or contains a network word such as `certificate`, `x509` or `dial tcp`, it is not counted as a login failure, and the 2-failure block does not work in that case.
- The phrases used to recognize a login rejection in a tool result (401, Unauthorized, logon failed and so on) have not been verified against a real vsp. In particular, a password becoming invalid in the middle of a session on a `basic` system has not been verified.
- For SAML sessions, the only real expiry signal observed so far is cookie expiry. Keeping a session open for a long time, and how it is kept alive or expires, has not been verified.
- A rare race in the 2-failure login block: when a login in one window succeeds, the failure record of that system is cleared completely, so in the narrow case where the password changes right after that, an attempt in progress in another window can combine with it and let a 3rd attempt go out. Also, when three windows connect to the same system at the same time, a reservation in progress is read as a failure, so the third window can briefly get the "Two logins failed in a row" notice.

## Cookies and browser login

- With cookie authentication, the user has to renew the cookie by hand (`rapia system cookie` or `rapia system login`). When the cookie has expired, RAPIA tells you when you connect or call a tool.
- `rapia system login` was verified only by running the same vsp function by hand on one real system (S/4HANA Cloud with two-factor authentication). The command itself has not been verified in several environments.
- Where a one-time passcode is used, a passcode is needed once more in this window even if you are already logged in in the browser.
- The browser profile folder keeps the logged-in state. A profile that no longer belongs to any registered system (the customer's last system was deleted, or the customer name was changed) is deleted when you run `rapia system login`, after `rapia system remove`, and after changing the customer with a terminal command. The relay server does not delete profiles.
- The cookies that `rapia system login` uses have no expiry time (session cookies). How vsp handles such cookies has not been verified separately.
- Reading from the clipboard works only on Windows; in other environments you pass the file as an argument. Even if you clear the clipboard, the value can remain in the Windows clipboard history (Win+V) if you have it turned on.
- In a connection to a cookie system, values in the cookie file are masked like passwords if they are 16 characters or longer, or if the name looks like a session or authentication cookie (session, sso, token, auth, saml, jwt) and the value is 8 characters or longer. Shorter values are not masked.

## CTS

- `$TMP` path: for a write sent without `transport`, it is unknown whether a vsp with `--transport-choice off` avoids picking a CTS (the vsp help says only that "SAP creates the request"). RAPIA adds a warning line when a CTS number appears in the result, but it cannot catch a registration whose result shows no number.
- vsp needs `--enable-transports` to create a CTS (verified by trying to create one on a normal connection). So `rapia_cts_create` creates it with a separate vsp that logs in briefly, and whether a CTS is actually created this way still has to be verified system by system.
- Finding the SAP user ID from the list of existing CTS on a SAML system (whether only the connected user's CTS come back) has not been verified on a real system either. If the owner is not narrowed down to one, RAPIA does not use it and asks the user.
- Finding the CTS target from the same list (the `target` value of the group per target), and whether vsp passes the `target` of a create request to SAP unchanged, have not been verified on a real system either. So RAPIA reads the created CTS back with `GetTransport` to confirm the target, but how the target is read from the `GetTransport` response (the `target` value) has not been verified on a real system either (if it cannot be read, it is shown as `could not be confirmed in SAP`).
- It has been verified on only one system that the `--user` given to the short vsp for creating a CTS on a SAML system does not affect login.
- It has not been verified whether vsp's `ListTransports` can return the CTS of other users too. So the owner and target that were found and saved are shown as a line in the result.
- While one call that creates a CTS runs, there is one vsp process that can change CTS (`--enable-transports`). Only RAPIA's own code reaches this process, and it sends just one fixed create call and then ends right away. Its login goes through the same 2-failure block record as other connections.

## Terminal and Windows

- In a terminal that gives standard input as a pipe (for example mintty in Git Bash), terminal-only commands are refused even when the user runs them directly. Use PowerShell or Windows Terminal.
- `rapia setup path` appends one folder to the end of the user PATH string, or removes only that folder entry, and leaves the other entries exactly as they were, including variable notation. Reading and writing the registry has not been verified on a real Windows account.
- The command files in `bin/` run `src/cli.mjs` with the full path of the Node that last ran RAPIA. If you move or change Node, they are rewritten the next time the plugin (relay server) or the `rapia` command runs.
- If the Node path contains non-ASCII characters such as Korean letters, `rapia.cmd` may not find Node in a console that uses an old code page (for example 949).
- Only the command files in the data folder's `bin/` call Node by its full path. `bin/rapia.cmd` inside the plugin folder still calls `node` by name.
- If you change systems in two terminals at the same time, a change in one (including a rollback) can overwrite the other's.

## Other

- Arbitrary code execution: `CallRFC`, `RunReport*` and `Execute*` are always refused, but `RunUnitTests` and `TraceExecution` are deliberately left open because RAP unit tests are part of everyday work. So the agent can write a test class (for example in `$TMP`) and run it. What that code can do is decided not by RAPIA but by the SAP system's authorizations and the ABAP Cloud restrictions.
- A connection uses the registration details as they were when it connected. If you turn on read-only or change the extra options in the terminal, it takes effect after you connect again.
- vsp's `GrepObjects` reads the source by appending `/source/main` to the URL, so it cannot read class includes (`/oo/classes/<name>/includes/...`, the CCIMP of a behavior pool and so on), and it answers "No matches found" (0 hits) for what it could not read (verified on a real system). So RAPIA refuses `GrepObjects` and `GrepObject` calls that pass a class include URL, on both the main connection and the secondary read, and points to the include setting of `GetSource`. vsp also answers 0 hits when it could not read the source from the class main URL (it leaves no error), so you must not conclude "it does not exist" from a 0-hit result alone. `GrepPackage(s)` searches only the main body of an object and does not find content inside class includes.
- In `rapia system add`, if you enter a single `-` for the login ID or the cookie file location, it is saved as that literal character (the only fields where it means "clear" are the customer, the SAP user ID and the CTS target).

The detailed record of the pre-checks is in [spikes/2026-11-vsp.md](spikes/2026-11-vsp.md) (in Korean).
