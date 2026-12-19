// Shared by the server and the UI. Plain JS (no JSX) so Node can import it.
// Colour rule (DESIGN.md): the chrome is graphite, the posts carry the colour. A colour here only exists
// when it means something: accent = needs you / in progress, green = live, red = failed.
const N = '#85858B', N2 = '#A1A1A6', ACCENT = '#3B82F6', LIVE = '#4CC38A', BAD = '#E5484D';

export const KINDS = {
  reel:     { label: 'Reel',     color: N2, icon: 'Clapperboard' },
  carousel: { label: 'Carousel', color: N2, icon: 'GalleryHorizontal' },
  post:     { label: 'Post',     color: N2, icon: 'Image' },
  story:    { label: 'Story',    color: N2, icon: 'CircleDashed' },
};

export const TRIAL_COLOR = '#EDEDED';

// Order matters: this is the pipeline, left to right.
export const STAGES = {
  idea:       { label: 'Idea',      color: N, icon: 'Lightbulb' },
  script:     { label: 'Script',    color: N, icon: 'PenLine' },
  produce:    { label: 'Make',      color: N, icon: 'Hammer' },
  review:     { label: 'Review',    color: ACCENT, icon: 'Eye' },
  approved:   { label: 'Ready',     color: N2, icon: 'CircleCheck' },
  scheduled:  { label: 'Scheduled', color: N2, icon: 'CalendarClock' },
  publishing: { label: 'Posting',   color: ACCENT, icon: 'Loader' },
  published:  { label: 'Live',      color: LIVE, icon: 'Radio' },
  failed:     { label: 'Failed',    color: BAD, icon: 'TriangleAlert' },
};
export const STAGE_ORDER = ['idea', 'script', 'produce', 'review', 'approved', 'scheduled', 'publishing', 'published', 'failed'];
export const BOARD_STAGES = ['idea', 'script', 'produce', 'review', 'approved', 'scheduled', 'published'];

// The signature: a thin progress line under every post, filled from Idea to Live.
export const STAGE_PROGRESS = { idea: 0.12, script: 0.28, produce: 0.46, review: 0.64, approved: 0.8, scheduled: 0.9, publishing: 0.96, published: 1, failed: 0.64 };

export const ACTORS = {
  claude:    { label: 'Claude',    color: N },
  owner:    { label: 'You',    color: N },
  instagram: { label: 'Instagram', color: N },
  system:    { label: 'HQ',        color: N },
};

export const LIMITS = {
  caption: 2200, hashtags: 30, mentions: 20,
  carouselMin: 2, carouselMax: 20,
  reelMinSec: 3, reelMaxSec: 900, storyMaxSec: 60,
  imageMinAspect: 0.8, imageMaxAspect: 1.91, // 4:5 .. 1.91:1
};

