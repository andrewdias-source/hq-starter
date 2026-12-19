// Local media: probing, thumbnails, and preparing files to Instagram's spec before upload.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { DATA_DIR } from './env.js';

const run = promisify(execFile);
const BIN = (name) => [path.join(process.env.HOME, '.local/bin', name), `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`]
  .find((p) => fs.existsSync(p)) || name;
const FFMPEG = BIN('ffmpeg');
const FFPROBE = BIN('ffprobe');

export const THUMB_DIR = path.join(DATA_DIR, 'thumbs');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PREP_DIR = path.join(DATA_DIR, 'prepared');
export const COVER_DIR = path.join(DATA_DIR, 'covers');
for (const d of [THUMB_DIR, UPLOAD_DIR, PREP_DIR, COVER_DIR]) fs.mkdirSync(d, { recursive: true });

export const IMAGE_EXT = /\.(jpe?g|png|heic|webp|tiff?)$/i;
export const VIDEO_EXT = /\.(mp4|mov|m4v)$/i;
export const isMedia = (f) => IMAGE_EXT.test(f) || VIDEO_EXT.test(f);

const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);

// Google Drive keeps files "dataless" (cloud-only) until something reads them; reading downloads the whole file.
// This Mac's disk is nearly full, so: never download a cloud-only video just for a thumbnail,
// and never download anything when free space is under 5 GB.
export function isDataless(p) {
  try { return execFileSync('stat', ['-f', '%Sf', p], { encoding: 'utf8' }).includes('dataless'); } catch { return false; }
}
export function freeGB() {
  try { const s = fs.statfsSync(process.env.HOME); return (s.bavail * s.bsize) / 1e9; } catch { return 99; }
}
export function mayRead(p, { video = VIDEO_EXT.test(p), size = 0 } = {}) {
  if (!isDataless(p)) return true;
  if (freeGB() < 5) return false;
  if (video) return false;
  return size < 15e6;
}

// Describe one file: { path, name, type, w, h, duration, size, thumb }
export async function probe(file, { force = false } = {}) {
  const st = fs.statSync(file);
  const type = VIDEO_EXT.test(file) ? 'video' : 'image';
  const m = { path: file, name: path.basename(file), type, size: st.size, mtime: st.mtimeMs };
  if (!force && !mayRead(file, { video: type === 'video', size: st.size })) { m.cloud = true; return m; }
  try {
    if (type === 'image') {
      const { stdout } = await run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file]);
      m.w = +stdout.match(/pixelWidth: (\d+)/)?.[1];
      m.h = +stdout.match(/pixelHeight: (\d+)/)?.[1];
    } else {
      const { stdout } = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]);
      const j = JSON.parse(stdout);
      const v = j.streams.find((s) => s.codec_type === 'video');
      const a = j.streams.find((s) => s.codec_type === 'audio');
      const rot = Math.abs(+(v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation || v?.tags?.rotate || 0));
      m.w = rot === 90 ? v?.height : v?.width;
      m.h = rot === 90 ? v?.width : v?.height;
      m.duration = +j.format.duration;
      m.vcodec = v?.codec_name;
      m.acodec = a?.codec_name || null;
    }
  } catch (e) {
    m.error = 'Could not read file';
  }
  m.thumb = await thumbnail(file, m);
  return m;
}

export async function thumbnail(file, m = {}) {
  const name = hash(file + (m.mtime || '')) + '.jpg';
  const out = path.join(THUMB_DIR, name);
  if (fs.existsSync(out)) return name;
  try {
    if (VIDEO_EXT.test(file)) {
      // The card's picture is the reel's opening frame, the very first frame, unless the owner picks one (1 s can land on the second shot of a fast cut).
      const at = 0;
      await run(FFMPEG, ['-y', '-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'scale=540:-2', '-q:v', '4', out]);
    } else {
      await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '78', '-Z', '720', file, '--out', out]);
    }
    return name;
  } catch {
    return null;
  }
}

