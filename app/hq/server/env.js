// Secrets live in app/hq/.env (ignored by git, file mode 600). Never in the database, never in the repo.
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const REPO = path.resolve(ROOT, '..', '..');
export const DATA_DIR = path.join(ROOT, 'data');
const ENV_PATH = path.join(ROOT, '.env');

export function readEnv() {
  const out = {};
  if (!fs.existsSync(ENV_PATH)) return out;
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return out;
}

export function writeEnv(patch) {
  const cur = { ...readEnv(), ...patch };
  const lines = ['# HQ secrets. Ignored by git. Never paste these anywhere else.'];
  for (const [k, v] of Object.entries(cur)) if (v !== null && v !== undefined && v !== '') lines.push(`${k}=${v}`);
  fs.writeFileSync(ENV_PATH, lines.join('\n') + '\n', { mode: 0o600 });
}

export const env = (k, d) => readEnv()[k] ?? process.env[k] ?? d;
