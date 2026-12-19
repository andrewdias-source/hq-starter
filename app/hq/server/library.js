// The content library = your own posts folder (hq.config.json ownPostsFolder, inside contentRoot).
// Every sub-folder is one post: images → carousel (or single post), a video → reel, caption.txt → caption.
import fs from 'node:fs';
import path from 'node:path';
import { db, getSetting, createItem, updateItem, log, listItems } from './db.js';
import { probe, isMedia } from './media.js';

const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

export function parseCaption(text) {
  // caption.txt files can hold several versions under ALL-CAPS headings. Take the first ("main") one.
  const lines = text.replace(/\r/g, '').split('\n');
  const isHead = (l) => {
    const core = l.replace(/\(.*?\)/g, '').trim(); // "INSTAGRAM CAPTION (main)" → "INSTAGRAM CAPTION"
    return core.length >= 3 && core.length < 60 && core === core.toUpperCase() && /[A-Z]{3}/.test(core) && !core.startsWith('#') && !/[.!?]$/.test(core);
  };
  const heads = lines.map((l, i) => (isHead(l) ? i : -1)).filter((i) => i >= 0);
  if (!heads.length) return text.trim();
  const start = heads[0] + 1;
  const end = heads[1] ?? lines.length;
  return lines.slice(start, end).join('\n').trim();
}

function titleFrom(folder) {
  return folder.replace(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s?\d{1,2}\s+/i, '').trim() || folder;
}

export async function folderToMedia(dir) {
  const files = fs.readdirSync(dir).filter((f) => isMedia(f) && !f.startsWith('.')).sort(natural);
  const media = [];
  for (const f of files) media.push(await probe(path.join(dir, f)));
  return media;
}

function guessKind(media) {
  if (media.some((m) => m.type === 'video')) return media.length > 1 ? 'carousel' : 'reel';
  return media.length > 1 ? 'carousel' : 'post';
}

// One scan at a time. The 5-minute timer, startup and `hq scan` all call this; a scan can take longer than the
// gap (it probes every file over Drive), and two overlapping scans each created a card for the same new folder
// (so a carousel could be imported twice). A call during a scan waits for it and then runs once more,
// so a folder added mid-scan is still picked up.
let running = null, again = false;
export function scanLibrary() {
  if (running) { again = true; return running; }
  running = (async () => {
    let r;
    do { again = false; r = await scanOnce(); } while (again);
    return r;
  })().finally(() => { running = null; });
  return running;
}

async function scanOnce() {
  const root = getSetting('library_dir');
  if (!root || !fs.existsSync(root)) return { root, ok: false, added: 0, updated: 0 };
  const known = new Map(listItems().filter((i) => i.source_dir).map((i) => [i.source_dir, i]));
  let added = 0, updated = 0;
  for (const name of fs.readdirSync(root).sort(natural)) {
    const dir = path.join(root, name);
    if (name.startsWith('.') || name.startsWith('_') || !fs.statSync(dir).isDirectory()) continue;
    const media = await folderToMedia(dir);
    const capFile = ['caption.txt', 'caption.md', 'Caption.txt'].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
    const caption = capFile ? parseCaption(fs.readFileSync(capFile, 'utf8')) : '';
    const existing = known.get(dir);
    if (!existing) {
      if (!media.length && !caption) continue;
      // Belt and braces: never two cards for one folder, even if something else imported it since this scan began.
      if (db.prepare('SELECT 1 FROM items WHERE source_dir = ?').get(dir)) continue;
      const item = createItem({
        title: titleFrom(name), kind: guessKind(media), stage: media.length ? 'review' : 'produce',
        caption, media, source_dir: dir, created_by: 'claude', sort: fs.statSync(dir).mtimeMs,
      });
      log('system', 'imported', `Found “${item.title}” in Drive`, item.id, { count: media.length });
      added++;
    } else if (!['publishing', 'published'].includes(existing.stage)) {
      // Compare as a set, so a slide order the owner set in the HQ survives a rescan.
      const sig = (ms) => ms.map((m) => m.path + m.mtime).sort().join('|');
      const patch = {};
      if (sig(media) !== sig(existing.media)) {
        const pos = new Map(existing.media.map((m, i) => [m.path, i]));
        patch.media = media.sort((a, b) => (pos.get(a.path) ?? 999) - (pos.get(b.path) ?? 999));
      }
      if (caption && !existing.caption) patch.caption = caption;
      if (Object.keys(patch).length) {
        updateItem(existing.id, patch);
        log('system', 'updated', `Drive files changed for “${existing.title}”`, existing.id);
        updated++;
      }
    }
  }
  db.prepare("INSERT INTO settings(key,value) VALUES('library_scanned_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(JSON.stringify(new Date().toISOString()));
  return { root, ok: true, added, updated };
}
