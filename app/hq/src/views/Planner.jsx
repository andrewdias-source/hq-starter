import { useMemo, useState } from 'react';
import { Icon, Thumb, Empty, useToast } from '../components/ui.jsx';
import { KINDS } from '../lib/meta.js';
import { api, useLive, fmt, timeLabel, coverOf } from '../lib/api.js';

const sameDay = (a, b) => a.toDateString() === b.toDateString();

export default function Planner({ dash, openItem }) {
  const { data: items, reload } = useLive('/api/items');
  const { data: posts } = useLive('/api/ig/media');
  const [month, setMonth] = useState(() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d; });
  const [over, setOver] = useState(null);
  const [dragId, setDragId] = useState(null);
  const toast = useToast();
  const connected = dash?.connected;

  const days = useMemo(() => {
    const start = new Date(month);
    start.setDate(1 - ((start.getDay() + 6) % 7)); // Monday first
    return Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  }, [month]);

  const all = items || [];
  const ready = all.filter((i) => i.stage === 'approved');
  const onDay = (d) => [
    ...all.filter((i) => (i.scheduled_at && ['scheduled', 'publishing'].includes(i.stage) && sameDay(new Date(i.scheduled_at), d)) || (i.published_at && sameDay(new Date(i.published_at), d)))
      .map((i) => ({ key: i.id, thumb: coverOf(i), kind: i.kind, trial: i.trial, open: () => openItem(i.id), live: i.stage === 'published', time: i.scheduled_at })),
    ...(posts || []).filter((p) => sameDay(new Date(p.timestamp), d) && !all.some((i) => i.ig_media_id === p.id))
      .map((p) => ({ key: p.id, thumb: p.media_type === 'VIDEO' ? p.thumbnail_url : p.media_url, kind: p.product_type === 'REELS' ? 'reel' : p.product_type === 'STORY' ? 'story' : p.media_type === 'CAROUSEL_ALBUM' ? 'carousel' : 'post', open: () => window.open(p.permalink), live: true })),
  ];

  const schedule = async (day) => {
    setOver(null);
    const it = all.find((i) => i.id === dragId);
    setDragId(null);
    if (!it) return;
    const [h, m] = (dash?.settings?.default_post_time || '10:00').split(':').map(Number);
    const at = new Date(day); at.setHours(h, m, 0, 0);
    if (at < new Date()) return toast('That time has passed', 'err');
    try {
      await api(`/api/items/${it.id}/publish`, { method: 'POST', body: { at: at.toISOString() } });
      toast(`Scheduled for ${at.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })} ${timeLabel(at)} · Claude sends it to Cook`);
      reload();
    } catch (e) { toast(e.message, 'err'); }
  };

  // Phone grid: planned (newest first) on top, then what's live.
  const planned = all.filter((i) => ['scheduled', 'approved'].includes(i.stage) && i.kind !== 'story')
    .sort((a, b) => Date.parse(b.scheduled_at || '2999') - Date.parse(a.scheduled_at || '2999'));
  const livePosts = connected
    ? (posts || []).filter((p) => p.product_type !== 'STORY').map((p) => ({ key: p.id, thumb: p.media_type === 'VIDEO' ? p.thumbnail_url : p.media_url, type: p.media_type, product: p.product_type }))
    : all.filter((i) => i.stage === 'published').map((i) => ({ key: i.id, thumb: coverOf(i), type: i.kind === 'carousel' ? 'CAROUSEL_ALBUM' : 'IMAGE' }));
  const prof = dash?.profile;

  return (
    <div className="page">
      <div className="ph">
        <div><div className="eyebrow">Drag a ready post onto a day</div><h1>{month.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })}</h1></div>
        <div className="acts">
          <button className="btn icon" onClick={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))}><Icon name="ChevronLeft" size={17} /></button>
          <button className="btn" onClick={() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); setMonth(d); }}>Today</button>
          <button className="btn icon" onClick={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))}><Icon name="ChevronRight" size={17} /></button>
        </div>
      </div>

      <div className="planner">
        <div className="col" style={{ gap: 16 }}>
          <div className="card pad">
            <div className="card-h"><span className="eyebrow">Ready to schedule</span><span className="badge">{ready.length}</span></div>
            {ready.length ? (
              <div className="tray">
                {ready.map((i) => (
                  <div key={i.id} className={`kcard ${dragId === i.id ? 'dragging' : ''}`} draggable onDragStart={() => setDragId(i.id)} onDragEnd={() => setDragId(null)} onClick={() => openItem(i.id)}>
                    <Thumb src={coverOf(i)} kind={i.kind} count={i.media.length} trial={i.trial} />
                    <div className="ti ellip">{i.title}</div>
                  </div>
                ))}
              </div>
            ) : <div className="faint" style={{ padding: '6px 2px' }}>Approve posts in the pipeline and they land here</div>}
          </div>

          <div className="cal">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div className="wd" key={d}>{d}</div>)}
            {days.map((d) => {
              const entries = onDay(d);
              const isToday = sameDay(d, new Date());
              return (
                <div key={d.toISOString()} className={`cell ${d.getMonth() !== month.getMonth() ? 'out' : ''} ${isToday ? 'today' : ''} ${over === d.toDateString() ? 'drop' : ''}`}
                  onDragOver={(e) => { e.preventDefault(); setOver(d.toDateString()); }} onDragLeave={() => setOver(null)} onDrop={() => schedule(d)}>
                  <div className="n"><b>{d.getDate()}</b>{entries.length > 0 && <span className="faint">{entries.length}</span>}</div>
                  <div className="ts">
                    {entries.slice(0, 4).map((e) => (
                      <Thumb key={e.key} src={e.thumb} kind={e.kind} trial={e.trial} onClick={e.open} style={{ cursor: 'pointer', opacity: e.live ? 1 : 0.85,  }} />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="phone">
          <div className="scr">
            <div className="prof">
              <span className="av ig lg" style={{ width: 64, height: 64 }}>{prof?.profile_picture_url ? <img src={prof.profile_picture_url} alt="" /> : <Icon name="Instagram" size={26} />}</span>
              <div className="stats">
                <div><b>{fmt(prof?.media_count ?? livePosts.length)}</b>posts</div>
                <div><b>{fmt(prof?.followers_count)}</b>followers</div>
                <div><b>{fmt(prof?.follows_count)}</b>following</div>
              </div>
            </div>
            <div style={{ padding: '0 16px 12px', fontSize: 13, fontWeight: 500 }}>@{prof?.username || dash?.settings?.handle}</div>
            <div className="grid3">
              {planned.map((i) => (
                <div key={i.id} className="g plan" style={{ cursor: 'pointer' }} onClick={() => openItem(i.id)}>
                  {coverOf(i) ? <img src={`/thumbs/${coverOf(i)}`} alt="" /> : null}
                  <span className="clock"><Icon name={i.stage === 'scheduled' ? 'Clock' : 'CircleCheck'} size={10} />{i.stage === 'scheduled' ? new Date(i.scheduled_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) : 'Ready'}</span>
                </div>
              ))}
              {livePosts.map((p) => (
                <div key={p.key} className="g">
                  {p.thumb ? <img src={p.thumb.startsWith('http') ? p.thumb : `/thumbs/${p.thumb}`} alt="" /> : null}
                  {p.type === 'CAROUSEL_ALBUM' && <Icon name="Copy" size={14} className="ic" />}
                  {p.type === 'VIDEO' && <Icon name="Clapperboard" size={14} className="ic" />}
                </div>
              ))}
            </div>
            {!planned.length && !livePosts.length && <Empty icon="Grid3x3" title="Your grid" sub="Planned posts show here before they go live" />}
          </div>
        </div>
      </div>
    </div>
  );
}
