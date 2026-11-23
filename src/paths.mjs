import os from 'node:os';
import path from 'node:path';

/** User data folder: RAPIA_HOME if set, otherwise ~/.rapia. */
export function rapiaHome(env = process.env) {
  return env.RAPIA_HOME || path.join(os.homedir(), '.rapia');
}

/** Path inside the data folder. RAPIA_HOME is read at call time. */
export function dataPath(...segments) {
  return path.join(rapiaHome(), ...segments);
}
