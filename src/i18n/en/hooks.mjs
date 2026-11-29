// Questions of the consent hook (src/consent-hook.mjs).
export default {
  noSystem: '(no system)',
  connect: (label) => `[RAPIA] The agent wants to connect to the SAP system "${label}" or switch the connection. This system was not named with /rapia:connect in this message. Press Yes only if you allow it.`,
  readOther: (label, tool, why) => `[RAPIA] The agent wants to log in to another SAP system "${label}" with a read-only secondary connection and call ${tool || '(no tool)'}. Reason: ${why || '(the agent gave no reason)'}. If you allow it, this system will not be asked about again in this conversation.`,
  failed: '[RAPIA] The connection confirmation record could not be read, so you are asked to confirm. Press Yes only if you allow it.',
};
