import { useEffect, useRef, useState } from 'react';
import { Icon, Actor, KindChip, StageChip, Thumb, TrialChip, useToast } from './ui.jsx';
import { KINDS, STAGES, captionStats, LIMITS, blocking } from '../lib/meta.js';
import { api, useLive, ago, until, mediaUrl } from '../lib/api.js';
import PlatformPanel from './PlatformPanel.jsx';
import CoverPicker from './CoverPicker.jsx';

const TEXT_FIELDS = ['title', 'hook', 'script', 'notes'];
const STEPS = ['idea', 'script', 'produce', 'review', 'approved', 'scheduled', 'published'];

// datetime-local <-> ISO in the Mac's timezone
const toLocal = (iso) => { if (!iso) return ''; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const nextSlot = (time = '10:00') => { const [h, m] = time.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); if (d < new Date()) d.setDate(d.getDate() + 1); return d.toISOString(); };

export default function ItemSheet({ id, onClose, settings, connected: houseConnected, onApproved, queueLeft = 0 }) {
  const { data: item, reload } = useLive(id ? `/api/items/${id}` : null);
  const [form, setForm] = useState({});
  const dirty = useRef(new Set());
  const saveT = useRef();
  const [idx, setIdx] = useState(0);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const [when, setWhen] = useState('');
  const fileRef = useRef();
  const dragFrom = useRef(null);
  const toast = useToast();

  useEffect(() => { setForm({}); dirty.current.clear(); setIdx(0); setArmed(false); }, [id]);
  useEffect(() => {
    if (!item) return;
    setForm((f) => { const n = { ...f }; for (const k of TEXT_FIELDS) if (!dirty.current.has(k)) n[k] = item[k] || ''; return n; });
    setWhen((w) => w || toLocal(item.scheduled_at || nextSlot(settings?.default_post_time)));
  }, [item]);
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  // Edits: the HQ asks Edits which project belongs to this post ("Nov 20 - Jo", "Jo Smith – 12 Main St") and opens it.
  const isVideo = item && (item.kind === 'reel' || item.kind === 'story' || item.media?.some((x) => x.type === 'video'));
  const [editsProj, setEditsProj] = useState(null);
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    setEditsProj(null);
    if (!id || !isVideo) return;
    let live = true;
    api(`/api/items/${id}/edits`).then((r) => live && setEditsProj(r?.project || null)).catch(() => {});
    return () => { live = false; };
  }, [id, isVideo]);

  if (!id) return null;
  if (!item) return (<><div className="scrim" onClick={onClose} /><div className="sheet"><div className="empty"><Icon name="Loader" className="spin" /></div></div></>);

  const patch = async (p, quiet) => {
    try { await api(`/api/items/${id}`, { method: 'PATCH', body: p }); if (!quiet) reload(); }
    catch (e) { toast(e.message, 'err'); }
  };
  const edit = (k, v) => {
    setForm((f) => ({ ...f, [k]: v }));
    dirty.current.add(k);
    clearTimeout(saveT.current);
    saveT.current = setTimeout(async () => {
      const body = {};
      for (const f of dirty.current) body[f] = f === k ? v : form[f];
      body[k] = v;
      await patch(body, true);
      dirty.current.clear();
    }, 550);
  };

  const upload = async (files) => {
    for (const f of files) {
      try { await api(`/api/items/${id}/media`, { method: 'POST', body: f, headers: { 'x-filename': encodeURIComponent(f.name) } }); }
      catch (e) { toast(e.message, 'err'); }
    }
    toast(`${files.length} file${files.length > 1 ? 's' : ''} added`);
    reload();
  };
  const reorder = async (from, to) => {
    if (from === to) return;
    const order = item.media.map((_, i) => i);
    order.splice(to, 0, order.splice(from, 1)[0]);
    await api(`/api/items/${id}/media/order`, { method: 'POST', body: { order } });
    setIdx(to);
    reload();
  };
  const remove = async (i) => { await api(`/api/items/${id}/media/${i}`, { method: 'DELETE' }); setIdx(0); reload(); };

  const openEdits = async () => {
    setOpening(true);
    try {
      const r = await api(`/api/items/${id}/edits`, { method: 'POST', body: { mode: 'project' } });
      if (r.project) { setEditsProj(r.project); toast(`Opened “${r.project.name}” in Edits`); }
      else toast(r.reason === 'nomatch' ? 'Edits is open · no project for this post yet' : 'Edits is open');
    } catch (e) { toast(e.message, 'err'); }
    setOpening(false);
  };
  const sendToEdits = async () => {
    try { const r = await api(`/api/items/${id}/edits`, { method: 'POST', body: { mode: 'file' } }); toast(`Sent ${r.file} to Edits`); }
    catch (e) { toast(e.message, 'err'); }
  };
  // Approve: in the review queue the next post that needs you slides in (like the next episode).
  const approve = async () => {
    try {
      await api(`/api/items/${id}`, { method: 'PATCH', body: { stage: 'approved' } });
      const left = item.stage === 'review' && onApproved ? onApproved(id) : null;
      toast(left ? `Approved · ${left} more to review` : 'Approved');
      if (left === null) reload();
    } catch (e) { toast(e.message, 'err'); }
  };
  const publish = async (at) => {
    if (!at && !armed) { setArmed(true); setTimeout(() => setArmed(false), 4000); return; }
    setBusy(true);
    try {
      await api(`/api/items/${id}/publish`, { method: 'POST', body: at ? { at } : {} });
      toast(at ? 'Scheduled. Claude sends it to Cook, and Cook posts it at that time.' : 'Approved to post now. Claude sends it to Cook.');
      reload();
    } catch (e) { toast(e.message, 'err'); }
    setBusy(false); setArmed(false);
  };

  const k = KINDS[item.kind];
  const client = item.clientInfo;
  const connected = client ? client.connected : houseConnected;
  const media = item.media || [];
  const cur = media[Math.min(idx, media.length - 1)];
  const aspect = item.kind === 'reel' || item.kind === 'story' ? '9/16' : cur?.w ? `${cur.w}/${cur.h}` : '4/5';
  const stats = captionStats(form.caption);
  const block = blocking(item.checks || []);
  const stageIdx = STEPS.indexOf(item.stage === 'failed' ? 'review' : item.stage === 'publishing' ? 'scheduled' : item.stage);
  const live = item.stage === 'published';
  const publishing = item.stage === 'publishing';

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={(e) => e.currentTarget === e.target && setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) upload([...e.dataTransfer.files]); }}>
        <div className="sheet-h">
          <div className="seg">
            {Object.entries(KINDS).map(([kk, v]) => (
              <button key={kk} className={item.kind === kk ? 'on' : ''} title={v.label} onClick={() => patch({ kind: kk })} disabled={live}>
                <Icon name={v.icon} size={16} />
              </button>
            ))}
          </div>
          <input className="title" value={form.title ?? ''} onChange={(e) => edit('title', e.target.value)} />
          {client && !client.house && <a className="chip" href={`#/client/${client.slug}`} onClick={onClose}>{client.name}</a>}
          {item.meta?.handPosted && <span className="chip" title="Found in Drive 01 Weekly for a past day, so it was posted by hand">Posted by hand</span>}
          <Actor actor={item.created_by} size="sm" />
          {item.permalink && <a className="btn sm" href={item.permalink} target="_blank" rel="noreferrer"><Icon name="ExternalLink" size={14} />View on Instagram</a>}
          <button className="btn ghost icon" title="Delete" onClick={async () => { if (confirm(`Delete “${item.title}” from the HQ? Drive files stay.`)) { await api(`/api/items/${id}`, { method: 'DELETE' }); onClose(); } }}><Icon name="Trash2" size={17} /></button>
          <button className="btn ghost icon" onClick={onClose}><Icon name="X" size={19} /></button>
        </div>

        <div className="stages" style={{ paddingTop: 10 }}>
          {STEPS.map((s, i) => (
            <button key={s} className={`${i === stageIdx ? 'on' : ''} ${i < stageIdx ? 'past' : ''}`} style={{ '--c': STAGES[s].color }}
              disabled={live || publishing || s === 'published' || s === 'scheduled'}
              onClick={() => patch({ stage: s })}><i />{STAGES[s].label}</button>
          ))}
        </div>

        <div className="sheet-b">
          <div className="sheet-l">
            {cur ? (
              <div className="viewer" style={{ aspectRatio: aspect, maxHeight: 560, margin: '0 auto', width: '100%', background: cur.thumb ? `#000 url(/thumbs/${cur.thumb}) center/contain no-repeat` : '#000' }}>
                {cur.type === 'video'
                  ? <video key={cur.path} src={mediaUrl(id, media.indexOf(cur), cur)} controls playsInline poster={cur.thumb ? `/thumbs/${cur.thumb}` : undefined} />
                  : <img src={mediaUrl(id, media.indexOf(cur), cur)} alt="" />}
                {media.length > 1 && <>
                  {idx > 0 && <button className="nav-a" style={{ left: 10 }} onClick={() => setIdx(idx - 1)}><Icon name="ChevronLeft" size={18} /></button>}
                  {idx < media.length - 1 && <button className="nav-a" style={{ right: 10 }} onClick={() => setIdx(idx + 1)}><Icon name="ChevronRight" size={18} /></button>}
                  <div className="dots">{media.map((_, i) => <i key={i} className={i === idx ? 'on' : ''} />)}</div>
                </>}
              </div>
            ) : (
              <div className={`drop-zone ${drag ? 'on' : ''}`} style={{ aspectRatio: '4/5', flexDirection: 'column' }} onClick={() => fileRef.current.click()}>
                <Icon name="ImagePlus" size={30} />
                <span>Drop {item.kind === 'reel' ? 'the video' : 'slides'} here</span>
              </div>
            )}
            {media.length > 0 && (
              <div className="strip">
                {media.map((m, i) => (
                  <div key={m.path + i} draggable={!live} onDragStart={() => (dragFrom.current = i)} onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (dragFrom.current !== null && !e.dataTransfer.files.length) reorder(dragFrom.current, i); dragFrom.current = null; }}>
                    <Thumb src={m.thumb} className={i === idx ? 'on' : ''} duration={m.type === 'video' ? m.duration : null} onClick={() => setIdx(i)}>
                      {!live && <button className="x" title="Remove (moves the file to _removed)" onClick={(e) => { e.stopPropagation(); remove(i); }}><Icon name="X" size={12} /></button>}
                    </Thumb>
                  </div>
                ))}
              </div>
            )}
            {!live && media.length > 0 && (
              <div className={`drop-zone ${drag ? 'on' : ''}`} onClick={() => fileRef.current.click()}><Icon name="Plus" size={16} />Add files</div>
            )}
            <input ref={fileRef} type="file" multiple accept="image/*,video/*" hidden onChange={(e) => e.target.files.length && upload([...e.target.files])} />
            {isVideo && (
              <div className="edits-row">
                <button className="btn edits" onClick={openEdits} disabled={opening} title={editsProj ? `Open “${editsProj.name}” in Edits` : 'Open Edits'}>
                  <img src="/app-icons/edits.png" alt="" />{opening ? 'Opening…' : 'Open in Edits'}
                </button>
                {editsProj && <span className="edits-proj mono ellip">{editsProj.name}</span>}
                {media.some((x) => x.type === 'video') && <button className="btn ghost sm" onClick={sendToEdits} title="Hand this video file to Edits">Send video to Edits</button>}
              </div>
            )}
            {item.kind === 'reel' && media.some((x) => x.type === 'video') && <CoverPicker item={item} onChange={reload} disabled={live} />}
            {item.source_dir && <div className="faint" style={{ fontSize: 11.5, display: 'flex', gap: 6, alignItems: 'center' }}><Icon name="FolderOpen" size={13} /><span className="ellip">Drive · {item.source_dir.split('/').slice(-1)[0]}</span></div>}
          </div>

          <div className="sheet-r">
            {/* publish card */}
            <div className="pubcard">
              <div className="row">
                <StageChip stage={item.stage} />
                <KindChip kind={item.kind} />
                {item.trial && <TrialChip />}
                <span className="grow" />
                {item.stage === 'scheduled' && <span className="countdown" style={{ fontSize: 18 }}>{until(item.scheduled_at)}<small>to go</small></span>}
                {live && <span className="faint">Live {ago(item.published_at)} ago</span>}
              </div>
              {item.error && <div className="err"><Icon name="TriangleAlert" size={16} style={{ flex: 'none', marginTop: 1 }} />{item.error}</div>}

              {!live && item.kind === 'reel' && (
                <div className="trialbox">
                  <label className="toggle" onClick={() => patch({ trial: !item.trial })}>
                    <span className={`switch ${item.trial ? 'on' : ''}`} />
                    <span className="grow"><b>Trial reel</b><div className="faint" style={{ fontSize: 12 }}>Shows to non-followers first</div></span>
                    <Icon name="FlaskConical" size={18} color="var(--text-3)" />
                  </label>
                  {item.trial && (
                    <div className="seg" style={{ alignSelf: 'flex-start' }}>
                      <button className={item.trial_strategy !== 'SS_PERFORMANCE' ? 'on' : ''} onClick={() => patch({ trial_strategy: 'MANUAL' })}><Icon name="Hand" size={13} />I'll share it</button>
                      <button className={item.trial_strategy === 'SS_PERFORMANCE' ? 'on' : ''} onClick={() => patch({ trial_strategy: 'SS_PERFORMANCE' })}><Icon name="Zap" size={13} />Auto-share if it wins</button>
                    </div>
                  )}
                  {!item.trial && (
                    <label className="toggle" onClick={() => patch({ share_to_feed: !item.share_to_feed })}>
                      <span className={`switch ${item.share_to_feed ? 'on' : ''}`} />
                      <span className="grow" style={{ fontSize: 13 }}>Also show in main feed grid</span>
                    </label>
                  )}
                </div>
              )}

              {!live && (
                <div className="row wrap">
                  {['idea', 'script', 'produce', 'review', 'failed'].includes(item.stage) && (
                    <button className="btn primary" onClick={approve} disabled={!!block.length}><Icon name="Check" size={16} />{item.stage === 'review' && queueLeft > 1 ? 'Approve and next' : 'Approve'}</button>
                  )}
                  <input type="datetime-local" className="input" style={{ width: 210, height: 36 }} value={when} onChange={(e) => setWhen(e.target.value)} />
                  <button className="btn" disabled={!!block.length || busy || publishing} onClick={() => publish(new Date(when).toISOString())}>
                    <Icon name="CalendarClock" size={16} />{item.stage === 'scheduled' ? 'Reschedule' : 'Schedule'}
                  </button>
                  <button className={`btn ${armed ? 'accent' : ''}`} disabled={!!block.length || busy || publishing} onClick={() => publish()}>
                    {publishing ? <><Icon name="Loader" size={16} className="spin" />Posting…</> : armed ? <><Icon name="Send" size={16} />Tap again to post</> : <><Icon name="Send" size={16} />Post now</>}
                  </button>
                  {item.stage === 'scheduled' && <button className="btn ghost sm" onClick={() => patch({ stage: 'approved', scheduled_at: null })}>Unschedule</button>}
                  {item.stage === 'scheduled' && item.meta?.via === 'cook' && (
                    <div className="faint" style={{ fontSize: 13, flexBasis: '100%' }}>
                      <Icon name={item.meta.cook?.status === 'sent' ? 'CircleCheck' : 'Clock'} size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                      {item.meta.cook?.status === 'sent' ? `In Cook, posting ${item.meta.cook.platforms ? 'to ' + item.meta.cook.platforms.join(', ') : 'as scheduled'}` : 'Waiting for Claude to send it to Cook'}
                    </div>
                  )}
                </div>
              )}

              <div className="checks">
                {(item.checks || []).map((c) => (
                  <div key={c.id}><Icon name={c.ok ? 'CircleCheck' : c.level === 'error' ? 'CircleX' : 'CircleAlert'} size={16} color={c.ok ? 'var(--text-3)' : c.level === 'error' ? 'var(--bad)' : 'var(--warn)'} />{c.label}</div>
                ))}
              </div>
            </div>

            <PlatformPanel item={item} client={client} onSaved={reload} />
            <div>
              <div className="label">Hook</div>
              <input className="input" value={form.hook ?? ''} onChange={(e) => edit('hook', e.target.value)} placeholder="First line / first second on screen" />
            </div>
            {(item.kind === 'reel' || item.kind === 'story') && (
              <div>
                <div className="label">Script + shot list</div>
                <textarea className="textarea" rows={7} value={form.script ?? ''} onChange={(e) => edit('script', e.target.value)} placeholder={'0:00  Hook on screen\n0:02  Shot…'} style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12.5 }} />
              </div>
            )}
            <div>
              <div className="label">Notes</div>
              {item.meta?.ref && (
                <a className="sw-ref" href={`#/swipe?post=${item.meta.ref.code}`} onClick={onClose}>
                  {item.meta.ref.thumb ? <img src={item.meta.ref.thumb} alt="" /> : <Icon name="Bookmark" size={16} />}
                  <span><b>Made from the swipe file</b><i>@{item.meta.ref.username}{item.meta.ref.x ? ` · ${item.meta.ref.x}` : ''}</i></span>
                  <Icon name="ChevronRight" size={16} />
                </a>
              )}
              <textarea className="textarea" rows={item.meta?.ref ? 10 : 3} value={form.notes ?? ''} onChange={(e) => edit('notes', e.target.value)} placeholder="Refs, music, ideas…" />
            </div>
            <div>
              <div className="label">History</div>
              <div className="feed">
                {(item.activity || []).map((a) => (
                  <div className="ev" key={a.id}><Actor actor={a.actor} size="sm" /><div className="tx" style={{ paddingTop: 1 }}>{a.text}</div><time style={{ paddingTop: 2 }}>{ago(a.ts)}</time></div>
                ))}
                {!item.activity?.length && <div className="faint">Nothing yet</div>}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
