import { useState } from 'react';
import { Icon, Empty, useToast } from '../components/ui.jsx';
import { api, useLive } from '../lib/api.js';

// Talking-reel scripts for the owner's own camera, in their own tab to check daily. A script is an item with
// meta.talking = true; meta.scriptDay = the day it's suggested for; meta.filmed = the day it was filmed.
// Scripts are not on the posting calendar: once filmed and edited, the reel gets a day like any post.
// Script text: one line per beat. "SAY: …" = spoken, "TEXT: …" = words on screen, "FILM: …" / "HOW: …" = a note.

const ymd = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const nice = (s) => (s ? new Date(`${s}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }) : '');

export function parseScript(text = '') {
  const out = [];
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.replace(/^\s*\d{1,2}:\d{2}\s+/, '').trim();
    if (!line) continue;
    const m = line.match(/^(SAY|TEXT|FILM|HOW|HOOK|NOTE):\s*(.*)$/i);
    if (!m) { out.push({ t: 'note', v: line }); continue; }
    const k = m[1].toUpperCase();
    out.push({ t: k === 'SAY' || k === 'HOOK' ? 'say' : k === 'TEXT' ? 'text' : 'note', v: m[2] });
  }
  return out;
}
const spoken = (s) => parseScript(s.script).filter((l) => l.t === 'say').map((l) => l.v);
const name = (s) => s.title.replace(/^Talking reel · /, '');
const words = (s) => spoken(s).join(' ').split(/\s+/).filter(Boolean).length;

function Prompter({ s, big }) {
  const lines = parseScript(s.script);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: big ? 18 : 10 }}>
      {lines.map((l, i) => l.t === 'say'
        ? <div key={i} style={{ fontSize: big ? 30 : 18, lineHeight: 1.3, fontWeight: 600, letterSpacing: '-0.01em' }}>{l.v}</div>
        : l.t === 'text'
          ? <div key={i}><span style={{ display: 'inline-block', background: '#ffd84d', color: '#16130f', borderRadius: 8, padding: '4px 12px', fontSize: big ? 15 : 13, fontWeight: 700 }}>
              <Icon name="Type" size={13} style={{ verticalAlign: '-2px', marginRight: 6 }} />{l.v}</span></div>
          : <div key={i} style={{ fontSize: 13, color: 'var(--text-3)', lineHeight: 1.4 }}>{l.v}</div>)}
    </div>
  );
}

export default function Scripts({ editItem }) {
  const { data: items, reload } = useLive('/api/items');
  const [showDone, setShowDone] = useState(false);
  const toast = useToast();
  const all = (items || []).filter((i) => i.meta?.talking);
  const todo = all.filter((i) => !i.meta?.filmed).sort((a, b) => (a.meta.scriptDay || '9999').localeCompare(b.meta.scriptDay || '9999') || (a.created_at || '').localeCompare(b.created_at || ''));
  const done = all.filter((i) => i.meta?.filmed).sort((a, b) => (b.meta.filmed || '').localeCompare(a.meta.filmed || ''));
  const today = ymd();
  const pick = todo.find((s) => s.meta.scriptDay === today) || todo.find((s) => (s.meta.scriptDay || '') < today) || todo[0];
  const rest = todo.filter((s) => s !== pick);

  const filmed = async (s, on = true) => {
    try {
      await api(`/api/items/${s.id}`, { method: 'PATCH', body: { meta: { ...s.meta, filmed: on ? today : null }, ...(on ? { stage: 'produce' } : {}) } });
      toast(on ? 'Marked filmed. Next one is up.' : 'Back on the list');
      reload();
    } catch (e) { toast(e.message, 'err'); }
  };
  const copy = async (s) => {
    try { await navigator.clipboard.writeText(spoken(s).join('\n')); toast('Spoken lines copied'); } catch { toast('Could not copy', 'err'); }
  };

  return (
    <div className="page" style={{ maxWidth: 1100 }}>
      <div className="ph">
        <div><div className="eyebrow">{todo.length} to film · {done.length} filmed</div><h1>Scripts</h1></div>
      </div>
      {!pick ? <Empty icon="Mic" title="No scripts waiting" sub="Ask Claude for the next talking-reel scripts." /> : (
        <div className="card pad" style={{ padding: 32, marginBottom: 28 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6, flexWrap: 'wrap' }}>
            <span className="eyebrow" style={{ color: 'var(--accent)' }}>{pick.meta.scriptDay === today ? 'Today’s script' : 'Up now'}</span>
            <span className="eyebrow">· {nice(pick.meta.scriptDay)} · about {Math.round(words(pick) / 2.6)} s · {words(pick)} words</span>
          </div>
          <h2 style={{ fontSize: 28, margin: '4px 0 22px', letterSpacing: '-0.02em' }}>{name(pick)}</h2>
          <Prompter s={pick} big />
          {pick.notes && <div style={{ marginTop: 24, fontSize: 13, color: 'var(--text-3)', whiteSpace: 'pre-wrap' }}>{pick.notes}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 26, flexWrap: 'wrap' }}>
            <button className="btn accent" onClick={() => filmed(pick)}><Icon name="Check" size={16} />Filmed it</button>
            <button className="btn" onClick={() => copy(pick)}><Icon name="Copy" size={16} />Copy spoken lines</button>
            <button className="btn ghost" onClick={() => editItem(pick.id)}><Icon name="PencilLine" size={16} />Open card</button>
          </div>
        </div>
      )}
      {rest.length > 0 && <>
        <div className="eyebrow" style={{ margin: '0 0 12px' }}>Up next</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16, marginBottom: 28 }}>
          {rest.map((s) => (
            <div key={s.id} className="card pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="eyebrow">{nice(s.meta.scriptDay) || 'Any day'} · {words(s)} words</div>
              <div style={{ fontSize: 17, fontWeight: 600, lineHeight: 1.3 }}>{name(s)}</div>
              <div style={{ fontSize: 14, color: 'var(--text-2)', lineHeight: 1.4 }}>{spoken(s)[0]}</div>
              <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
                <button className="btn sm" onClick={() => editItem(s.id)}><Icon name="Eye" size={14} />Read</button>
                <button className="btn sm ghost" onClick={() => filmed(s)}><Icon name="Check" size={14} />Filmed</button>
              </div>
            </div>
          ))}
        </div>
      </>}
      {done.length > 0 && <>
        <button className="btn ghost sm" onClick={() => setShowDone((v) => !v)} style={{ marginBottom: 12 }}>
          <Icon name={showDone ? 'ChevronDown' : 'ChevronRight'} size={14} />Filmed ({done.length})
        </button>
        {showDone && <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {done.map((s) => (
            <div key={s.id} className="card pad" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px' }}>
              <Icon name="CheckCircle2" size={16} style={{ color: 'var(--good, #16a34a)' }} />
              <div style={{ flex: 1 }}>{name(s)}</div>
              <span className="eyebrow">{nice(s.meta.filmed)}</span>
              <button className="btn sm ghost" onClick={() => filmed(s, false)}>Undo</button>
            </div>
          ))}
        </div>}
      </>}
    </div>
  );
}
