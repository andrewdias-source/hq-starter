// Instagram only accepts media from a public URL (no file upload with Instagram Login).
// So for each publish we put the prepared files on a tiny Cloudflare Worker (static assets) under a random,
// unguessable folder, Instagram fetches them, and we take them down right after.
// Uses the wrangler login already on this Mac. Limit: 25 MB per file (media.js re-encodes video to fit).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { DATA_DIR } from './env.js';
import { getSetting, setSetting } from './db.js';
import { CONFIG } from './config.js';

const HOST_DIR = path.join(DATA_DIR, 'host');
const PUBLIC = path.join(HOST_DIR, 'public');
const WORKER = `${CONFIG.appId.replace(/[^a-z0-9]/g, '') || 'hq'}-media`; // one Worker per HQ, named after hq.config.json appId

function ensureProject() {
  fs.mkdirSync(PUBLIC, { recursive: true });
  fs.writeFileSync(path.join(HOST_DIR, 'wrangler.jsonc'), JSON.stringify({
    name: WORKER, compatibility_date: '2026-11-01', workers_dev: true,
    assets: { directory: './public', not_found_handling: 'none' },
  }, null, 2));
  fs.writeFileSync(path.join(PUBLIC, 'index.html'), '<!doctype html><title>.</title>');
  fs.writeFileSync(path.join(PUBLIC, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
}

let deploying = Promise.resolve();
function deploy() {
  // Serialise deploys; each one ships the current contents of public/.
  deploying = deploying.catch(() => {}).then(() => new Promise((resolve, reject) => {
    const PATH = `/usr/local/bin:/opt/homebrew/bin:${process.env.PATH}`;
    const p = spawn('npx', ['--yes', 'wrangler@4', 'deploy'], { cwd: HOST_DIR, env: { ...process.env, PATH, CI: '1' } });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => {
      const url = out.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i)?.[0];
      if (code === 0) {
        if (url) setSetting('media_host_url', url);
        setSetting('media_host_ok', new Date().toISOString());
        resolve(url || getSetting('media_host_url'));
      } else {
        setSetting('media_host_error', out.slice(-600));
        reject(new Error('Cloudflare upload failed. Is wrangler signed in? ' + out.slice(-300)));
      }
    });
  }));
  return deploying;
}

async function waitLive(url, ms = 90e3) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 2500));
  }
  throw new Error('Media link did not come online in time');
}

// files: [{ local, ext }]  →  { token, urls }
export async function host(files) {
  ensureProject();
  const token = crypto.randomBytes(16).toString('hex');
  const dir = path.join(PUBLIC, token);
  fs.mkdirSync(dir);
  files.forEach((f, i) => fs.copyFileSync(f.local, path.join(dir, `${i + 1}.${f.ext}`)));
  const base = await deploy();
  const urls = files.map((f, i) => `${base}/${token}/${i + 1}.${f.ext}`);
  await Promise.all(urls.map((u) => waitLive(u)));
  return { token, urls };
}

export async function unhost(token) {
  if (!token) return;
  fs.rmSync(path.join(PUBLIC, token), { recursive: true, force: true });
  await deploy().catch(() => {});
}

export async function hostStatus() {
  return { url: getSetting('media_host_url') || null, lastOk: getSetting('media_host_ok') || null, error: getSetting('media_host_error') || null };
}