export function captionStats(caption = '') {
  return {
    chars: [...caption].length,
    hashtags: (caption.match(/(^|\s)#[\p{L}\p{N}_]+/gu) || []).length,
    mentions: (caption.match(/(^|\s)@[\w.]+/g) || []).length,
  };
}

// Pre-flight checks before anything goes to Instagram. Returns [{ id, ok, level, label }].
// level 'error' blocks publishing, 'warn' only flags.
export function checkItem(item) {
  const media = item.media || [];
  const images = media.filter((m) => m.type === 'image');
  const videos = media.filter((m) => m.type === 'video');
  const s = captionStats(item.caption);
  const out = [];
  const add = (id, ok, label, level = 'error') => out.push({ id, ok: !!ok, level, label });

  add('media', media.length > 0, 'Has media');
  if (item.kind === 'carousel') {
    add('count', media.length >= LIMITS.carouselMin && media.length <= LIMITS.carouselMax, `2–20 slides (${media.length})`);
  }
  if (item.kind === 'reel') {
    add('one-video', videos.length === 1 && images.length === 0, 'One video');
    const v = videos[0];
    if (v?.duration) add('duration', v.duration >= LIMITS.reelMinSec && v.duration <= LIMITS.reelMaxSec, `3s – 15min (${Math.round(v.duration)}s)`);
    if (v?.w && v?.h) add('vertical', Math.abs(v.w / v.h - 9 / 16) < 0.05, '9:16 vertical', 'warn');
  }
  if (item.kind === 'post') add('one-image', media.length === 1, 'One image or video');
  if (item.kind === 'story') {
    add('one', media.length === 1, 'One image or video');
    const v = videos[0];
    if (v?.duration) add('story-len', v.duration <= LIMITS.storyMaxSec, `Under 60s (${Math.round(v.duration)}s)`);
  }
  if (item.kind !== 'story' && item.kind !== 'reel') {
    const bad = images.filter((m) => m.w && m.h && (m.w / m.h < LIMITS.imageMinAspect - 0.01 || m.w / m.h > LIMITS.imageMaxAspect + 0.01));
    add('aspect', bad.length === 0, 'Image shape 4:5 – 1.91:1');
  }
  if (item.kind !== 'story') {
    add('caption', s.chars > 0, 'Caption written', 'warn');
    add('caption-len', s.chars <= LIMITS.caption, `Caption ${s.chars}/${LIMITS.caption}`);
    add('hashtags', s.hashtags <= LIMITS.hashtags, `Hashtags ${s.hashtags}/${LIMITS.hashtags}`);
    add('mentions', s.mentions <= LIMITS.mentions, `Mentions ${s.mentions}/${LIMITS.mentions}`);
  }
  if (item.trial) add('trial-reel', item.kind === 'reel', 'Trial only on reels');
  return out;
}

export const blocking = (checks) => checks.filter((c) => !c.ok && c.level === 'error');

// A carousel built in two languages (meta.translation = { label, baseLabel, dir, media }): the card's own slides are the
// version that posts (e.g. French), the translation is the same slides in English, file for file. The owner reads
// English, so the English cover is the card's picture everywhere and the viewer shows both side by side.
const baseName = (p = '') => p.split('/').pop();
export const translated = (i, m) => (m ? i?.meta?.translation?.media?.find((t) => baseName(t.path) === baseName(m.path)) : null) || null;
export const translatedThumb = (i) => (i?.media?.length ? translated(i, i.media[0])?.thumb : null) || null;

// Option slides on a carousel card ("00a cover option A (field).png", "00b cover option B (aerial).png", "7.png" +
// "7 option B (field).png"): the owner keeps one of each group with one tap in the post viewer. Returns Map(media index -> { key, label, letter, desc, members }),
// only for groups with more than one slide. A plain "7.png" beside "7 option B" is option A.
export function optionGroups(media = []) {
  const parse = (name = '') => {
    const base = name.replace(/\.[a-z0-9]+$/i, '');
    const m = base.match(/^(.*?)\s*option\s+([A-Z])\b\s*(.*)$/i);
    const head = (m ? m[1] : base).trim();
    return { key: head.replace(/^(\d+)[a-z]\b/i, '$1').toLowerCase(), letter: m ? m[2].toUpperCase() : 'A', desc: m ? m[3].replace(/^\(|\)$/g, '').trim() : '' };
  };
  const by = new Map();
  media.forEach((x, i) => {
    if (x.type !== 'image') return;
    const p = parse(x.name);
    if (!by.has(p.key)) by.set(p.key, []);
    by.get(p.key).push({ i, ...p });
  });
  const out = new Map();
  for (const [key, list] of by) {
    if (list.length < 2) continue;
    const members = list.map((x) => x.i);
    const label = /cover/.test(key) ? 'Cover' : members.includes(media.length - 1) ? 'End slide' : `Slide ${key}`;
    list.forEach((x) => out.set(x.i, { key, label, letter: x.letter, desc: x.desc, members }));
  }
  return out;
}
