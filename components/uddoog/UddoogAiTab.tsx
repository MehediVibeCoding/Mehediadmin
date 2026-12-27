'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/admin/Toast';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { SelectBox } from '@/components/common/FormField';
import {
  enqueueAi, getAiDetail, getAiState, publishAi, publishAllGreen, removeAiJob, revertAi, runAiStep, saveAiConfig, saveAiDraft, testAiConnections,
  reviseAiWithNote,
  type AiDetail, type AiRow,
} from '@/app/actions/aiContent';
import type { AiConfig, ProductContent } from '@/lib/aiContent/types';
import { BTN as PRIMARY, BTN_DANGER, BTN_LIGHT as GHOST, BTN_SKY, CARD, Chips, Empty, Icon, Loading, PANEL, Pill, SearchBox, Thumb, Toggle as Switch, taka } from './ui';

type View = 'review' | 'queue' | 'done' | 'settings';
type Ask = { title: string; message: string; label: string; tone?: 'danger' | 'brand'; run: () => void };

const friendly = (e: string) => {
  const tag = e.match(/^\[(Key \d+)\]\s*/)?.[1];
  const msg = /HTTP (429|503)/.test(e) ? 'Google এখন ব্যস্ত, নিজে থেকেই আবার চেষ্টা হবে' : /সময় শেষ|সংযোগ ব্যর্থ/.test(e) ? 'উত্তর আসতে দেরি হয়েছে, আবার চেষ্টা হবে' : e.slice(0, 120);
  return tag && !msg.startsWith(`[${tag}]`) ? `[${tag}] ${msg}` : msg;
};
type State = { config: AiConfig; rows: AiRow[] };

const FIELD = 'w-full rounded-2xl border border-border-base/90 bg-white px-4 py-3 font-body text-[13.5px] font-medium leading-relaxed text-ink focus:border-brand-light';

const FLAG = {
  green: { tone: 'green' as const, label: 'সব ঠিক', box: 'bg-success/10 text-ink' },
  yellow: { tone: 'amber' as const, label: 'একটু দেখুন', box: 'bg-amber-50 text-[#92400E]' },
  red: { tone: 'red' as const, label: 'অবশ্যই দেখুন', box: 'bg-red-50 text-danger' },
};
const STATUS: Record<AiRow['status'], string> = {
  new: 'লাইনে নেই', queued: 'লেখার অপেক্ষায়', written: 'অডিটের অপেক্ষায়', ready: 'অনুমোদনের অপেক্ষায়', published: 'প্রকাশিত', failed: 'ব্যর্থ',
};

const STAGE = { writing: 'এখন লেখা হচ্ছে', auditing: 'এখন যাচাই হচ্ছে', waiting: 'একটু পরে আবার' };

// ─────────── খসড়া ⇄ লেখার ঘর ───────────
type Form = Record<keyof Required<ProductContent>, string>;
const toForm = (d: ProductContent): Form => ({
  ...d,
  name: d.name || '',
  cats: (d.cats || []).join(', '),
  color_name: d.color_name || '',
  color_swatch: d.color_swatch || '',
  brand: d.brand || '',
  badge: d.badge || '',
  old: d.old ? String(d.old) : '',
  img_alts: (d.img_alts || []).join('\n'),
  features: d.features.join('\n'),
  specs: Object.entries(d.specs).map(([k, v]) => `${k}: ${v}`).join('\n'),
  info_boxes: d.info_boxes.map((b) => `${b.title}\n${b.body}`).join('\n\n'),
  faqs: d.faqs.map((f) => `${f.q}\n${f.a}`).join('\n\n'),
});
const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const blocks = (s: string) => s.split(/\n\s*\n/).map(lines).filter((b) => b.length > 1);
const fromForm = (f: Form): ProductContent => ({
  ...f,
  cats: f.cats.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
  old: Number(f.old.replace(/[^0-9]/g, '')) || 0,
  img_alts: lines(f.img_alts),
  features: lines(f.features),
  specs: Object.fromEntries(lines(f.specs).filter((l) => l.includes(':')).map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()])),
  info_boxes: blocks(f.info_boxes).map((b) => ({ title: b[0], body: b.slice(1).join('\n') })),
  faqs: blocks(f.faqs).map((b) => ({ q: b[0], a: b.slice(1).join(' ') })),
});

