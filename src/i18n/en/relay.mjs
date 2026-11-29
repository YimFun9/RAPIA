// Texts of the relay's own tool answers (src/relay.mjs), its connections (src/primary.mjs, src/secondary.mjs,
// src/connection.mjs, src/vsp-launch.mjs, src/vsp-child.mjs, src/authguard.mjs), the rapia_vsp tool (src/vsp-tool.mjs)
// and the hint lines (src/hints.mjs).
export default {
  // The instructions of the initialize answer.
  instructions: 'RAPIA is a server that connects to one of the registered SAP systems and relays the ABAP tools of vsp. '
    + 'If no system is registered (rapia_systems says so), suggest that the user run /rapia:onboarding. '
    + 'Connect to another system (rapia_connect) or read another system as a secondary read (rapia_read_other) only when the user named that system directly. If you think it is needed, ask the user first. '
    + 'If a request is about a specific SAP program or app, first read its app folder under Dev/ of the working folder with the workspace skill. '
    + 'For questions about a program (structure, logic, relations, location), after the app folder find and read the customer\'s OpenWiki documents with rapia_wiki_find and answer from them. Look in SAP only when the wiki lacks it or is not enough, or when the user wants the current SAP state. Check data in SAP, not in the wiki. Before writing to SAP, read the source again from SAP, not from the wiki. '
    + 'Before writing to SAP, show the user the change plan and the new object names as the change skill says and get approval. Receiving a CTS is not approval to change. '
    + 'When you move a verification data file the user gave (Excel and so on) into the data folder of the app folder, do not keep its original name: as the workspace skill says, ask which environment and what data it is, have the user confirm a [customer]-environment-content-date name, and then move it. '
    + 'Before writing to SAP, set the app folder (rapia_work_app), the CTS (rapia_work_cts) and the new object names the user confirmed (rapia_work_names), and move verification data files with rapia_app_file. '
    + 'Answer the user in English. Where a skill gives a fixed Korean phrase, use its entry in the skill\'s "English phrases" table.',
  notConnected: 'No system is connected. List the systems with rapia_systems first, then connect with rapia_connect.',
  protectedNote: 'Address, SID, client, environment, authentication method, cookie file, read-only and extra options of an existing system can be changed only in a terminal.',
  authNote: 'In conversation a new system can only be registered with the saml or cookie method. Other authentication methods are not accepted, so saml was used. Register basic systems in a terminal with rapia system add.',
  unknownReason: 'unknown cause',
  errorWord: 'error',
  unset: 'not set',
  none: 'none',
  noConnection: 'not connected',

  // rapia_systems, rapia_status
  systemsCurrent: (name) => `Current: ${name}`,
  vspUnverified: 'not checked yet (check with rapia_vsp status)',
  vspNotInstalled: 'not installed',
  statusSystem: (name) => `Current system: ${name}`,
  statusCustomer: (customer) => `Customer: ${customer}`,
  statusEnv: (env) => `Environment: ${env}`,
  statusSidClient: (value) => `SID/client: ${value}`,
  readOnly: 'read-only',
  writable: 'writable',
  statusUnconfirmed: 'Terminal confirmation: not yet (registered in conversation, so read-only)',
  statusAuth: (auth) => `Authentication: ${auth}`,
  statusSapUser: (id) => `SAP user ID: ${id}`,
  statusTransportTarget: (target) => `CTS target: ${target}`,
  statusSoftwareComponent: (value) => `Software component: ${value}`,
  statusNoSystem: 'Current system: not connected',
  statusApp: (value) => `Work app folder: ${value}`,
  statusAppNone: 'no folder',
  statusCts: (value) => `Work CTS: ${value}`,
  statusNames: (value) => `Registered new object names: ${value}`,
  statusPending: (n) => `Unrecorded writes: ${n}`,
  statusVsp: (version) => `vsp version: ${version}`,
  statusCommand: (command) => `Terminal command: ${command}`,
  pathYes: 'PATH registered: yes',
  pathYesRestart: 'PATH registered: yes (takes effect when this program is restarted)',
  pathNo: (paste) => `PATH registered: no (in a terminal: ${paste})`,

  // rapia_system_save
  similarName: (name) => `A system with a similar name already exists: ${name}. Use a different name.`,
  saved: (name) => `Registered system ${name}.`,
  edited: (name, changed) => `Updated system ${name}: ${changed}`,
  unchanged: (name) => `Nothing changed in system ${name}.`,
  passwordNotTaken: 'Passwords are not accepted in conversation. The password you entered was not saved.',
  cookieHow: (n, note) => `Get the cookie in a terminal with rapia system cookie "${n}" or rapia system login "${n}".${note}`,
  passwordHow: (n, note) => `Register the password in a terminal with rapia system set-password "${n}".${note}`,
  cookieFileRemoved: 'The system was not registered.',
  cookieFileKept: 'The registration could not be undone. Check with rapia system list in a terminal.',
  cookieFileFailed: (code, tail) => `The cookie file could not be prepared (${code}). ${tail}`,

  // rapia_setup_status
  cookiePresent: 'cookie present',
  cookieAbsent: 'no cookie',
  passwordPresent: 'password registered',
  passwordAbsent: 'no password',
  setupVspInstalled: (version) => `vsp: installed (v${version})`,
  setupVspMissing: 'vsp: not installed',
  setupCommandOk: 'rapia command: can be used directly in a terminal',
  setupCommandNotOnPath: (full) => `rapia command: not on the PATH (full path: ${full})`,
  setupPathCommand: (paste) => `PATH registration command: ${paste}`,
  setupNoSystems: 'Registered systems: none',
  setupSystemCount: (n) => `Registered systems: ${n}`,
  setupUnconfirmed: ' · not yet confirmed',
  setupCurrent: (name) => `Current connection: ${name}`,

  // rapia_log, tool answers, errors
  logScopeBad: 'scope must be one of session, today, all.',
  logNone: 'No matching log entries.',
  wikiOtherCustomer: (connected, given) => `Note: this is the wiki of a customer (${given}) other than the connected system's customer (${connected}). Use it only if the user named this customer.`,
  methodUnsupported: (method) => `Method not supported: ${method}`,
  internalError: 'An internal error occurred in the relay server.',
  badJson: 'The JSON is not valid.',

  // connections
  connected: (name, sidClient, mode) => `${name} connected · ${sidClient} · ${mode}`,
  verboseOn: 'Detailed logging is on.',
  disconnected: 'Disconnected',
  secondaryStatus: (name, sidClient) => `Secondary connection: ${name} (${sidClient})`,
  vspExited: 'vsp has stopped.',
  vspExitedWithCode: (code) => `vsp has stopped (code ${code}).`,
  vspNoAnswer: (sec) => `vsp did not answer within ${sec} seconds.`,
  vspStartTimeout: 'vsp did not start within 30 seconds.',
  vspStartExit: 'vsp stopped while starting.',
  vspInitFailed: (why) => `vsp failed to initialize: ${why}`,
  vspError: 'vsp error',

  // src/connection.mjs, src/vsp-launch.mjs, src/authguard.mjs
  badRecord: (list, n, edit, note) => `The registration is not valid, so no connection was made: ${list}. Fix it in a terminal with rapia system readonly "${n}" on|off, rapia system options "${n}" --${edit} or rapia system add.${note}`,
  vspNotFound: 'vsp was not found.',
  addressChanged: (n, note) => `The address or login ID changed after registration. Register the password again in a terminal with rapia system set-password "${n}".${note}`,
  noPassword: (n, note) => `No password is registered. Register it in a terminal with rapia system set-password "${n}".${note}`,
  probeFailed: (text) => `The connection check query failed: ${text}`,
  launchReadOnlyCts: 'A CTS cannot be created on a read-only system',
  launchAuthBad: 'The authentication method is not valid',
  launchExtraFormat: 'The extra options have an invalid format',
  launchNoPassword: 'No password is registered',
  launchCookieMissing: (file) => `The cookie file was not found: ${file}`,
  authIdBad: 'The system ID has an invalid format.',
  authLockFailed: 'Could not lock the login failure record (state/auth-fail.json).',
  authFormatBad: 'The login failure record (state/auth-fail.json) has an invalid format.',

  // rapia_vsp
  vspBadAction: 'action must be one of status, install, update, rollback.',
  vspUserSpecified: 'RAPIA does not change a vsp that the user specified.',
  vspUserSpecifiedInstall: 'vsp is specified directly with RAPIA_VSP_PATH. Remove that setting, then install.',
  vspReconnect: 'The connection was closed. Connect again.',
  vspEnded: 'The session ended, so vsp was not changed.',
  vspAborted: 'The session ended, so the download was stopped.',
  vspNotice: (latest, current) => `A new vsp version v${latest} is available (current v${current}). To upgrade, say "update vsp".`,
  vspVersionUnknown: 'unknown version',
  vspStatusUnknown: 'vsp: could not be checked',
  vspLocation: (file) => `vsp location: ${file}`,
  vspVersionLine: (version) => `vsp version: v${version}`,
  vspKind: (userSpecified) => `Kind: ${userSpecified ? 'user-specified file (RAPIA_VSP_PATH)' : 'copy managed by RAPIA'}`,
  vspLatest: (latest, updateAvailable) => `Latest version: v${latest} (${updateAvailable ? 'update available' : 'up to date'})`,
  vspLatestUnknown: 'Latest version: could not be checked',
  vspKeptFailed: 'Kept previous version: could not be checked',
  vspKept: (kept) => `Kept previous version: ${kept === 'unknown' ? 'version not checked' : 'v' + kept}`,
  vspKeptNone: 'Kept previous version: none',
  vspDidInstall: (version) => `Installed vsp ${version}.`,
  vspDidUpdate: (from, to) => `Upgraded vsp from ${from} to ${to}.`,
  vspDidRollback: (from, to) => `Rolled vsp back from ${from} to ${to}.`,

  // src/hints.mjs
  hintEnableTransports: 'This vsp version cannot create a CTS. Ask the user to create it in ADT and tell you the number.',
  hintCorrNr: 'A CTS number is needed. Do not pick one yourself; ask the user which CTS to work on. A sub-task number may be needed instead of the request number.',
  hintCloudImport: 'On Cloud, create with WriteSource (mode: create) instead of ImportFromFile.',
  hintLocked: 'Another user or another session has locked this object. Try again after the lock is released.',
  hintWriteSourceMissing: 'If the object really exists, use EditSource instead of WriteSource (mode: update).',
  hintRunQuery: 'Put a line break after each column and each condition in the SQL, and replace long IN lists with a range condition.',
  hintNoAuth: 'The login account has no authorization. Do not invent another way; tell the user.',
  hintReadOnly: 'This system is registered as read-only. Do writes on the development system.',
};
