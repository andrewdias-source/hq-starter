// Publish an item to Instagram: prepare files → host them → create container(s) → wait → publish → take files down.
// Rule: nothing posts without the owner's approval. Only items the owner approved (stage approved/scheduled)
// can be published, and only from the HQ UI (actor 'owner') or the scheduler acting on the owner's schedule.
import fs from 'node:fs';
import { getItem, updateItem, log, listItems, now } from './db.js';
import { checkItem, blocking } from '../src/lib/meta.js';
import * as IG from './instagram.js';
import { prepare, cleanPrepared } from './media.js';
import { host, unhost } from './mediahost.js';
import { syncMediaOne } from './sync.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const running = new Set();

async function waitFinished(containerId, label, acct) {
  const end = Date.now() + 20 * 60e3;
  let last = '';
  while (Date.now() < end) {
    const s = await IG.containerStatus(containerId, acct);
    if (s.status_code === 'FINISHED') return;
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error(`Instagram could not process ${label}: ${s.status || s.status_code}`);
    await sleep(6000);
  }
  throw new Error(`Instagram took too long processing ${label}`);
}

export async function publishItem(id, actor = 'owner') {
  if (running.has(id)) return;
  const item = getItem(id);
  if (!item) throw new Error('Item not found');
  const acct = item.client || IG.HOUSE;
  if (!IG.connected(acct)) throw new Error(acct === IG.HOUSE ? 'Connect Instagram first' : `Connect ${acct}'s Instagram first`);
  if (!['approved', 'scheduled', 'failed'].includes(item.stage) && actor !== 'owner') throw new Error('Not approved by the owner');
  const problems = blocking(checkItem(item));
  if (problems.length) throw new Error('Fix first: ' + problems.map((p) => p.label).join(', '));

  item.caption = item.captions?.instagram || item.caption; // Instagram's own caption
  running.add(id);
  updateItem(id, { stage: 'publishing', error: null });
  log(actor === 'owner' ? 'owner' : 'system', 'publishing', `Publishing “${item.title}”${item.trial ? ' as a trial reel' : ''}`, id);

  let hosted = null, coverHosted = null;
  const work = `${id}-${Date.now()}`;
  try {
    const { files } = await prepare(item.media, work);
    hosted = await host(files);
    const urls = hosted.urls;
    let creation;

    if (item.kind === 'reel') {
      const params = { media_type: 'REELS', video_url: urls[0], caption: item.caption, share_to_feed: item.share_to_feed };
      if (item.trial) params.trial_params = { graduation_strategy: item.trial_strategy === 'SS_PERFORMANCE' ? 'SS_PERFORMANCE' : 'MANUAL' };
      // The cover the owner picked in HQ: a frame of the video by its time (thumb_offset, ms), or an uploaded image (cover_url).
      const cv = item.meta || {};
      if (cv.coverSource === 'upload' && cv.coverFile && fs.existsSync(cv.coverFile)) {
        coverHosted = await host([{ local: cv.coverFile, ext: 'jpg' }]);
        params.cover_url = coverHosted.urls[0];
      } else if (cv.coverSec != null) params.thumb_offset = Math.round(cv.coverSec * 1000);
      creation = (await IG.createContainer(params, acct)).id;
      await waitFinished(creation, 'the video', acct);
    } else if (item.kind === 'carousel') {
      const children = [];
      for (const [i, f] of files.entries()) {
        const p = f.type === 'video'
          ? { media_type: 'VIDEO', video_url: urls[i], is_carousel_item: true }
          : { image_url: urls[i], is_carousel_item: true };
        children.push((await IG.createContainer(p, acct)).id);
      }
      for (const [i, c] of children.entries()) if (files[i].type === 'video') await waitFinished(c, `slide ${i + 1}`, acct);
      creation = (await IG.createContainer({ media_type: 'CAROUSEL', children: children.join(','), caption: item.caption }, acct)).id;
      await waitFinished(creation, 'the carousel', acct);
    } else if (item.kind === 'story') {
      const f = files[0];
      creation = (await IG.createContainer(f.type === 'video'
        ? { media_type: 'STORIES', video_url: urls[0] }
        : { media_type: 'STORIES', image_url: urls[0] }, acct)).id;
      await waitFinished(creation, 'the story', acct);
    } else {
      const f = files[0];
      creation = (await IG.createContainer(f.type === 'video'
        ? { media_type: 'REELS', video_url: urls[0], caption: item.caption, share_to_feed: true }
        : { image_url: urls[0], caption: item.caption }, acct)).id;
      await waitFinished(creation, 'the post', acct);
    }

    const { id: mediaId } = await IG.publishContainer(creation, acct);
    let permalink = null;
    try { permalink = (await IG.ig(`/${mediaId}`, { params: { fields: 'permalink' }, acct })).permalink; } catch {}
    updateItem(id, { stage: 'published', published_at: now(), ig_media_id: mediaId, permalink, error: null });
    log('instagram', 'published', `“${item.title}” is live${item.trial ? ' (trial: non-followers first)' : ''}`, id, { permalink });
    if (acct === IG.HOUSE) syncMediaOne(mediaId).catch(() => {});
  } catch (e) {
    updateItem(id, { stage: 'failed', error: e.message });
    log('system', 'failed', `Couldn’t publish “${item.title}”: ${e.message}`, id);
  } finally {
    running.delete(id);
    cleanPrepared(work);
    if (hosted) unhost(hosted.token);
    if (coverHosted) unhost(coverHosted.token);
  }
}

// Scheduler: every 30s, publish scheduled items whose time has come. Runs only while the Mac is awake.
// Posts normally go out through Cook (index.js /publish), so this only acts on items marked meta.via 'instagram'.
export function startScheduler() {
  setInterval(() => {
    // Only items the owner scheduled (stage 'scheduled'), whose own account is connected.
    const due = listItems().filter((i) => i.meta?.via === 'instagram' && i.stage === 'scheduled' && i.scheduled_at && Date.parse(i.scheduled_at) <= Date.now() && IG.connected(i.client));
    for (const i of due) publishItem(i.id, 'scheduler').catch((e) => log('system', 'failed', e.message, i.id));
  }, 30e3);
}