const FIELDS: [keyof ProductContent, string, number][] = [
  ['name', 'ইংরেজি নাম', 2], ['cats', 'ক্যাটাগরি (কমা দিয়ে, প্রথমটা প্রধান)', 1], ['color_name', 'রং', 1], ['color_swatch', 'রঙের কোড (#RRGGBB)', 1],
  ['img_alts', 'ছবির alt (প্রতি লাইনে একটা, ছবির ক্রমে)', 4],
  ['name_bn', 'বাংলা নাম', 1], ['brand', 'ব্র্যান্ড', 1], ['old', 'পুরনো (কাটা) দাম', 1], ['desc_text', 'হিরো বিবরণ', 9], ['features', 'ফিচার (প্রতি লাইনে একটা)', 8], ['specs', 'স্পেসিফিকেশন (Key: Value)', 7],
  ['quick_specs_text', 'এক নজরে', 2], ['packaging_content', 'প্যাকেজিং', 4], ['power_info', 'পাওয়ার / কানেকশন', 3],
  ['info_boxes', 'অতিরিক্ত তথ্য (প্রথম লাইন শিরোনাম, ফাঁকা লাইনে আলাদা)', 8], ['faqs', 'FAQ (প্রশ্ন, পরের লাইনে উত্তর)', 8],
  ['meta_title', 'Meta Title', 2], ['meta_description', 'Meta Description', 3], ['og_description', 'OG Description', 2],
];

