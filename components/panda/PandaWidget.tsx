'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { askPanda, captionFromPhoto, getPandaBrief, getPricingAndBadgeAdvisories, getMarketIntel, getUpcomingCalendar } from '@/app/actions/panda';
import { useToast } from '@/components/admin/Toast';
import type { MarketIntelResult, PandaSnapshot, PricingAdvisory, VisionCaptionResult } from '@/lib/panda/types';

const SNOOZE_KEY = 'vc_panda_snooze_until';
type Tab = 'chat' | 'tools';
type Msg = { role: 'panda' | 'user'; text: string; href?: string };

function PandaSvg({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <circle cx="16" cy="18" r="10" fill="#1A1A1A" />
      <circle cx="48" cy="18" r="10" fill="#1A1A1A" />
      <ellipse cx="32" cy="36" rx="24" ry="21" fill="#FFFFFF" stroke="#E5E7EB" strokeWidth="2" />
      <ellipse cx="22" cy="34" rx="6" ry="7" transform="rotate(-12 22 34)" fill="#1A1A1A" />
      <ellipse cx="42" cy="34" rx="6" ry="7" transform="rotate(12 42 34)" fill="#1A1A1A" />
      <circle cx="23" cy="33" r="2.2" fill="#FFFFFF" />
      <circle cx="41" cy="33" r="2.2" fill="#FFFFFF" />
      <ellipse cx="32" cy="42" rx="4" ry="2.8" fill="#1A1A1A" />
      <path d="M26 47q6 5 12 0" fill="none" stroke="#1A1A1A" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="16" cy="43" r="3.5" fill="#9ACFFD" opacity="0.7" />
      <circle cx="48" cy="43" r="3.5" fill="#9ACFFD" opacity="0.7" />
    </svg>
  );
}

