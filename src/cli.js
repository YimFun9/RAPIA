export function parseArgs(args) {
  if (args[0] === "--help" || args[0] === "-h") {
    return { command: undefined, options: { help: true } };
  }

  const [command, ...rest] = args;
  const options = {};

  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];

    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }

    if (!arg.startsWith("--")) {
      continue;
    }

    const [rawKey, inlineValue] = arg.slice(2).split("=", 2);
    const key = toCamelCase(rawKey);
    const next = rest[index + 1];

    if (inlineValue !== undefined) {
      options[key] = inlineValue;
    } else if (next && !next.startsWith("--")) {
      options[key] = next;
      index += 1;
    } else {
      options[key] = true;
    }
  }

  return { command, options };
}

export function printHelp() {
  console.log(`RAPIA - SAP RAP/UI5 fullstack vibe bootstrap

Usage:
  rapia init [--agent claude|codex|gemini|all] [--profile public-cloud] [--workspace .]
  rapia doctor [--workspace .]

Options:
  --vsp-path <path>       Existing vsp binary path
  --download-vsp          Download vsp into .sap-vibe/tools when missing
  --force                 Overwrite generated files
  --help                  Show this help
`);
}

function toCamelCase(value) {
  return value.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}