function Preview({ d, price, images, warranty }: { d: ProductContent; price: number; images: string[]; warranty: string }) {
  const H = ({ t }: { t: string }) => <div className="mb-1.5 mt-4 font-body text-[14px] font-black text-brand-light">{t}</div>;
  const P = 'whitespace-pre-line font-body text-[14px] leading-[1.8] text-ink/85';
  return (
    <div>
      <div className="font-body text-[15px] font-black text-ink">{d.name_bn}</div>
      {d.name && <div className="font-body text-[13px] font-semibold text-ink/75">{d.name}</div>}
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-body text-[12.5px] font-semibold text-muted">
        <span>ক্যাটাগরি: {d.cats?.join(', ') || 'নেই'}</span>
        <span className="flex items-center gap-1.5">রং: {d.color_swatch && <i className="inline-block h-3.5 w-3.5 rounded-full border border-border-base" style={{ background: d.color_swatch }} />}{d.color_name || 'নেই'}</span>
        <span>ওয়ারেন্টি: {warranty || 'নেই'}</span>
      </div>
      {images.length > 0 && (
        <div className="mt-2 flex gap-2 overflow-x-auto">
          {images.map((src, i) => (
            <figure key={src} className="w-24 shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt={d.img_alts?.[i] || ''} className="h-24 w-24 rounded-xl border border-border-base object-cover" />
              <figcaption className="mt-1 font-body text-[10.5px] leading-snug text-muted">{d.img_alts?.[i] || 'alt নেই'}</figcaption>
            </figure>
          ))}
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-2 font-body text-[13px]">
        <b className="text-[16px] font-black text-ink">{taka(price)}</b>
        {d.old > price && <s className="font-semibold text-muted">{taka(d.old)}</s>}
        {d.badge && <Pill tone="sky">{d.badge}</Pill>}
        <span className="font-semibold text-muted">ব্র্যান্ড: {d.brand || 'নেই'}</span>
      </div>
      {d.quick_specs_text && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {d.quick_specs_text.split('•').map((q, i) => <span key={i} className="rounded-full bg-brand-light/10 px-2.5 py-1 text-[11.5px] font-bold text-ink">{q.trim()}</span>)}
        </div>
      )}
      <H t="বিস্তারিত বিবরণ" /><div className={P}>{d.desc_text}</div>
      <H t="প্রধান ফিচারস" />
      {d.features.map((f, i) => {
        const [head, ...rest] = f.split(' — ');
        return <div key={i} className={`${P} mb-1.5`}><b>{head.replace(/\*\*/g, ' ')}</b><br />{rest.join(' ')}</div>;
      })}
      <H t="স্পেসিফিকেশন" />
      <div className="overflow-hidden rounded-xl border border-border-base">
        {Object.entries(d.specs).map(([k, v]) => (
          <div key={k} className="flex gap-3 border-b border-border-base/60 px-3 py-2 font-body text-[13px] last:border-b-0">
            <span className="w-[38%] shrink-0 font-bold text-ink">{k}</span><span className="text-ink/80">{v}</span>
          </div>
        ))}
      </div>
      {d.power_info && <><H t="পাওয়ার / কানেকশন" /><div className={P}>{d.power_info}</div></>}
      {d.packaging_content && <><H t="প্যাকেজিং" /><div className={P}>{d.packaging_content}</div></>}
      {d.info_boxes.length > 0 && <H t="অতিরিক্ত তথ্য" />}
      {d.info_boxes.map((b, i) => <div key={i} className="mb-2 rounded-xl bg-surface-muted p-3"><b className="text-[13.5px] text-ink">{b.title}</b><div className={P}>{b.body}</div></div>)}
      {d.faqs.length > 0 && <H t="প্রশ্নোত্তর" />}
      {d.faqs.map((f, i) => <div key={i} className={`${P} mb-2`}><b>{f.q}</b><br />{f.a}</div>)}
      <H t="গুগলে যেমন দেখাবে" />
      <div className="rounded-xl border border-border-base p-3">
        <div className="font-body text-[14px] font-bold text-brand-light">{d.meta_title}</div>
        <div className="font-body text-[12.5px] text-muted">{d.meta_description}</div>
      </div>
    </div>
  );
}

function ReviewModal({
  row,
  onClose,
  reload,
  ask,
}: {
  row: AiRow;
  onClose: () => void;
  reload: () => Promise<void>;
  ask: (a: Ask) => void;
}) {
  const { showToast } = useToast();
  const [detail, setDetail] = useState<AiDetail | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [chatNote, setChatNote] = useState('');
  const [revising, setRevising] = useState(false);
  const load = useCallback(async () => setDetail(await getAiDetail(row.productId)), [row.productId]);
  useEffect(() => { load(); }, [load, row.status]);

  const act = async (fn: () => Promise<{ ok: boolean; message: string }>) => {
    setBusy(true);
    try {
      const r = await fn();
      showToast(r.message === 'প্রোডাক্টে বসেছে' ? 'অনুমোদিত। লাইভ করতে উপরের “এখনই প্রকাশ করুন” চাপুন' : r.message);
      if (r.ok) { setForm(null); await reload(); await load(); if (r.message === 'প্রোডাক্টে বসেছে') onClose(); }
    } catch {
      showToast('সংযোগ ব্যর্থ, আবার চেষ্টা করুন');
    } finally {
      setBusy(false);
    }
  };
  const publish = () => act(async () => {
    const r = await publishAi(row.productId);
    if (r.needsForce) ask({ title: 'হাতে বদলানো হয়েছে', message: `${r.message}। তবু খসড়াটা বসাবেন?`, label: 'বসান', run: () => void act(() => publishAi(row.productId, true)) });
    return r;
  });

  const handleRevise = async (noteText: string) => {
    const text = noteText.trim();
    if (!text) return;
    setRevising(true);
    try {
      const r = await reviseAiWithNote(row.productId, text);
      showToast(r.message);
      if (r.ok) {
        setChatNote('');
        await reload();
        await load();
      }
    } catch {
      showToast('AI রিভিশন ব্যর্থ হয়েছে, আবার চেষ্টা করুন');
    } finally {
      setRevising(false);
    }
  };

  const CHIPS = ['হিরো বিবরণ ছোট করো', 'কালার নাম যোগ করো', 'স্পেক ঠিক করো', 'বুলেট পয়েন্ট সংক্ষেপ করো'];

  const d = detail?.draft ?? null;
  return (
    <div className="animate-soft-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-ink/45 backdrop-blur-[3px] md:items-center md:p-5" onClick={(e) => e.target === e.currentTarget && !busy && !revising && onClose()} role="dialog" aria-modal="true">
      <div className="animate-sheet-up flex max-h-[94dvh] w-full max-w-[700px] flex-col overflow-hidden rounded-t-[30px] bg-white shadow-[0_-12px_50px_rgba(26,26,26,0.22)] md:max-h-[90dvh] md:rounded-[28px] md:shadow-[0_24px_70px_rgba(26,26,26,0.28)]">
        <div className="shrink-0 border-b border-brand-light/20 bg-gradient-to-b from-brand-light/[0.12] to-white px-5 pb-3 pt-2.5 md:pt-4">
          <div className="mx-auto mb-2 h-1.5 w-11 rounded-full bg-brand-light/30 md:hidden" />
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="font-body text-[11px] font-extrabold uppercase tracking-wider text-brand-light">খসড়া অনুমোদন ও সম্পাদনা</div>
              <h3 className="line-clamp-1 font-body text-[18px] font-black text-ink">{row.name}</h3>
            </div>
            <button type="button" onClick={onClose} disabled={busy || revising} aria-label="বন্ধ করুন" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-ink shadow-sh1 transition-all active:scale-90">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {!detail ? (
            <div className="py-12 text-center font-body text-[13px] text-muted">খুলছে…</div>
          ) : (
            <>
              {detail.notes.length > 0 && (
                <div className="space-y-1.5">
                  {detail.notes.map((n, i) => (
                    <div key={i} className={`rounded-xl px-3 py-2 font-body text-[12.5px] font-semibold ${FLAG[n.level].box}`}>{n.text}</div>
                  ))}
                </div>
              )}
              {d && form ? (
                <div className="mt-3 space-y-3">
                  {FIELDS.map(([key, label, rows]) => (
                    <label key={key} className="block">
                      <span className="mb-1 block font-body text-[12px] font-extrabold text-ink">{label}</span>
                      <textarea rows={rows} className={FIELD} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
                    </label>
                  ))}
                  <div>
                    <span className="mb-1 block font-body text-[12px] font-extrabold text-ink">ব্যাজ</span>
                    <SelectBox value={form.badge} onChange={(v) => setForm({ ...form, badge: v })}>
                      <option value="">নেই</option>
                      {['HOT', 'NEW', 'SALE', 'OFFER'].map((b) => <option key={b} value={b}>{b}</option>)}
                    </SelectBox>
                  </div>
                </div>
              ) : d ? <div className="mt-2"><Preview d={d} price={row.price} images={detail.images} warranty={detail.warranty} /></div> : null}

              {detail.sources.length > 0 && !form && (
                <div className="mt-4 font-body text-[12px] text-muted">
                  তথ্যসূত্র: {detail.sources.map((u, i) => <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="mr-2 font-bold text-brand-light underline">{i + 1}</a>)}
                </div>
              )}
              {detail.writer && <div className="mt-2 font-body text-[11px] text-muted">লিখেছে {detail.writer}{detail.auditor ? ` · অডিট ${detail.auditor}` : ''}</div>}

              {/* 💬 AI চ্যাট / রিভিশন নির্দেশনা বক্স */}
              {d && !form && (
                <div className="mt-5 rounded-2xl border border-brand-light/40 bg-brand-light/[0.08] p-3.5">
                  <div className="font-body text-[12px] font-black text-ink">AI-কে নির্দেশনা দিয়ে খসড়া শুধরে নিন:</div>
                  <div className="no-scrollbar -mx-1 mt-2 flex gap-1.5 overflow-x-auto px-1 pb-1">
                    {CHIPS.map((c) => (
                      <button key={c} type="button" disabled={revising} onClick={() => void handleRevise(c)} className="flex h-7 shrink-0 items-center rounded-full border border-brand-light/30 bg-white px-2.5 font-body text-[11px] font-extrabold text-ink transition-colors hover:bg-brand-light hover:text-white">
                        {c}
                      </button>
                    ))}
                  </div>
                  <div className="mt-2 flex gap-1.5">
                    <input value={chatNote} onChange={(e) => setChatNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void handleRevise(chatNote); }} placeholder="যেমন: 'হিরো বিবরণ আরেকটু প্রাণবন্ত করো'..." disabled={revising} className="h-10 min-w-0 flex-1 rounded-full border border-border-base bg-white px-3.5 font-body text-[12.5px] font-medium text-ink outline-none focus:border-brand-light" />
                    <button type="button" disabled={revising || !chatNote.trim()} onClick={() => void handleRevise(chatNote)} className={`${PRIMARY} h-10 px-4 text-[12px]`}>
                      {revising ? 'হচ্ছে…' : 'বদলান'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="shrink-0 border-t border-border-base/70 bg-white px-5 pt-3" style={{ paddingBottom: 'calc(16px + env(safe-area-inset-bottom, 0px))' }}>
          <div className="flex flex-wrap gap-2">
            {form ? (
              <>
                <button type="button" disabled={busy} className={`${PRIMARY} flex-1`} onClick={() => {
                  // ":" ছাড়া স্পেক লাইন চুপচাপ হারাতে দেওয়া হয় না
                  const bad = lines(form.specs).filter((l) => !l.includes(':'));
                  if (bad.length) { showToast(`স্পেকের এই লাইনে ":" নেই: ${bad[0].slice(0, 40)}`); return; }
                  void act(() => saveAiDraft(row.productId, fromForm(form)));
                }}>খসড়া সেভ</button>
                <button type="button" className={GHOST} onClick={() => setForm(null)}>বাতিল</button>
              </>
            ) : (
              <>
                {row.status === 'ready' && <button type="button" disabled={busy || revising} className={`${PRIMARY} flex-1`} onClick={publish}>{row.hidden ? 'অনুমোদন ও প্রকাশ' : 'নতুন লেখা বসান'}</button>}
                {d && ['ready', 'published'].includes(row.status) && <button type="button" className={BTN_SKY} onClick={() => setForm(toForm({ ...d }))}>হাতে ঠিক করুন</button>}
                <button type="button" disabled={busy || revising} className={GHOST}
                  onClick={() => {
                    const again = () => void act(() => enqueueAi([row.productId]));
                    if (!d) again();
                    else ask({ title: 'নতুন করে লেখাবেন?', message: 'এই খসড়া মুছে নতুন করে লেখা হবে।', label: 'আবার লেখাও', tone: 'brand', run: again });
                  }}>আবার লেখাও</button>
                {detail?.canRevert && <button type="button" disabled={busy || revising} className={GHOST} onClick={() => act(() => revertAi(row.productId))}>আগের লেখা ফেরত</button>}
                {(['queued', 'written', 'ready', 'failed'].includes(row.status) || (row.status === 'new' && row.hidden)) && (
                  <button type="button" disabled={busy} className={BTN_DANGER}
                    onClick={() => ask({ title: 'লাইন থেকে সরাবেন?', message: row.hidden ? 'অপ্রকাশিত খসড়া মুছে যাবে, প্রোডাক্টটা Uddoog তালিকায় ফিরে যাবে।' : 'অপ্রকাশিত খসড়া মুছে যাবে।', label: 'সরান', run: () => void act(() => removeAiJob(row.productId)) })}>
                    <Icon name="trash" />সরান
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function UddoogAiTab({ onChanged }: { onChanged: () => void }) {
  const { showToast } = useToast();
  const [state, setState] = useState<State | null>(null);
  const [view, setView] = useState<View>('review');
  const [open, setOpen] = useState<number | null>(null);
  const [limit, setLimit] = useState(20);
  const [search, setSearch] = useState('');
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState('');
  const [asking, setAsking] = useState<Ask | null>(null);
  const [tests, setTests] = useState<{ name: string; ok: boolean; detail: string }[] | null>(null);
  const [testing, setTesting] = useState(false);
  const stop = useRef(false);

  const reload = useCallback(async () => {
    try { setState(await getAiState()); onChanged(); } catch { showToast('তালিকা আনা যায়নি'); }
  }, [showToast, onChanged]);
  useEffect(() => { reload(); return () => { stop.current = true; }; }, [reload]);

  // পেছনে কাজ চললে তালিকা নিজে থেকে তাজা থাকে
  const auto = state?.config.auto;
  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, 30_000);
    return () => clearInterval(t);
  }, [auto, reload]);

  if (!state) return <Loading />;
  const { config, rows } = state;
  const count = (s: AiRow['status'][]) => rows.filter((r) => s.includes(r.status)).length;
  const failed = count(['failed']);

  const setCfg = async (patch: Partial<AiConfig>) => {
    setState({ rows, config: { ...config, ...patch } });
    const r = await saveAiConfig(patch);
    if (!r.ok) { showToast(r.message); reload(); }
  };

  // পেজ খোলা থাকা অবস্থায় একটা একটা করে চালায়
  const run = async () => {
    stop.current = false;
    setRunning(true);
    let errors = 0;
    try {
      while (!stop.current) {
        const r = await runAiStep();
        setLog(r.message);
        await reload();
        if (r.state === 'idle' || r.state === 'paused') break;
        errors = r.state === 'error' ? errors + 1 : 0;
        if (errors >= 3) break;
        await new Promise((ok) => setTimeout(ok, 4000));
      }
    } catch {
      setLog('সংযোগ কেটে গেছে। আবার "চালান" চাপুন।');
    } finally {
      setRunning(false);
    }
  };

  const inView = rows.filter((r) =>
    view === 'review' ? r.status === 'ready' : view === 'done' ? r.status === 'published' : ['queued', 'written', 'failed'].includes(r.status) || (r.status === 'new' && r.hidden),
  ).filter((r) => r.name.toLowerCase().includes(search.trim().toLowerCase()));
  if (view === 'review') {
    const rank = { red: 0, yellow: 1, green: 2 };
    inView.sort((a, b) => rank[a.flag ?? 'yellow'] - rank[b.flag ?? 'yellow']);
  }
  const green = rows.filter((r) => r.status === 'ready' && r.flag === 'green').length;
  const publishGreen = async () => {
    setRunning(true);
    try { showToast((await publishAllGreen()).message); await reload(); }
    catch { showToast('সংযোগ ব্যর্থ, আবার চেষ্টা করুন'); }
    finally { setRunning(false); }
  };

  return (
    <div className="space-y-3">
      <div className={PANEL}>
        <Switch on={config.auto} onClick={() => setCfg({ auto: !config.auto })}
          label={config.auto ? 'নিজে নিজে চলছে' : 'অটো বন্ধ'} sub={config.auto ? 'পেজ বন্ধ থাকলেও লাইনের লেখা হতে থাকবে' : 'চালু করলে বসে থাকতে হবে না'} />
        <div className="flex gap-2 border-t border-border-base/60 pt-3">
          <button type="button" onClick={running ? () => { stop.current = true; setLog('চলতি ধাপ শেষ হলে থামবে…'); } : run} className={`${running ? GHOST : PRIMARY} flex-1`}>{running ? 'থামান' : 'এখনই চালান'}</button>
          <button type="button" aria-label="সেটিংস" aria-pressed={view === 'settings'} onClick={() => setView(view === 'settings' ? 'review' : 'settings')} className={view === 'settings' ? PRIMARY : GHOST}><Icon name="sliders" /></button>
        </div>
        {log && <div className="mt-2 break-words font-body text-[12px] font-semibold text-muted">{friendly(log)}</div>}
      </div>

      {view === 'settings' ? (
        <div className="space-y-3">
          <div className={`${PANEL} divide-y divide-border-base/60`}>
            <Switch on={config.search} onClick={() => setCfg({ search: !config.search })} label="ওয়েব সার্চ" sub="Tavily দিয়ে ৪ অ্যাঙ্গেলে প্রোডাক্টের তথ্য খোঁজা (প্রতি প্রোডাক্টে ৪ ক্রেডিট)" />
            <Switch on={config.audit} onClick={() => setCfg({ audit: !config.audit })} label="দ্বিতীয় AI দিয়ে অডিট" sub="বন্ধ করলে শুধু কোডের যাচাই হবে" />
          </div>
          <div className={`${PANEL} space-y-3`}>
            <label className="block">
              <span className="mb-1 block font-body text-[13px] font-extrabold text-ink">নিয়মের খাতা</span>
              <textarea rows={7} className={FIELD} defaultValue={config.rules} onBlur={(e) => e.target.value !== config.rules && setCfg({ rules: e.target.value })} />
              <span className="font-body text-[11.5px] text-muted">প্রতিটা লেখার সাথে AI এটা পড়ে। ঘরের বাইরে চাপলে সেভ হয়।</span>
              <button type="button" className={`${PRIMARY} mt-2`}>নিয়ম সেভ করুন</button>
            </label>
            {([['model1', 'প্রথম মডেল', 'ফাঁকা = Helium'], ['model2', 'দ্বিতীয় মডেল', 'ফাঁকা = Hydrogen']] as const).map(([k, l, ph]) => (
              <label key={k} className="block">
                <span className="mb-1 block font-body text-[12px] font-extrabold text-ink">{l}</span>
                <input className={FIELD} placeholder={ph} defaultValue={config[k]} onBlur={(e) => e.target.value !== config[k] && setCfg({ [k]: e.target.value })} />
              </label>
            ))}
          </div>
          <div className={PANEL}>
            <button type="button" disabled={testing} className={`${BTN_SKY} w-full`} onClick={async () => { setTesting(true); try { setTests(await testAiConnections()); } finally { setTesting(false); } }}>
              {testing ? 'পরীক্ষা হচ্ছে…' : 'তিনটা সংযোগ পরীক্ষা করুন'}
            </button>
            {tests?.map((t) => (
              <div key={t.name} className={`mt-2 break-words rounded-xl px-3 py-2 font-body text-[12.5px] font-semibold ${t.ok ? FLAG.green.box : FLAG.red.box}`}>
                <b>{t.name}{t.ok ? '' : ' ব্যর্থ'}:</b> {t.detail}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
          <Chips<View> value={view} onChange={(v) => { setView(v); setOpen(null); setLimit(20); }} items={[
            { id: 'review', label: 'অনুমোদন', count: count(['ready']) },
            { id: 'queue', label: 'লাইনে', count: count(['queued', 'written', 'failed']) + rows.filter((r) => r.status === 'new' && r.hidden).length },
            { id: 'done', label: 'প্রকাশিত', count: count(['published']) },
          ]} />
          {failed > 0 && view === 'queue' && <div className="rounded-2xl bg-red-50 px-3.5 py-2.5 font-body text-[12px] font-bold text-danger">{failed}টা তিনবার চেষ্টার পর থেমে আছে। খুলে “আবার লেখাও” চাপুন।</div>}
          <div className="flex"><SearchBox value={search} onChange={setSearch} placeholder="নাম দিয়ে খুঁজুন" /></div>
          {view === 'review' && green > 0 && (
            <button type="button" disabled={running} className={`${PRIMARY} w-full`}
              onClick={() => setAsking({ title: 'একসাথে বসাবেন?', message: `সবুজ চিহ্নের ${Math.min(green, 10)}টা খসড়া বসবে।`, label: 'বসান', tone: 'brand', run: () => void publishGreen() })}>
              সবুজ {green}টা একসাথে প্রকাশ
            </button>
          )}
          {inView.length === 0 && <Empty title="এখানে এখন কিছু নেই" />}
          {inView.slice(0, limit).map((r) => {
            const flag = r.status === 'ready' && r.flag ? FLAG[r.flag] : null;
            return (
              <article key={r.productId} className={CARD}>
                <button type="button" onClick={() => setOpen(r.productId)} className="flex w-full items-start gap-2.5 p-3 text-left">
                  <Thumb src={r.image} />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 font-body text-[13px] font-extrabold leading-snug text-ink">{r.name}</span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-1.5 font-body text-[11px] font-semibold text-muted">
                      #{r.productId}
                      <Pill tone={r.status === 'failed' ? 'red' : r.stage ? 'sky' : 'gray'}>{r.stage ? STAGE[r.stage] : STATUS[r.status]}</Pill>
                      {flag && <Pill tone={flag.tone}>{flag.label}</Pill>}
                    </span>
                    {r.error && <span className="mt-1 block break-words text-[11px] font-semibold text-danger">{friendly(r.error)}</span>}
                  </span>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className={`mt-1 h-4 w-4 shrink-0 text-brand-light transition-all duration-brand ${open === r.productId ? 'rotate-180' : ''}`}><path d="m6 9 6 6 6-6" /></svg>
                </button>
              </article>
            );
          })}
          {open !== null && inView.find((r) => r.productId === open) && (
            <ReviewModal row={inView.find((r) => r.productId === open)!} onClose={() => setOpen(null)} reload={reload} ask={setAsking} />
          )}
          {inView.length > limit && <button type="button" className={`${GHOST} w-full`} onClick={() => setLimit(limit + 20)}>আরও দেখুন</button>}
        </>
      )}

      {asking && (
        <ConfirmDialog title={asking.title} message={asking.message} confirmLabel={asking.label} tone={asking.tone ?? 'danger'}
          onConfirm={() => { const a = asking; setAsking(null); a.run(); }} onCancel={() => setAsking(null)} />
      )}
    </div>
  );
}