// Make each file acceptable to Instagram. Returns local paths ready to host.
//  images: JPEG, sRGB, max 1440 wide, under 8 MB
//  video:  Instagram's API limits (Reels spec): long side ≤ 1920, ≤ 25 Mbps, ≤ 300 MB, H.264/HEVC + AAC, moov atom first.
//          A file inside those limits goes as it is. Anything bigger (our 4K Edits masters) becomes the best 1080p copy
//          Instagram takes: downscaled from 4K with lanczos, H.264 high, crf 16 capped at 20 Mbps, 192k audio.
//          Big files go to R2 (mediahost.js) rather than being squeezed to fit a small host, so quality is never
//          traded for size.
const IG_MAX_BYTES = 290 * 1024 * 1024;
export async function prepare(media, workId) {
  const need = media.reduce((a, m) => a + (m.size || 0), 0) * 2 / 1e9 + 1;
  if (freeGB() < need) throw new Error(`Not enough free disk to prepare this post (${freeGB().toFixed(1)} GB free, need about ${need.toFixed(1)} GB)`);
  const dir = path.join(PREP_DIR, workId);
  fs.mkdirSync(dir, { recursive: true });
  const out = [];
  for (const [i, m] of media.entries()) {
    if (m.type === 'image') {
      const dst = path.join(dir, `${i + 1}.jpg`);
      const args = ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', '-m', '/System/Library/ColorSync/Profiles/sRGB Profile.icc'];
      if ((m.w || 0) > 1440) args.push('--resampleWidth', '1440');
      await run('sips', [...args, m.path, '--out', dst]);
      out.push({ ...m, local: dst, ext: 'jpg' });
    } else {
      const dst = path.join(dir, `${i + 1}.mp4`);
      const dur = Math.max(1, m.duration || 30);
      const mbps = (m.size * 8) / dur / 1e6;
      const fits = m.size < IG_MAX_BYTES && Math.max(m.w || 0, m.h || 0) <= 1920 && mbps <= 25
        && /h264|hevc/.test(m.vcodec || '') && (!m.acodec || m.acodec === 'aac');
      if (fits) {
        await run(FFMPEG, ['-y', '-v', 'error', '-i', m.path, '-c', 'copy', '-movflags', '+faststart', dst]);
      } else {
        // 20 Mbps unless the video is so long that 20 Mbps would pass Instagram's size limit.
        const vk = Math.min(20000, Math.floor((280 * 8 * 1024) / dur) - 200);
        await run(FFMPEG, ['-y', '-v', 'error', '-i', m.path, '-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
          '-vf', "scale='if(gt(iw,ih),min(1920,iw),-2)':'if(gt(iw,ih),-2,min(1920,ih))':flags=lanczos",
          '-crf', '16', '-maxrate', `${vk}k`, '-bufsize', `${vk * 2}k`,
          '-c:a', 'aac', '-ar', '48000', '-b:a', '192k', '-movflags', '+faststart', dst], { maxBuffer: 1 << 24 });
      }
      out.push({ ...m, local: dst, ext: 'mp4' });
    }
  }
  return { dir, files: out };
}

export function cleanPrepared(workId) {
  fs.rmSync(path.join(PREP_DIR, workId), { recursive: true, force: true });
}

// A still from a local video (e.g. the source footage in ~/Movies/Edits/Sources), for a planned post's cover.
// Never reads cloud-only files.
export async function frameThumb(file, at = 0.4) {
  if (!file || !fs.existsSync(file) || isDataless(file)) return null;
  const st = fs.statSync(file);
  const name = hash(file + st.mtimeMs + ':' + at) + '.jpg';
  const out = path.join(THUMB_DIR, name);
  if (fs.existsSync(out)) return name;
  try {
    let d = 30;
    try { const { stdout } = await run(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]); d = +stdout || 30; } catch {}
    await run(FFMPEG, ['-y', '-v', 'error', '-ss', String(Math.max(0.5, d * at)), '-i', file, '-frames:v', '1', '-vf', 'scale=720:-2', '-q:v', '3', out]);
    return name;
  } catch { return null; }
}

// ---- reel covers (thumbnail picker: Suggested · Choose frame · Upload image, like Meta Business Suite) ----
// One frame of the video at `sec`: full size in COVER_DIR (what gets posted) and a small copy in THUMB_DIR (what HQ shows).
export async function grabFrame(file, sec, base) {
  const full = path.join(COVER_DIR, `${base}.jpg`);
  if (!fs.existsSync(full)) await run(FFMPEG, ['-y', '-v', 'error', '-ss', String(Math.max(0, sec)), '-i', file, '-frames:v', '1', '-q:v', '2', full]);
  const thumb = `cover-${base}.jpg`;
  const small = path.join(THUMB_DIR, thumb);
  if (!fs.existsSync(small)) await run(FFMPEG, ['-y', '-v', 'error', '-i', full, '-vf', 'scale=540:-2', '-q:v', '4', small]);
  return { full, thumb };
}

// Eight frames spread across the video (not the first or last instant), for "Suggested".
export async function suggestedFrames(file, duration, n = 8) {
  const st = fs.statSync(file);
  const key = hash(file + st.mtimeMs);
  const d = duration || 30;
  const out = [];
  for (let i = 0; i < n; i++) {
    const sec = +((d * (i + 0.5)) / n).toFixed(2);
    out.push({ sec, ...(await grabFrame(file, sec, `${key}-s${i}`)) });
  }
  return out.map(({ sec, thumb }) => ({ sec, thumb }));
}

// An uploaded cover image: any image type in, a JPEG out (sips handles HEIC and PNG).
export async function coverFromImage(src, base) {
  const full = path.join(COVER_DIR, `${base}.jpg`);
  await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', src, '--out', full]);
  const thumb = `cover-${base}.jpg`;
  await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '-Z', '960', full, '--out', path.join(THUMB_DIR, thumb)]);
  return { full, thumb };
}
