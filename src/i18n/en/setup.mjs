// Texts of the helper modules: prompts, settings file, PATH shim, clipboard and password storage.
export default {
  aborted: 'Cancelled',
  badFile: (file) => `The format of ${file} is not valid.`,
  badSettings: (file) => `The format of the settings file (settings.json) is not valid. Check the file: ${file}`,
  broadcastFailed: 'Could not announce the change.',
  pathReadFailed: 'Could not read the user PATH.',
  pathKindBad: 'The value type of the user PATH is not valid.',
  pathValueBad: 'The user PATH value is not valid.',
  pathWriteFailed: 'Could not write the user PATH.',
  clipboardReadFailed: 'Could not read the clipboard.',
  clipboardClearFailed: 'Could not clear the clipboard.',
  encryptFailed: 'Could not encrypt the password.',
  decryptFailed: 'Could not decrypt the stored password.',
  secretBad: 'The password value is not valid.',
  roundTripDiffers: 'The value read back is different',
};
