import { writeFileSync } from 'node:fs';
import { ask, askHidden, markBusy } from '../../src/prompt.mjs';
const out = process.argv[2];
const io = { input: process.stdin, output: process.stdout };
const res = { tty: process.stdin.isTTY === true, steps: [] };
const save = () => writeFileSync(out, JSON.stringify(res));
save();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  res.steps.push(['q1', await ask('q1: ', io)]); save();
  await sleep(700); markBusy(io);
  res.steps.push(['q2', await ask('q2: ', io)]); save();
  res.steps.push(['pw', await askHidden('pw: ', io)]); save();
  res.steps.push(['q3', await ask('q3: ', io)]); save();
  res.steps.push(['q4', await ask('q4: ', io)]); save();
  res.done = true; save();
} catch (e) { res.error = String(e); save(); }
process.exit(0);
