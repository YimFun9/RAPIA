// Texts of rapia_cts_create (src/cts-create.mjs).
export default {
  timeoutNote: 'The CTS may have been created. Do not create it again; ask the user to check in ADT.',
  packageRequired: 'A package is required. Look up the package of the object to be changed with SearchObject and pass it as package.',
  ownerUnknown: 'The SAP user ID to use as the CTS owner is unknown. Ask the user for the SAP user ID (for example the owner shown in the Transport Organizer in ADT), save it with sapUser of rapia_system_save and try again.',
  ownerHint: (id) => `SAP did not accept the owner of the CTS task. Ask the user whether the registered SAP user ID (${id}) is right.`,
  targetUnknown: 'The CTS target is unknown. Ask the user for the CTS target (the name of the folder the request goes to in the Transport Organizer in ADT, for example /XXX_ATO/), save it with transportTarget of rapia_system_save and try again. To create a local request, pass local: true, and only when the user said so.',
  severalTargets: (list) => `Several targets appear in the user's existing CTS requests: ${list}`,
  severalOwners: (list) => `Several owners appear in the user's existing CTS requests: ${list}`,
  lookupFailed: (reason) => `The list of existing CTS requests (ListTransports) could not be read, so the CTS owner or target could not be determined: ${reason}`,
  ownerSaved: (id) => `Found CTS owner ${id} in the existing CTS requests and saved it. Tell the user if it is not their own ID.`,
  targetSaved: (value) => `Found CTS target ${value} in the existing CTS requests and saved it.`,
  noTarget: 'none (local request)',
  targetVerified: (shown) => `Target: ${shown} (confirmed in SAP)`,
  targetUnverified: (shown) => `Target: ${shown} (could not be confirmed in SAP)`,
  targetMismatch: (requested, actual) => `[RAPIA warning] The requested target (${requested}) differs from the actual target (${actual}). Do not use this CTS and tell the user right away.`,
};
