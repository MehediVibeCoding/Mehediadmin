'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/admin/Toast';
import {
  enqueueAi, getAiDetail, getAiState, publishAi, removeAiJob, revertAi, runAiStep, saveAiConfig, saveAiDraft, testAiConnections,
  type AiDetail, type AiRow,
} from '@/app/actions/aiContent';
import type { AiConfig, ProductContent } from '@/lib/aiContent/types';

type View = 'review' | 'queue' | 'done' | 'settings';
type State = { config: AiConfig; rows: AiRow[] };

const CARD = 'rounded-2xl border border-border-base bg-white shadow-sh1';
const BTN = 'rounded-xl px-4 py-2.5 font-body text-[13px] font-extrabold transition active:scale-[0.97] disabled:opacity-50';
const PRIMARY = `${BTN} bg-brand-grad text-white shadow-sh2`;
const GHOST = `${BTN} border border-border-base bg-white text-ink`;
const FIELD = 'w-full rounded-xl border border-border-base bg-white p-3 font-body text-[14px] leading-relaxed text-ink outline-none focus:border-brand-light';

const FLAG = {
  green: { bar: 'bg-success', chip: 'bg-emerald-50 text-emerald-700', label: 'সব ঠিক' },
  yellow: { bar: 'bg-warn', chip: 'bg-amber-50 text-amber-800', label: 'একটু দেখুন' },
  red: { bar: 'bg-danger', chip: 'bg-red-50 text-red-700', label: 'অবশ্যই দেখুন' },
};
const STATUS: Record<AiRow['status'], string> = {
  new: 'লাইনে নেই', queued: 'লেখার অপেক্ষায়', written: 'অডিটের অপেক্ষায়', ready: 'অনুমোদনের অপেক্ষায়', published: 'প্রকাশিত', failed: 'ব্যর্থ',
};

function Switch({ on, onClick, label, sub }: { on: boolean; onClick: () => void; label: string; sub: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={onClick} className="flex w-full items-center justify-between gap-3 py-3 text-left">
      <span>
        <span className="block font-body text-[13.5px] font-extrabold text-ink">{label}</span>
        <span className="block font-body text-[11.5px] font-semibold text-muted">{sub}</span>
      </span>
      <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${on ? 'bg-brand-grad' : 'bg-border-base'}`}>
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow-sh2 transition-all ${on ? 'left-6' : 'left-1'}`} />
      </span>
    </button>
  );
}

// ─────────── খসড়া ⇄ লেখার ঘর ───────────
type Form = Record<keyof ProductContent, string>;
const toForm = (d: ProductContent): Form => ({
  ...d,
  features: d.features.join('\n'),
  specs: Object.entries(d.specs).map(([k, v]) => `${k}: ${v}`).join('\n'),
  info_boxes: d.info_boxes.map((b) => `${b.title}\n${b.body}`).join('\n\n'),
  faqs: d.faqs.map((f) => `${f.q}\n${f.a}`).join('\n\n'),
});
const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const blocks = (s: string) => s.split(/\n\s*\n/).map(lines).filter((b) => b.length > 1);
const fromForm = (f: Form): ProductContent => ({
  ...f,
  features: lines(f.features),
  specs: Object.fromEntries(lines(f.specs).filter((l) => l.includes(':')).map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()])),
  info_boxes: blocks(f.info_boxes).map((b) => ({ title: b[0], body: b.slice(1).join('\n') })),
  faqs: blocks(f.faqs).map((b) => ({ q: b[0], a: b.slice(1).join(' ') })),
});

const FIELDS: [keyof ProductContent, string, number][] = [
  ['name_bn', 'বাংলা নাম', 1], ['desc_text', 'হিরো বিবরণ', 9], ['features', 'ফিচার (প্রতি লাইনে একটা)', 8], ['specs', 'স্পেসিফিকেশন (Key: Value)', 7],
  ['quick_specs_text', 'এক নজরে', 2], ['packaging_content', 'প্যাকেজিং', 4], ['power_info', 'পাওয়ার / কানেকশন', 3],
  ['info_boxes', 'অতিরিক্ত তথ্য (প্রথম লাইন শিরোনাম, ফাঁকা লাইনে আলাদা)', 8], ['faqs', 'FAQ (প্রশ্ন, পরের লাইনে উত্তর)', 8],
  ['meta_title', 'Meta Title', 2], ['meta_description', 'Meta Description', 3], ['og_description', 'OG Description', 2],
];

