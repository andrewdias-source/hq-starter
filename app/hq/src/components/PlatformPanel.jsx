import { useEffect, useRef, useState } from 'react';
import { Icon, useToast } from './ui.jsx';
import { PLATFORM, countFor } from '../lib/platforms.js';
import { api, thumbSrc } from '../lib/api.js';
import { appName, houseName, houseShort, cfg } from '../lib/config.js';

// One tab per platform in the client's package: a live preview of how it will look + that platform's caption.
export default function PlatformPanel({ item, client, onSaved }) {
  const platforms = client?.platforms?.length ? client.platforms : ['instagram'];
  const [tab, setTab] = useState(platforms[0]);
  const [caps, setCaps] = useState(item.captions || {});
  const [ask, setAsk] = useState('');
  const dirty = useRef(false);
  const t = useRef();
  const toast = useToast();
  useEffect(() => { if (!dirty.current) setCaps({ ...(item.captions || {}), instagram: item.captions?.instagram ?? item.caption ?? '' }); }, [item.captions, item.caption]);
  useEffect(() => { if (!platforms.includes(tab)) setTab(platforms[0]); }, [client?.slug]);

  const edit = (v) => {
    const next = { ...caps, [tab]: v };
    setCaps(next);
    dirty.current = true;
    clearTimeout(t.current);
    t.current = setTimeout(async () => {
      await api(`/api/items/${item.id}`, { method: 'PATCH', body: { captions: next } }).catch((e) => toast(e.message, 'err'));
      dirty.current = false;
      onSaved?.();
    }, 600);
  };
  const write = async (only) => {
    try { await api(`/api/items/${item.id}/captions`, { method: 'POST', body: { ask, only } }); setAsk(''); toast('Claude is writing…'); }
    catch (e) { toast(e.message, 'err'); }
  };
  const copy = async () => { await navigator.clipboard.writeText(caps[tab] || ''); toast(`${PLATFORM[tab].label} caption copied`); };

  const P = PLATFORM[tab];
  const text = caps[tab] || '';
  const n = countFor(tab, text);
  const over = n > P.limit;
  const done = platforms.filter((p) => (caps[p] || '').trim()).length;
  const missing = platforms.filter((p) => !(caps[p] || '').trim());

  return (
    <div className="pp">
      <div className="pp-tabs">
        {platforms.map((p) => (
          <button key={p} className={tab === p ? 'on' : ''} style={{ '--c': PLATFORM[p].color }} onClick={() => setTab(p)}>
            <Icon name={PLATFORM[p].icon} size={16} /><span>{PLATFORM[p].label}</span>
            <i className={(caps[p] || '').trim() ? 'ok' : ''} />
          </button>
        ))}
        <span className="grow" />
        <span className="faint" style={{ fontSize: 12 }}>{done}/{platforms.length} written</span>
      </div>

      <div className="pp-write">
        <Icon name="PenLine" size={16} color="var(--text-3)" />
        <input className="input" placeholder={item.writing ? 'Claude is writing' : 'Note for Claude, like “shorter” or “lead with the offer”'} value={ask} onChange={(e) => setAsk(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && write(missing.length ? missing : [tab])} disabled={item.writing} />
        {item.writing ? <button className="btn sm" disabled><Icon name="Loader" size={16} className="spin" />Claude is writing</button> : <>
          {missing.length > 0 && <button className="btn sm" onClick={() => write(missing)}>Write {missing.length === platforms.length ? 'all' : `${missing.length} missing`} with Claude</button>}
          {caps[tab]?.trim() && <button className="btn sm" title={`Replace the ${P.label} caption`} onClick={() => confirm(`Replace the ${P.label} caption with a new version?`) && write([tab])}><Icon name="RefreshCw" size={13} />Redo {P.label}</button>}
        </>}
      </div>

      <div className="pp-body">
        <Preview platform={tab} item={item} client={client} text={text} />
        <div className="pp-edit">
          <div className="label">
            <Icon name={P.icon} size={13} />{P.label} caption
            <span className="counters"><span className={over ? 'over' : ''}>{n}/{P.limit}</span></span>
          </div>
          <textarea className={`textarea ${item.writing ? 'shimmer' : ''}`} value={text} onChange={(e) => edit(e.target.value)} rows={16}
            placeholder={item.writing ? '' : `${P.label} caption…`} disabled={item.writing} />
          {tab === 'x' && <div className="xbar"><i style={{ width: `${Math.min(100, (n / 280) * 100)}%`, background: n > 280 ? 'var(--bad)' : n > 260 ? 'var(--warn)' : 'var(--accent)' }} /></div>}
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn sm" onClick={copy} disabled={!text}><Icon name="Copy" size={13} />Copy</button>
            {tab !== 'instagram' && caps.instagram && !text && <button className="btn sm ghost" onClick={() => edit(caps.instagram)}>Start from Instagram</button>}
            {tab === 'linkedin' && caps.facebook && <button className="btn sm ghost" onClick={() => edit(caps.facebook.split('\n').filter((l) => !/🔗|https?:\/\//.test(l)).join('\n'))}>Use Facebook (no link)</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

function More({ text, lines = 2, prefix }) {
  const [open, setOpen] = useState(false);
  if (!text) return <span className="faint">No caption yet</span>;
  return (
    <span className={`more ${open ? 'open' : ''}`} style={{ '--l': lines }} onClick={() => setOpen(!open)}>
      {prefix}{text}
    </span>
  );
}

export function Preview({ platform, item, client, text }) {
  const m = item.media?.[0];
  const img = thumbSrc(m?.thumb || (item.media?.length ? item.meta?.cover : null));
  const name = client?.name || houseName();
  const handle = client?.instagram || name.toLowerCase().replace(/[^a-z]/g, '');
  const initials = name.split(' ').map((w) => w[0]).slice(0, 2).join('');
  const av = <span className="pv-av">{client?.avatar ? <img src={client.avatar} alt="" style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' }} /> : initials}</span>;
  const media = (ratio) => (
    <div className="pv-media" style={{ aspectRatio: ratio }}>
      {img ? <img src={img} alt="" /> : <Icon name="Image" size={26} />}
      {item.kind === 'carousel' && item.media.length > 1 && <span className="pv-n">1/{item.media.length}</span>}
      {item.kind === 'reel' && <span className="pv-play"><Icon name="Play" size={18} /></span>}
    </div>
  );

  if (platform === 'instagram' || platform === 'tiktok' || platform === 'youtube' || platform === 'pinterest') {
    const vertical = platform !== 'instagram' || item.kind === 'reel';
    return (
      <div className={`pv pv-ig ${vertical && platform !== 'instagram' ? 'pv-vert' : ''}`}>
        <div className="pv-h">{av}<b>{handle}</b><Icon name="Ellipsis" size={16} style={{ marginLeft: 'auto' }} /></div>
        {media(vertical && platform !== 'instagram' ? '9/16' : '4/5')}
        {platform === 'instagram' && <div className="pv-act"><Icon name="Heart" size={20} /><Icon name="MessageCircle" size={20} /><Icon name="Send" size={20} /><Icon name="Bookmark" size={20} style={{ marginLeft: 'auto' }} /></div>}
        <div className="pv-cap"><More text={text} lines={2} prefix={<b>{handle} </b>} /></div>
      </div>
    );
  }
  if (platform === 'facebook') {
    return (
      <div className="pv pv-fb">
        <div className="pv-h">{av}<div><b>{name}</b><small>Just now · <Icon name="Globe" size={10} /></small></div></div>
        <div className="pv-cap"><More text={text} lines={4} /></div>
        {media('4/5')}
        <div className="pv-act fb"><span><Icon name="ThumbsUp" size={15} />Like</span><span><Icon name="MessageCircle" size={15} />Comment</span><span><Icon name="Share" size={15} />Share</span></div>
      </div>
    );
  }
  if (platform === 'linkedin') {
    return (
      <div className="pv pv-li">
        <div className="pv-h">{av}<div><b>{name}</b><small>{client?.brokerage || houseName()}</small><small>1h · <Icon name="Globe" size={10} /></small></div></div>
        <div className="pv-cap"><More text={text} lines={3} /></div>
        {media('4/5')}
        <div className="pv-act fb"><span><Icon name="ThumbsUp" size={15} />Like</span><span><Icon name="MessageCircle" size={15} />Comment</span><span><Icon name="Repeat2" size={15} />Repost</span></div>
      </div>
    );
  }
  // X
  return (
    <div className="pv pv-x">
      <div className="pv-xrow">
        {av}
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="pv-h" style={{ padding: 0 }}><b>{name}</b><small style={{ display: 'inline' }}>@{handle} · now</small></div>
          <div className="pv-cap" style={{ padding: '2px 0 10px' }}>{text || <span className="faint">No caption yet</span>}</div>
          {media('16/10')}
          <div className="pv-act x"><Icon name="MessageCircle" size={15} /><Icon name="Repeat2" size={15} /><Icon name="Heart" size={15} /><Icon name="Bookmark" size={15} /></div>
        </div>
      </div>
    </div>
  );
}