export default function PandaWidget() {
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('chat');
  const [snap, setSnap] = useState<PandaSnapshot | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [ttsOn, setTtsOn] = useState(false);
  const [bubbleDismissed, setBubbleDismissed] = useState(false);
  const [snoozed, setSnoozed] = useState(false);
  const [pricing, setPricing] = useState<PricingAdvisory[] | null>(null);
  const [marketId, setMarketId] = useState('');
  const [market, setMarket] = useState<MarketIntelResult | null>(null);
  const [visionPid, setVisionPid] = useState('');
  const [vision, setVision] = useState<VisionCaptionResult | null>(null);
  const [calText, setCalText] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const speak = useCallback((text: string) => {
    if (!ttsOn || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try { window.speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'bn-BD'; window.speechSynthesis.speak(u); } catch { /* ignore */ }
  }, [ttsOn]);

  const loadBrief = useCallback(async () => {
    try {
      const b = await getPandaBrief();
      setSnap(b.snapshot);
      setMsgs((cur) => (cur.length ? cur : [{ role: 'panda', text: b.greeting }]));
    } catch { /* silent */ }
  }, []);

  useEffect(() => {
    try { setSnoozed(Number(localStorage.getItem(SNOOZE_KEY) || 0) > Date.now()); } catch { /* ignore */ }
    void loadBrief();
  }, [loadBrief]);

  async function send(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    setInput('');
    setMsgs((m) => [...m, { role: 'user', text: q }]);
    setBusy(true);
    try {
      const res = await askPanda(q);
      setMsgs((m) => [...m, { role: 'panda', text: res.reply, href: res.href }]);
      speak(res.reply);
    } catch {
      setMsgs((m) => [...m, { role: 'panda', text: 'স্যার, একটু হোঁচট খেলাম। আবার বলবেন?' }]);
    } finally { setBusy(false); }
  }

  function startVoice() {
    type SR = { lang: string; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; onerror: () => void; start: () => void };
    const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) { showToast('এই ব্রাউজারে বাংলা ভয়েস নেই — লিখে বলুন'); return; }
    try {
      const rec = new Ctor();
      rec.lang = 'bn-BD';
      setListening(true);
      rec.onresult = (e) => { const txt = e.results[0]?.[0]?.transcript || ''; if (txt) void send(txt); };
      rec.onend = () => setListening(false);
      rec.onerror = () => setListening(false);
      rec.start();
    } catch { setListening(false); }
  }

  const alertCount = snap?.alerts.length || 0;
  const snooze2h = () => { try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + 2 * 3600_000)); } catch { /* ignore */ } setSnoozed(true); setBubbleDismissed(true); showToast('পান্ডা ২ ঘণ্টার জন্য চুপ থাকবে'); };

  return (
    <>
      {!open && (
        <div className="hide-when-modal fixed right-3 z-[44] flex flex-col items-end gap-2 md:bottom-5 md:right-5" style={{ bottom: 'calc(92px + env(safe-area-inset-bottom, 0px))' }}>
          {!snoozed && !bubbleDismissed && snap && alertCount > 0 && (
            <div className="flex max-w-[240px] items-start gap-2 rounded-2xl border border-white/90 bg-white px-3 py-2 shadow-sh2">
              <button type="button" onClick={() => setOpen(true)} className="text-left font-body text-[11.5px] font-extrabold leading-snug text-ink">{snap.alerts[0].title}</button>
              <button type="button" onClick={() => setBubbleDismissed(true)} aria-label="লুকান" className="shrink-0 text-muted">×</button>
            </div>
          )}
          <button type="button" onClick={() => { setOpen(true); setSnoozed(false); }} aria-label="পান্ডা এজেন্ট খুলুন" className="relative flex h-12 w-12 items-center justify-center rounded-full border-2 border-brand-light/40 bg-white shadow-sh2 transition-transform duration-brand active:scale-95">
            <PandaSvg className="h-9 w-9" />
            {!snoozed && alertCount > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-danger px-1 font-body text-[10px] font-black text-white">{alertCount}</span>}
          </button>
        </div>
      )}
      {open && (
        <div className="animate-soft-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-ink/45 backdrop-blur-[3px] md:items-end md:justify-end md:p-5" onClick={(e) => e.target === e.currentTarget && setOpen(false)} role="dialog" aria-modal="true" aria-label="পান্ডা এজেন্ট">
          <div className="animate-sheet-up flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[30px] bg-white shadow-[0_-12px_50px_rgba(26,26,26,0.22)] md:w-[400px] md:rounded-[28px] md:shadow-[0_24px_70px_rgba(26,26,26,0.28)]">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-brand-light/20 bg-gradient-to-b from-brand-light/[0.12] to-white px-4 py-3">
              <div className="flex items-center gap-2.5"><PandaSvg className="h-9 w-9" /><div><div className="font-body text-[15px] font-black text-ink">পান্ডা</div><div className="font-body text-[10.5px] font-semibold text-muted">শুধু পরামর্শ ও খবর — দাম/স্টক বদলায় না</div></div></div>
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={() => setTtsOn((v) => !v)} aria-label="কণ্ঠে শোনান" className={`flex h-9 w-9 items-center justify-center rounded-full text-[11px] font-black ${ttsOn ? 'bg-brand-light text-white' : 'bg-surface-muted text-muted'}`}>{ttsOn ? 'ON' : 'OFF'}</button>
                <button type="button" onClick={snooze2h} className="h-9 rounded-full bg-surface-muted px-2.5 font-body text-[11px] font-extrabold text-muted">চুপ</button>
                <button type="button" onClick={() => setOpen(false)} aria-label="বন্ধ করুন" className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-ink shadow-sh1">×</button>
              </div>
            </div>
            <div className="flex shrink-0 gap-1 border-b border-border-base/60 p-2">
              <button type="button" onClick={() => setTab('chat')} className={`h-10 flex-1 rounded-full font-body text-[12.5px] font-extrabold ${tab === 'chat' ? 'bg-brand-light text-white' : 'bg-surface-muted text-muted'}`}>কথা ও খবর</button>
              <button type="button" onClick={() => setTab('tools')} className={`h-10 flex-1 rounded-full font-body text-[12.5px] font-extrabold ${tab === 'tools' ? 'bg-brand-light text-white' : 'bg-surface-muted text-muted'}`}>টুলস ও পরামর্শ</button>
            </div>
            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-4">
              {tab === 'chat' ? (
                <>
                  {snap && snap.alerts.length > 0 && <div className="flex flex-wrap gap-1.5">{snap.alerts.slice(0, 5).map((a) => <Link key={a.id} href={a.href} onClick={() => setOpen(false)} className={`rounded-full px-2.5 py-1 font-body text-[11px] font-extrabold ${a.level === 'red' ? 'bg-red-50 text-danger' : a.level === 'amber' ? 'bg-amber-50 text-[#92400E]' : 'bg-brand-light/10 text-[#0F6FC6]'}`}>{a.title}</Link>)}</div>}
                  {msgs.map((m, i) => <div key={i} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}><div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 font-body text-[13px] font-medium leading-relaxed ${m.role === 'user' ? 'bg-brand-light text-white' : 'bg-surface-muted text-ink'}`}>{m.text}</div>{m.href && <Link href={m.href} onClick={() => setOpen(false)} className="mt-1 font-body text-[11px] font-extrabold text-[#0F6FC6] underline">পেজে যান →</Link>}</div>)}
                </>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-2xl border border-border-base/80 p-3 space-y-2">
                    <div className="font-body text-[12.5px] font-black text-ink">ছবি → ক্যাপশন (Vision)</div>
                    <input value={visionPid} onChange={(e) => setVisionPid(e.target.value)} placeholder="প্রোডাক্ট ID (ঐচ্ছিক)" inputMode="numeric" className="h-10 w-full rounded-full border border-border-base px-3 font-body text-[12.5px]" />
                    <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setBusy(true); const fd = new FormData(); fd.set('file', f); if (visionPid) fd.set('productId', visionPid); try { setVision(await captionFromPhoto(fd)); } finally { setBusy(false); } }} />
                    <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="h-11 w-full rounded-full bg-brand-light font-body text-[12.5px] font-black text-white">{busy ? 'বিশ্লেষণ হচ্ছে…' : 'ছবি বেছে ক্যাপশন নিন'}</button>
                    {vision && <div className="space-y-1.5 rounded-xl bg-surface-muted p-2.5 font-body text-[11.5px]"><div className="font-extrabold text-ink">{vision.topic || vision.detectedItem}</div><pre className="whitespace-pre-wrap font-body text-[11.5px]">{vision.captions.facebook}</pre>{vision.notes.map((n, i) => <div key={i} className="font-bold text-[#92400E]">{n.text}</div>)}</div>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { setPricing(await getPricingAndBadgeAdvisories()); } finally { setBusy(false); } }} className="h-11 flex-1 rounded-full border border-brand-light/40 bg-brand-light/10 px-3 font-body text-[12px] font-extrabold text-ink">দাম ও ব্যাজ পরামর্শ</button>
                    <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { const c = await getUpcomingCalendar(); setCalText(`${c.season.season} (${c.season.categories.join(', ')}) · ` + c.events.map((e) => `${e.event.name} (${e.daysAway === 0 ? 'আজ' : `${e.daysAway} দিন`})`).join(', ')); } finally { setBusy(false); } }} className="h-11 flex-1 rounded-full border border-brand-light/40 bg-brand-light/10 px-3 font-body text-[12px] font-extrabold text-ink">ইভেন্ট ও শুক্রবার</button>
                  </div>
                  {calText && <div className="rounded-xl bg-brand-light/10 p-3 font-body text-[12px] font-semibold text-ink">{calText}</div>}
                  {pricing && <div className="space-y-1.5">{pricing.slice(0, 8).map((p) => <div key={p.productId} className="rounded-xl border border-border-base/70 p-2.5 font-body text-[11.5px]"><div className="font-extrabold text-ink">#{p.productId} {p.name} (৳{p.price})</div><div className="text-muted">{p.flags.join(' · ')} — {p.suggestion}</div></div>)}</div>}
                  <div className="rounded-2xl border border-border-base/80 p-3 space-y-2">
                    <div className="font-body text-[12.5px] font-black text-ink">বাজারদর ও রিভিউ চেক</div>
                    <div className="flex gap-1.5"><input value={marketId} onChange={(e) => setMarketId(e.target.value)} placeholder="প্রোডাক্ট ID" inputMode="numeric" className="h-10 min-w-0 flex-1 rounded-full border border-border-base px-3 font-body text-[12.5px]" /><button type="button" disabled={busy || !marketId} onClick={async () => { setBusy(true); try { setMarket(await getMarketIntel(Number(marketId))); } finally { setBusy(false); } }} className="h-10 rounded-full bg-brand-light px-4 font-body text-[12px] font-black text-white">খুঁজুন</button></div>
                    {market && <div className="space-y-1 rounded-xl bg-surface-muted p-2.5 font-body text-[11.5px]"><div className="font-bold text-ink">{market.summary}</div>{market.prices.map((pr, i) => <a key={i} href={pr.url} target="_blank" rel="noopener noreferrer" className="block text-[#0F6FC6] underline">{pr.shop}: ৳{pr.priceBdt} ({pr.dateNote})</a>)}{market.auditNotes.map((n, i) => <div key={i} className="text-danger">{n}</div>)}</div>}
                  </div>
                </div>
              )}
            </div>
            {tab === 'chat' && (
              <div className="flex shrink-0 items-center gap-2 border-t border-border-base/60 px-3 pt-2.5" style={{ paddingBottom: 'calc(14px + env(safe-area-inset-bottom, 0px))' }}>
                <button type="button" onClick={startVoice} aria-label="বাংলায় বলুন" className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${listening ? 'bg-danger text-white' : 'bg-brand-light/15 text-[#0F6FC6]'}`}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-5 w-5"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5" /></svg></button>
                <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void send(input)} placeholder="পান্ডাকে জিজ্ঞেস করুন..." className="h-11 min-w-0 flex-1 rounded-full border border-border-base bg-surface-muted/50 px-4 font-body text-[13px]" />
                <button type="button" disabled={busy || !input.trim()} onClick={() => void send(input)} className="h-11 shrink-0 rounded-full bg-brand-light px-4 font-body text-[12.5px] font-black text-white disabled:opacity-50">পাঠান</button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