function Preview({ d }: { d: ProductContent }) {
  const H = ({ t }: { t: string }) => <div className="mb-1.5 mt-4 font-body text-[12px] font-black text-brand-primary">{t}</div>;
  const P = 'whitespace-pre-line font-body text-[14px] leading-[1.8] text-ink/85';
  return (
    <div>
      <div className="font-body text-[15px] font-black text-ink">{d.name_bn}</div>
      {d.quick_specs_text && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {d.quick_specs_text.split('•').map((q, i) => <span key={i} className="rounded-full bg-brand-bg/40 px-2.5 py-1 text-[11.5px] font-bold text-brand-primary">{q.trim()}</span>)}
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
        <div className="font-body text-[14px] font-bold text-info">{d.meta_title}</div>
        <div className="font-body text-[12.5px] text-muted">{d.meta_description}</div>
      </div>
    </div>
  );
}

function Detail({ row, reload }: { row: AiRow; reload: () => Promise<void> }) {
  const { showToast } = useToast();
  const [detail, setDetail] = useState<AiDetail | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setDetail(await getAiDetail(row.productId)), [row.productId]);
  useEffect(() => { load(); }, [load, row.status]);

  const act = async (fn: () => Promise<{ ok: boolean; message: string }>) => {
    setBusy(true);
    try {
      const r = await fn();
      showToast(r.message);
      if (r.ok) { setForm(null); await reload(); await load(); }
    } catch {
      showToast('সংযোগ ব্যর্থ, আবার চেষ্টা করুন');
    } finally {
      setBusy(false);
    }
  };
  const publish = () => act(async () => {
    const r = await publishAi(row.productId);
    if (r.needsForce && window.confirm(`${r.message}। তবু খসড়াটা বসাবেন?`)) return publishAi(row.productId, true);
    return r;
  });

  if (!detail) return <div className="p-4 font-body text-[13px] text-muted">খুলছে…</div>;
  const d = detail.draft;
  return (
    <div className="border-t border-border-base p-4">
      {detail.notes.length > 0 && (
        <div className="space-y-1.5">
          {detail.notes.map((n, i) => (
            <div key={i} className={`rounded-xl px-3 py-2 font-body text-[12.5px] font-semibold ${FLAG[n.level].chip}`}>{n.text}</div>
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
        </div>
      ) : d ? <div className="mt-2"><Preview d={d} /></div> : null}

      {detail.sources.length > 0 && !form && (
        <div className="mt-4 font-body text-[12px] text-muted">
          তথ্যসূত্র: {detail.sources.map((u, i) => <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="mr-2 font-bold text-info underline">{i + 1}</a>)}
        </div>
      )}
      {detail.writer && <div className="mt-1 font-body text-[11px] text-muted">লিখেছে {detail.writer}{detail.auditor ? ' · অডিট GPT-OSS' : ''}</div>}

      <div className="mt-4 flex flex-wrap gap-2">
        {form ? (
          <>
            <button type="button" disabled={busy} className={PRIMARY} onClick={() => act(() => saveAiDraft(row.productId, fromForm(form)))}>খসড়া সেভ</button>
            <button type="button" className={GHOST} onClick={() => setForm(null)}>বাতিল</button>
          </>
        ) : (
          <>
            {row.status === 'ready' && <button type="button" disabled={busy} className={PRIMARY} onClick={publish}>✓ প্রোডাক্টে বসান</button>}
            {d && ['ready', 'published'].includes(row.status) && <button type="button" className={GHOST} onClick={() => setForm(toForm(d))}>✎ হাতে ঠিক করুন</button>}
            <button type="button" disabled={busy} className={GHOST} onClick={() => act(() => enqueueAi([row.productId]))}>↻ আবার লেখাও</button>
            {detail.canRevert && <button type="button" disabled={busy} className={GHOST} onClick={() => act(() => revertAi(row.productId))}>↩ আগের লেখা ফেরত</button>}
            {['queued', 'written', 'failed'].includes(row.status) && <button type="button" disabled={busy} className={GHOST} onClick={() => act(() => removeAiJob(row.productId))}>লাইন থেকে সরান</button>}
          </>
        )}
      </div>
    </div>
  );
}

export default function UddoogAiTab() {
  const { showToast } = useToast();
  const [state, setState] = useState<State | null>(null);
  const [view, setView] = useState<View>('queue');
  const [open, setOpen] = useState<number | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [limit, setLimit] = useState(30);
  const [search, setSearch] = useState('');
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState('');
  const [tests, setTests] = useState<{ name: string; ok: boolean; detail: string }[] | null>(null);
  const [testing, setTesting] = useState(false);
  const stop = useRef(false);

  const reload = useCallback(async () => {
    try { setState(await getAiState()); } catch { showToast('তালিকা আনা যায়নি'); }
  }, [showToast]);
  useEffect(() => { reload(); return () => { stop.current = true; }; }, [reload]);

  if (!state) return <div className={`${CARD} p-6 text-center font-body text-[13px] text-muted`}>লোড হচ্ছে…</div>;
  const { config, rows } = state;
  const count = (s: AiRow['status'][]) => rows.filter((r) => s.includes(r.status)).length;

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

  const enqueue = async (ids: number[]) => {
    const r = await enqueueAi(ids);
    showToast(r.message);
    setPicked([]);
    await reload();
  };

  const inView = rows.filter((r) =>
    view === 'review' ? r.status === 'ready' : view === 'done' ? r.status === 'published' : ['new', 'queued', 'written', 'failed'].includes(r.status),
  ).filter((r) => r.name.toLowerCase().includes(search.trim().toLowerCase()));
  if (view === 'review') {
    const rank = { red: 0, yellow: 1, green: 2 };
    inView.sort((a, b) => rank[a.flag ?? 'yellow'] - rank[b.flag ?? 'yellow']);
  }
  const newIds = rows.filter((r) => r.status === 'new').map((r) => r.productId);

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-2xl bg-brand-grad p-4 text-white shadow-sh2">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="font-body text-[16px] font-black">AI লেখক</div>
            <div className="font-body text-[11.5px] font-semibold opacity-85">লেখে, অডিট করে, আপনার অনুমোদনের অপেক্ষায় রাখে</div>
          </div>
          <button type="button" onClick={running ? () => { stop.current = true; setLog('চলতি ধাপ শেষ হলে থামবে…'); } : run}
            className="shrink-0 rounded-xl bg-white px-4 py-2.5 font-body text-[13px] font-black text-brand-primary active:scale-[0.97]">
            {running ? '■ থামান' : '▶ এখন চালান'}
          </button>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          {([['লাইনে', count(['queued', 'written'])], ['অনুমোদনে', count(['ready'])], ['প্রকাশিত', count(['published'])]] as const).map(([l, n]) => (
            <div key={l} className="rounded-xl bg-white/15 py-2">
              <div className="font-body text-[20px] font-black">{n}</div>
              <div className="font-body text-[11px] font-bold opacity-85">{l}</div>
            </div>
          ))}
        </div>
        {log && <div className="mt-2 break-words font-body text-[12px] font-semibold opacity-90">{log}</div>}
      </div>

      <div className={`${CARD} px-4`}>
        <Switch on={config.auto} onClick={() => setCfg({ auto: !config.auto })} label="পেছনে অটো চলবে" sub="পেজ বন্ধ থাকলেও প্রতি ২ মিনিটে এক ধাপ" />
      </div>

      <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-surface-muted p-1.5">
        {([['queue', 'লাইন'], ['review', 'অনুমোদন'], ['done', 'প্রকাশিত'], ['settings', 'সেটিংস']] as const).map(([id, label]) => (
          <button key={id} type="button" onClick={() => { setView(id); setOpen(null); setLimit(30); }}
            className={`rounded-xl py-2.5 font-body text-[12.5px] font-extrabold ${view === id ? 'bg-white text-ink shadow-sh1' : 'text-muted'}`}>{label}</button>
        ))}
      </div>

      {view === 'settings' ? (
        <div className="space-y-3">
          <div className={`${CARD} divide-y divide-border-base px-4`}>
            <Switch on={config.search} onClick={() => setCfg({ search: !config.search })} label="ওয়েব সার্চ" sub="Tavily দিয়ে প্রোডাক্টের তথ্য খোঁজা (প্রতি প্রোডাক্টে ১ ক্রেডিট)" />
            <Switch on={config.audit} onClick={() => setCfg({ audit: !config.audit })} label="দ্বিতীয় AI দিয়ে অডিট" sub="বন্ধ করলে শুধু কোডের যাচাই হবে" />
            <Switch on={config.autoEnqueue} onClick={() => setCfg({ autoEnqueue: !config.autoEnqueue })} label="ইমপোর্ট হলেই লাইনে" sub="নতুন Uddoog প্রোডাক্ট নিজে থেকে যোগ হবে" />
          </div>
          <div className={`${CARD} space-y-3 p-4`}>
            <label className="block">
              <span className="mb-1 block font-body text-[13px] font-extrabold text-ink">📒 নিয়মের খাতা</span>
              <textarea rows={7} className={FIELD} defaultValue={config.rules} onBlur={(e) => e.target.value !== config.rules && setCfg({ rules: e.target.value })} />
              <span className="font-body text-[11.5px] text-muted">প্রতিটা লেখার সাথে AI এটা পড়ে। ঘরের বাইরে চাপলে সেভ হয়।</span>
            </label>
            {([['model1', 'প্রথম মডেল', 'ফাঁকা = Helium'], ['model2', 'দ্বিতীয় মডেল', 'ফাঁকা = Hydrogen']] as const).map(([k, l, ph]) => (
              <label key={k} className="block">
                <span className="mb-1 block font-body text-[12px] font-extrabold text-ink">{l}</span>
                <input className={FIELD} placeholder={ph} defaultValue={config[k]} onBlur={(e) => e.target.value !== config[k] && setCfg({ [k]: e.target.value })} />
              </label>
            ))}
          </div>
          <div className={`${CARD} p-4`}>
            <button type="button" disabled={testing} className={GHOST} onClick={async () => { setTesting(true); try { setTests(await testAiConnections()); } finally { setTesting(false); } }}>
              {testing ? 'পরীক্ষা হচ্ছে…' : '🔌 তিনটা সংযোগ পরীক্ষা করুন'}
            </button>
            {tests?.map((t) => (
              <div key={t.name} className={`mt-2 break-words rounded-xl px-3 py-2 font-body text-[12.5px] font-semibold ${t.ok ? FLAG.green.chip : FLAG.red.chip}`}>
                {t.ok ? '✓' : '✕'} {t.name}: {t.detail}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
          <input className={FIELD} placeholder="নাম দিয়ে খুঁজুন" value={search} onChange={(e) => setSearch(e.target.value)} />
          {view === 'queue' && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={PRIMARY} disabled={!picked.length} onClick={() => enqueue(picked)}>বাছাইগুলো লাইনে ({picked.length})</button>
              <button type="button" className={GHOST} disabled={!newIds.length} onClick={() => enqueue(newIds)}>বাকি সব লাইনে ({newIds.length})</button>
            </div>
          )}
          {view === 'review' && inView.length > 0 && <div className="font-body text-[12px] font-semibold text-muted">প্রোডাক্টে বসানোর পর লাইভ সাইটে পাঠাতে উপরের &quot;প্রকাশ করুন&quot; চাপুন।</div>}
          {inView.length === 0 && <div className={`${CARD} p-6 text-center font-body text-[13px] text-muted`}>এখানে এখন কিছু নেই।</div>}
          {inView.slice(0, limit).map((r) => {
            const flag = r.status === 'ready' && r.flag ? FLAG[r.flag] : null;
            return (
              <div key={r.productId} className={`${CARD} relative overflow-hidden`}>
                {flag && <span className={`absolute inset-y-0 left-0 w-1.5 ${flag.bar}`} />}
                <div className="flex items-center gap-3 p-3 pl-4">
                  {view === 'queue' && r.status === 'new' && (
                    <input type="checkbox" aria-label="বাছাই" className="h-5 w-5 accent-brand-primary" checked={picked.includes(r.productId)}
                      onChange={() => setPicked(picked.includes(r.productId) ? picked.filter((x) => x !== r.productId) : [...picked, r.productId])} />
                  )}
                  <button type="button" onClick={() => setOpen(open === r.productId ? null : r.productId)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    {r.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={r.image} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-xl border border-border-base bg-white object-contain" />
                    ) : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-surface-muted">📦</span>}
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 font-body text-[13px] font-extrabold text-ink">{r.name}</span>
                      <span className="mt-0.5 flex flex-wrap gap-1.5 font-body text-[11px] font-bold text-muted">
                        #{r.productId} · {STATUS[r.status]}
                        {flag && <span className={`rounded-full px-2 ${flag.chip}`}>{flag.label}</span>}
                      </span>
                      {r.error && <span className="block break-words font-body text-[11px] text-danger">{r.error}</span>}
                    </span>
                    <span className="text-muted">{open === r.productId ? '▲' : '▼'}</span>
                  </button>
                </div>
                {open === r.productId && <Detail row={r} reload={reload} />}
              </div>
            );
          })}
          {inView.length > limit && <button type="button" className={`${GHOST} w-full`} onClick={() => setLimit(limit + 30)}>আরও দেখুন</button>}
        </>
      )}
    </div>
  );
}
