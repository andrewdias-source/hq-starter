// Per-platform caption rules + brand colours for previews.
export const PLATFORM = {
  instagram: { label: 'Instagram', short: 'IG', color: '#E1306C', icon: 'Instagram', limit: 2200 },
  facebook:  { label: 'Facebook',  short: 'FB', color: '#1877F2', icon: 'Facebook', limit: 63206 },
  linkedin:  { label: 'LinkedIn',  short: 'in', color: '#0A66C2', icon: 'Linkedin', limit: 3000 },
  x:         { label: 'X',         short: 'X',  color: '#E7E9EA', icon: 'Twitter', limit: 280 },
  threads:   { label: 'Threads',   short: '@',  color: '#C9C9CF', icon: 'AtSign', limit: 500 },
  tiktok:    { label: 'TikTok',    short: 'TT', color: '#25F4EE', icon: 'Music2', limit: 2200 },
  youtube:   { label: 'YouTube',   short: 'YT', color: '#FF0000', icon: 'Youtube', limit: 5000 },
  pinterest: { label: 'Pinterest', short: 'P',  color: '#E60023', icon: 'Pin', limit: 500 },
};

// X counts every URL as 23 and emoji / CJK as 2.
export function xCount(text = '') {
  const noUrls = text.replace(/https?:\/\/\S+/g, '');
  const urls = (text.match(/https?:\/\/\S+/g) || []).length;
  let n = urls * 23;
  for (const ch of noUrls) n += /\p{Extended_Pictographic}|[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u.test(ch) ? 2 : 1;
  return n;
}
export const countFor = (p, text = '') => (p === 'x' ? xCount(text) : [...text].length);
