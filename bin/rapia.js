#!/usr/bin/env node

import { init } from "../src/init.js";
import { doctor } from "../src/doctor.js";
import { parseArgs, printHelp } from "../src/cli.js";

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));

  if (!command || options.help) {
    printHelp();
    return;
  }

  if (command === "init") {
    await init(options);
    return;
  }

  if (command === "doctor") {
    await doctor(options);
    return;
  }

  console.error(`Unknown command: ${command}`);
  printHelp();
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exitCode = 1;
});
