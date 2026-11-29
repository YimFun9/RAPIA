// Texts of the work gate (src/work-gate.mjs; WORK_MSG there reads this area) and of the declare tools.
export default {
  appUndeclared: 'The app folder of this conversation is not set, so nothing was written to SAP. Find the app folder with rapia_app_find (if there is none, ask the user and create it with rapia_app_create) and set it with rapia_work_app. Work without a folder, with none in rapia_work_app, only when the user said to.',
  ctsUndeclared: 'The CTS of this work is not set, so nothing was written to SAP. Ask the user "Is there a CTS to use?". If there is, set the number you were given with rapia_work_cts. If not, take a description for a new CTS and create it with rapia_cts_create.',
  ctsMismatch: (given, declared) => `The CTS of this call (${given}) differs from the CTS set for this work (${declared}), so nothing was written to SAP. Call again with the CTS that is set. If another CTS is needed, ask the user first, and change it with rapia_work_cts only after the user said to.`,
  // otherTypes: the types this name is registered under when the call's type is not one of them.
  newName: (label, otherTypes = []) => `${label} is an object that does not exist yet, so nothing was written to SAP. For a new object, have the user confirm the name, then register the name and type with rapia_work_names. Do not register it yourself.`
    + (otherTypes.length ? ` This name is registered only as type ${otherTypes.join(', ')}. An object of another type must be confirmed and registered separately.` : ''),
  lookupFailed: (label, reason) => `Could not check whether ${label} already exists, so nothing was written to SAP (${reason}). Try again, or have the user confirm this name and register the name and type with rapia_work_names; then the write can go through.`,
  pending: (n) => `[RAPIA] When the work is done, record the history with rapia_app_history (${n} unrecorded writes).`,
  ctsAutoDeclared: (no) => `[RAPIA] The CTS of this work is set to ${no}.`,
  ctsKept: (declared, created) => `[RAPIA] CTS ${declared} is already set for this work, so it was not changed to the new CTS ${created}. To use the new CTS, ask the user, and change it with rapia_work_cts only after the user said to.`,
  nameUnknown: (tool) => `The name of the object ${tool} would create cannot be determined, so nothing was written to SAP. If a new object must be created with this tool, tell the user.`,
  ctsNotConnected: 'No system is connected. Connect with rapia_connect first.',
  ctsReadOnly: 'This system is read-only, so a CTS cannot be set.',
  ctsBad: 'transport must be a CTS number (for example ABCK900001) or "$TMP".',
  namesEmpty: 'Pass at least one new object the user confirmed in names, shaped as { name, type }.',
  entryBad: 'Each entry of names must be shaped as { name, type } with both name and type (for example { "name": "ZR_ORDER", "type": "DDLS" }). No name was registered.',
  typeBad: (v) => `This value cannot be used as an object type: ${JSON.stringify(String(v ?? ''))}. Use a type code of 4 letters or digits (CLAS class, INTF interface, DDLS CDS view, BDEF behavior definition, SRVD service definition, SRVB service binding, DDLX metadata extension, TABL table, PROG program, FUGR function group, FUNC function module, DEVC package). No name was registered.`,
  nameBad: (v) => `This value cannot be used as an object name: ${JSON.stringify(String(v ?? ''))}. Only upper-case letters, digits, underscores, slashes and $ are allowed, up to 40 characters. No name was registered.`,
  appBoth: 'none and folder cannot be passed together. For work without a folder pass only none: true; with an app folder pass only root and folder.',
  searchMissing: 'this vsp has no SearchObject tool',
  searchUnreadable: 'the search result could not be read',
  connectionLost: 'the connection was lost during the check',

  // Answers of the relay's declare tools (src/relay.mjs).
  appNone: 'This conversation will work without an app folder. Do this only when the user said to work without a folder.',
  appSet: (folder) => `The app folder of this conversation is set to ${folder}.`,
  ctsSet: (value) => `The CTS of this work is set to ${value}. Pass this value as transport to write tools.`,
  namesRegistered: (list) => `Registered new object names: ${list}`,
};
