import { useEffect, useRef, useState } from 'react';
import { Icon, useToast } from './ui.jsx';
import { api, thumbSrc, mediaUrl } from '../lib/api.js';

// The reel's cover, picked like Meta Business Suite: Suggested (8 frames across the video), Choose frame (scrub the
// video to any moment) or Upload image. A frame is posted as its time (Instagram thumb_offset); an upload as an image.
const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

export default function CoverPicker({ item, onChange, disabled }) {
  const vi = item.media.findIndex((m) => m.type === 'video');
  const v = item.media[vi];
  const meta = item.meta || {};
  const [tab, setTab] = useState(meta.coverSource === 'upload' ? 'upload' : meta.coverSource === 'frame' ? 'frame' : 'suggested');
  const [frames, setFrames] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sec, setSec] = useState(meta.coverSec ?? 0);
  const vid = useRef();
  const fileRef = useRef();
  const toast = useToast();

  useEffect(() => {
    setFrames(null); setErr(null);
    if (!v) return;
    let live = true;
    api(`/api/items/${item.id}/cover/suggested`).then((r) => live && (r?.error ? setErr(r.error) : setFrames(r.frames))).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [item.id, v?.path, v?.mtime]);

  if (!v) return null;
  const pick = async (s, source) => {
    setBusy(true);
    try { await api(`/api/items/${item.id}/cover`, { method: 'POST', body: { sec: s, source } }); onChange?.(); toast('Cover set'); }
    catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const upload = async (f) => {
    if (!f) return;
    setBusy(true);
    try { await api(`/api/items/${item.id}/cover/upload`, { method: 'POST', body: f, headers: { 'x-filename': encodeURIComponent(f.name) } }); onChange?.(); toast('Cover uploaded'); }
    catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const clear = async () => { await api(`/api/items/${item.id}/cover`, { method: 'DELETE' }); onChange?.(); };
  const scrub = (s) => { setSec(s); if (vid.current) vid.current.currentTime = s; };
  const chosen = meta.coverSource ? meta : null;
  const near = (a, b) => a != null && b != null && Math.abs(a - b) < 0.05;

  return (
    <div className="cover-pick">
      <div className="cover-h">
        <b>Thumbnail</b>
        {chosen
          ? <span className="faint">{chosen.coverSource === 'upload' ? 'Uploaded image' : `Frame at ${fmt(chosen.coverSec || 0)}`} · <button className="linkish" onClick={clear} disabled={disabled}>Reset</button></span>
          : <span className="faint">optional · first frame if none</span>}
      </div>
      <div className="seg cover-tabs">
        {[['suggested', 'Suggested'], ['frame', 'Choose frame'], ['upload', 'Upload image']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab === 'suggested' && (
        err ? <div className="faint" style={{ fontSize: 12 }}>{err}</div>
          : !frames ? <div className="cover-row">{Array.from({ length: 8 }, (_, i) => <div key={i} className="cover-tile skel" />)}</div>
          : <div className="cover-row">{frames.map((f) => (
            <button key={f.sec} className={`cover-tile ${chosen?.coverSource !== 'upload' && near(chosen?.coverSec, f.sec) ? 'on' : ''}`} disabled={busy || disabled}
              onClick={() => pick(f.sec, 'suggested')} title={fmt(f.sec)}><img src={thumbSrc(f.thumb)} alt="" /></button>
          ))}</div>
      )}

      {tab === 'frame' && (
        <div className="cover-frame">
          <video ref={vid} src={mediaUrl(item.id, vi, v)} muted playsInline preload="auto" onLoadedMetadata={(e) => { e.currentTarget.currentTime = sec; }} />
          <div className="cover-scrub">
            <div className="cover-film">{(frames || []).map((f) => <img key={f.sec} src={thumbSrc(f.thumb)} alt="" />)}</div>
            <input type="range" min={0} max={Math.max(0.1, (v.duration || 1) - 0.05)} step={1 / 30} value={sec} onChange={(e) => scrub(+e.target.value)} aria-label="Cover frame" />
          </div>
          <div className="row" style={{ gap: 8 }}>
            <span className="mono faint" style={{ fontSize: 12 }}>{fmt(sec)}</span>
            <span className="grow" />
            <button className="btn sm" onClick={() => scrub(Math.max(0, sec - 1 / 30))} title="Back one frame"><Icon name="ChevronLeft" size={14} /></button>
            <button className="btn sm" onClick={() => scrub(Math.min((v.duration || 1) - 0.05, sec + 1 / 30))} title="Forward one frame"><Icon name="ChevronRight" size={14} /></button>
            <button className="btn sm primary" disabled={busy || disabled} onClick={() => pick(sec, 'frame')}>Use this frame</button>
          </div>
        </div>
      )}

      {tab === 'upload' && (
        <>
          <div className="drop-zone" onClick={() => !disabled && fileRef.current.click()}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); upload(e.dataTransfer.files[0]); }}>
            {chosen?.coverSource === 'upload' ? <img className="cover-up" src={thumbSrc(chosen.cover)} alt="" /> : <Icon name="ImagePlus" size={16} />}
            {busy ? 'Uploading…' : chosen?.coverSource === 'upload' ? 'Replace image' : 'Upload a JPG or PNG (9:16)'}
          </div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => upload(e.target.files[0])} />
        </>
      )}
    </div>
  );
}
