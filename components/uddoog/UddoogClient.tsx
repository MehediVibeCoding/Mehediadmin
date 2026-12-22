'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/admin/Toast';
import {
  finishUddoogImport,
  getUddoogCategoryOptions,
  getUddoogMatchSuggestions,
  getUddoogOverview,
  importUddoogProduct,
  linkLocalToUddoog,
  listUddoogImportable,
  listUddoogLinked,
  refreshUddoogCatalog,
  runUddoogStockSync,
  saveUddoogStockBuffer,
  searchUddoogCatalog,
  setUddoogStockSync,
  unlinkLocalFromUddoog,
  uddoogTestConnection,
  type CatalogHit,
  type ConnectionReport,
  type ImportableRow,
  type LinkedRow,
  type UddoogOverview,
} from '@/app/actions/uddoog';
import type { MatchSuggestion } from '@/lib/uddoogSync';

type Tab = 'conn' | 'match' | 'import' | 'linked';

const CARD = 'rounded-2xl border border-border-base bg-white p-4 shadow-sh1';
const BTN = 'rounded-xl bg-brand-light px-4 py-2.5 font-body text-[13px] font-bold text-white transition active:scale-[0.97] disabled:opacity-50';
const BTN_LIGHT = 'rounded-xl border border-border-base bg-white px-4 py-2.5 font-body text-[13px] font-bold text-ink transition active:scale-[0.97] disabled:opacity-50';

function fmtTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('bn-BD', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

function Thumb({ src }: { src: string | null }) {
  if (!src) return <div className="h-12 w-12 shrink-0 rounded-xl bg-surface-muted" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-xl border border-border-base object-cover" />;
}

export default function UddoogClient({ initial }: { initial: UddoogOverview }) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<Tab>('conn');
  const [ov, setOv] = useState<UddoogOverview>(initial);

  const reloadOverview = useCallback(async () => {
    try {
      setOv(await getUddoogOverview());
    } catch {
      // ওভারভিউ রিফ্রেশ ব্যর্থ হলে পুরনো সংখ্যাই থাকুক
    }
  }, []);

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: 'conn', label: 'সংযোগ' },
    { id: 'match', label: 'মেলান', badge: ov.localUnlinked },
    { id: 'import', label: 'ইমপোর্ট', badge: ov.importable },
    { id: 'linked', label: 'জোড়া', badge: ov.linked },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-surface-muted p-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-xl px-1 py-2 font-body text-[12.5px] font-extrabold transition ${tab === t.id ? 'bg-white text-ink shadow-sh1' : 'text-muted'}`}
          >
            {t.label}
            {typeof t.badge === 'number' && t.badge > 0 && <span className="ml-1 text-[10.5px] text-brand-light">{t.badge}</span>}
          </button>
        ))}
      </div>

      {tab === 'conn' && <ConnTab ov={ov} reload={reloadOverview} toast={showToast} />}
      {tab === 'match' && <MatchTab toast={showToast} reload={reloadOverview} />}
      {tab === 'import' && <ImportTab toast={showToast} reload={reloadOverview} />}
      {tab === 'linked' && <LinkedTab toast={showToast} reload={reloadOverview} />}
    </div>
  );
}

// ─────────────────────── সংযোগ ───────────────────────
function ConnTab({ ov, reload, toast }: { ov: UddoogOverview; reload: () => Promise<void>; toast: (m: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [report, setReport] = useState<ConnectionReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [buffer, setBuffer] = useState(String(ov.buffer));

  async function run<T>(key: string, fn: () => Promise<{ ok: boolean; message?: string; data?: T }>, onOk: (d: T | undefined) => void) {
    setBusy(key);
    setError(null);
    try {
      const r = await fn();
      if (!r.ok) setError(r.message || 'ব্যর্থ');
      else onOk(r.data);
    } catch {
      setError('অপ্রত্যাশিত ত্রুটি — আবার চেষ্টা করুন');
    } finally {
      setBusy(null);
      void reload();
    }
  }

  return (
    <div className="space-y-3">
      {!ov.configured && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 font-body text-[13px] leading-relaxed text-amber-900">
          <b>API Key এখনো সেট করা নেই।</b> Vercel → আপনার অ্যাডমিন প্রজেক্ট → Settings → Environment Variables-এ এই ৩টা বসান,
          তারপর Redeploy দিন: <code>UDDOOG_API_KEY</code>, <code>UDDOOG_API_SECRET</code>, <code>CRON_SECRET</code> (যেকোনো লম্বা এলোমেলো লেখা)।
        </div>
      )}

      <div className={CARD}>
        <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
          <Stat n={ov.catalogTotal} label="Uddoog ক্যাটালগে" />
          <Stat n={ov.importable} label="ইমপোর্টযোগ্য" />
          <Stat n={ov.linked} label="জোড়া" />
          <Stat n={ov.localUnlinked} label="আপনার অজোড়া" />
        </div>
        {ov.catalogRemoved > 0 && <p className="mt-2 text-center font-body text-[12px] text-muted">Uddoog থেকে সরে গেছে: {ov.catalogRemoved}টা</p>}
      </div>

      <div className={`${CARD} space-y-3`}>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={BTN_LIGHT} disabled={busy !== null || !ov.configured} onClick={() => run('test', uddoogTestConnection, (d) => { setReport(d || null); toast('সংযোগ ঠিক আছে'); })}>
            {busy === 'test' ? 'পরীক্ষা হচ্ছে…' : 'সংযোগ পরীক্ষা'}
          </button>
          <button type="button" className={BTN_LIGHT} disabled={busy !== null || !ov.configured} onClick={() => run('refresh', refreshUddoogCatalog, (d) => toast(d ? `আনা হলো ${d.fetched}টা (নতুন ${d.added})` : 'হয়েছে'))}>
            {busy === 'refresh' ? 'আনছে…' : 'তালিকা রিফ্রেশ'}
          </button>
          <button type="button" className={BTN} disabled={busy !== null || !ov.configured} onClick={() => run('stock', runUddoogStockSync, (d) => toast(d ? `স্টক সিঙ্ক: ${d.changed}টা বদলেছে` : 'হয়েছে'))}>
            {busy === 'stock' ? 'সিঙ্ক হচ্ছে…' : 'এখনই স্টক সিঙ্ক'}
          </button>
        </div>
        {error && <p className="rounded-xl bg-red-50 p-3 font-body text-[12.5px] font-semibold text-danger">{error}</p>}

        <div className="flex items-end gap-2 border-t border-border-base pt-3">
          <label className="flex-1 font-body text-[12.5px] font-bold text-ink">
            সেফটি বাফার (Uddoog স্টক থেকে এতটা বাদ দিয়ে সাইটে দেখাবে)
            <input
              type="number"
              min={0}
              max={50}
              value={buffer}
              onChange={(e) => setBuffer(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border-base px-3 py-2 text-[14px]"
            />
          </label>
          <button
            type="button"
            className={BTN_LIGHT}
            disabled={busy !== null}
            onClick={() => run('buf', () => saveUddoogStockBuffer(Number(buffer)), () => toast('বাফার সেভ হয়েছে'))}
          >
            সেভ
          </button>
        </div>
        <p className="font-body text-[12px] leading-relaxed text-muted">
          যেমন বাফার ২ হলে Uddoog-এ ২ পিস থাকলে আপনার সাইটে স্টক শেষ দেখাবে, ৫ পিস থাকলে ৩ দেখাবে।
        </p>
      </div>

      {ov.lastRun && (
        <div className={`${CARD} font-body text-[12.5px] text-muted`}>
          শেষ রান ({ov.lastRun.kind === 'stock' ? 'স্টক সিঙ্ক' : 'ক্যাটালগ'}): {fmtTime(ov.lastRun.at)} —{' '}
          <b className={ov.lastRun.ok ? 'text-emerald-600' : 'text-danger'}>{ov.lastRun.ok ? 'সফল' : 'ব্যর্থ'}</b>
          {!ov.lastRun.ok && typeof ov.lastRun.summary.error === 'string' && <div className="mt-1 text-danger">{ov.lastRun.summary.error}</div>}
        </div>
      )}

      {report && (
        <div className={`${CARD} space-y-2 font-body text-[12.5px] text-ink`}>
          <h3 className="text-[14px] font-extrabold">পরীক্ষার ফল</h3>
          <p>মোট প্রোডাক্ট: <b>{report.total}</b> · স্ট্যাটাস: {Object.entries(report.statusCounts).map(([k, v]) => `${k} ${v}`).join(', ') || '—'}</p>
          <p>
            স্টক সংখ্যা জানা: <b>{report.stockKnown}</b>, অজানা: {report.stockNull}, শূন্য: {report.stockZero}
            {report.stockMin !== null && <> · সর্বনিম্ন {report.stockMin}, সর্বোচ্চ {report.stockMax}</>}
          </p>
          <p>আলাদা আলাদা স্টক মান: <b>{report.distinctStockValues}</b> — সবচেয়ে বেশি: {report.topStockValues.map((t) => `${t.value} (${t.count}টা)`).join(', ') || '—'}</p>
          <details>
            <summary className="cursor-pointer font-bold text-brand-light">প্রথম প্রোডাক্টের কাঁচা ডাটা (কোনো গোপন তথ্য নেই)</summary>
            <pre className="mt-2 max-h-72 overflow-auto rounded-xl bg-surface-muted p-3 text-[11px]">{JSON.stringify(report.sample, null, 2)}</pre>
          </details>
        </div>
      )}
    </div>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <div>
      <div className="font-body text-[22px] font-black text-ink">{n}</div>
      <div className="font-body text-[11.5px] font-semibold text-muted">{label}</div>
    </div>
  );
}

// ─────────────────────── মেলান ───────────────────────
function MatchTab({ toast, reload }: { toast: (m: string) => void; reload: () => Promise<void> }) {
  const [items, setItems] = useState<MatchSuggestion[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<Set<number>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const r = await getUddoogMatchSuggestions();
    if (r.ok) setItems(r.data || []);
    else setError(r.message || 'লোড ব্যর্থ');
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function link(localId: number, uddoogId: string) {
    const r = await linkLocalToUddoog(localId, uddoogId);
    if (!r.ok) {
      toast(r.message || 'ব্যর্থ');
      return;
    }
    toast('জোড়া লেগেছে');
    setItems((prev) => (prev ? prev.filter((x) => x.local.id !== localId) : prev));
    void reload();
  }

  if (loading && !items) return <p className="text-center font-body text-[13px] text-muted">লোড হচ্ছে…</p>;
  if (error) return <p className="rounded-xl bg-red-50 p-3 font-body text-[12.5px] font-semibold text-danger">{error}</p>;
  const visible = (items || []).filter((x) => !skipped.has(x.local.id));
  if (!visible.length) return <div className={`${CARD} text-center font-body text-[13px] text-muted`}>মেলানোর মতো অজোড়া প্রোডাক্ট নেই। (আগে &quot;সংযোগ&quot; ট্যাবে &quot;তালিকা রিফ্রেশ&quot; চাপুন)</div>;

  return (
    <div className="space-y-3">
      <p className="font-body text-[12.5px] leading-relaxed text-muted">
        আপনার হাতে-যোগ করা প্রোডাক্টের সাথে Uddoog-এর প্রোডাক্ট জুড়ে দিন — জোড়া লাগলে শুধু স্টক মিলবে, নাম/ছবি/দাম/ডেসক্রিপশন কিছু বদলাবে না।
        ছবি দেখে নিশ্চিত হয়ে &quot;এটাই&quot; চাপুন।
      </p>
      {visible.map((s) => (
        <MatchCard key={s.local.id} s={s} onLink={link} onSkip={() => setSkipped((p) => new Set(p).add(s.local.id))} />
      ))}
    </div>
  );
}

function MatchCard({ s, onLink, onSkip }: { s: MatchSuggestion; onLink: (localId: number, uddoogId: string) => Promise<void>; onSkip: () => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<CatalogHit[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function search(v: string) {
    setQ(v);
    const r = await searchUddoogCatalog(v);
    setHits(r.ok ? r.data || [] : []);
  }
  async function pick(id: string) {
    setBusyId(id);
    await onLink(s.local.id, id);
    setBusyId(null);
  }

  return (
    <div className={CARD}>
      <div className="flex items-center gap-3">
        <Thumb src={s.local.img} />
        <div className="min-w-0 flex-1">
          <div className="font-body text-[11px] font-bold uppercase text-muted">আপনার প্রোডাক্ট</div>
          <div className="break-words font-body text-[13.5px] font-extrabold text-ink">{s.local.name}</div>
          <div className="font-body text-[12px] text-muted">৳{s.local.price}</div>
        </div>
        <button type="button" onClick={onSkip} className="font-body text-[12px] font-bold text-muted">এড়িয়ে যান</button>
      </div>

      <div className="mt-3 space-y-2">
        {s.candidates.length === 0 && <p className="font-body text-[12px] text-muted">কাছাকাছি কিছু পাওয়া যায়নি — নিচে খুঁজুন।</p>}
        {s.candidates.map((c) => (
          <CandidateRow key={c.uddoogProductId} name={c.name} thumb={c.thumbnail} price={c.sellingPrice} stock={c.stock} score={c.score} busy={busyId === c.uddoogProductId} onPick={() => pick(c.uddoogProductId)} />
        ))}
        <input
          value={q}
          onChange={(e) => void search(e.target.value)}
          placeholder="Uddoog-এ নাম দিয়ে খুঁজুন…"
          className="w-full rounded-xl border border-border-base px-3 py-2 font-body text-[13px]"
        />
        {hits.map((h) => (
          <CandidateRow key={h.uddoogProductId} name={h.name} thumb={h.thumbnail} price={h.sellingPrice} stock={h.stock} busy={busyId === h.uddoogProductId} onPick={() => pick(h.uddoogProductId)} />
        ))}
      </div>
    </div>
  );
}

function CandidateRow({ name, thumb, price, stock, score, busy, onPick }: { name: string; thumb: string | null; price: number | null; stock: number | null; score?: number; busy: boolean; onPick: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-surface-muted p-2">
      <Thumb src={thumb} />
      <div className="min-w-0 flex-1">
        <div className="break-words font-body text-[13px] font-bold text-ink">{name}</div>
        <div className="font-body text-[11.5px] text-muted">
          {price !== null ? `৳${price} · ` : ''}স্টক {stock ?? '?'}
          {typeof score === 'number' && ` · মিল ${Math.round(score * 100)}%`}
        </div>
      </div>
      <button type="button" disabled={busy} onClick={onPick} className={BTN}>{busy ? '…' : 'এটাই'}</button>
    </div>
  );
}

// ─────────────────────── ইমপোর্ট ───────────────────────
function ImportTab({ toast, reload }: { toast: (m: string) => void; reload: () => Promise<void> }) {
  const [rows, setRows] = useState<ImportableRow[]>([]);
  const [allIds, setAllIds] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [profit, setProfit] = useState(200);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [cats, setCats] = useState<{ id: string; name: string }[]>([]);
  const [cat, setCat] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const stopRef = useRef(false);
  const PAGE = 30;

  const load = useCallback(async (p: number, q: string) => {
    const r = await listUddoogImportable({ page: p, pageSize: PAGE, search: q });
    if (r.ok && r.data) {
      setRows(r.data.rows);
      setTotal(r.data.total);
      setAllIds(r.data.allIds);
      setProfit(r.data.profit);
    }
  }, []);

  useEffect(() => {
    void load(page, search);
  }, [load, page, search]);

  useEffect(() => {
    void getUddoogCategoryOptions().then(setCats);
  }, []);

  function toggle(id: string) {
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function startImport() {
    if (!cat) {
      toast('আগে ক্যাটাগরি বাছাই করুন');
      return;
    }
    const ids = Array.from(selected);
    if (!ids.length) {
      toast('কিছু প্রোডাক্ট বাছাই করুন');
      return;
    }
    stopRef.current = false;
    setRunning(true);
    setIssues([]);
    let imported = 0;
    const problems: string[] = [];
    for (let i = 0; i < ids.length; i++) {
      if (stopRef.current) break;
      setProgress({ done: i, of: ids.length });
      const name = rows.find((r) => r.uddoogProductId === ids[i])?.name || ids[i];
      try {
        const r = await importUddoogProduct(ids[i], cat);
        if (r.status === 'imported') imported++;
        else if (r.status !== 'already') problems.push(`${name}: ${r.message || r.status}`);
      } catch {
        problems.push(`${name}: সার্ভারে সমস্যা (সময় শেষ হতে পারে) — পরে আবার চেষ্টা করুন`);
      }
    }
    setProgress(null);
    setRunning(false);
    setIssues(problems);
    setSelected(new Set());
    await finishUddoogImport();
    toast(`${imported}টা ইমপোর্ট হয়েছে${problems.length ? `, ${problems.length}টায় সমস্যা` : ''}`);
    void load(1, search);
    setPage(1);
    void reload();
  }

  return (
    <div className="space-y-3">
      <div className={`${CARD} space-y-3`}>
        <p className="font-body text-[12.5px] leading-relaxed text-muted">
          যেগুলো বাছাই করবেন সেগুলো আপনার সাইটে প্রোডাক্ট হিসেবে যোগ হবে (ছবি আপনার R2-এর আলাদা ফোল্ডারে কপি হয়)। &quot;অটো&quot; বাছলে নাম দেখে ক্যাটাগরি বসবে; যেটা বোঝা যাবে না সেটা ইমপোর্ট না হয়ে সমস্যার তালিকায় আসবে।
          ইমপোর্ট চলাকালীন পেজ খোলা রাখুন। দাম: কেনা দাম + ৳{profit} মুনাফা (Uddoog-এর সীমার ভেতরে); কেনা দাম না পেলে Uddoog-এর selling price-ই বসে।
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select value={cat} onChange={(e) => setCat(e.target.value)} className="rounded-xl border border-border-base px-3 py-2 font-body text-[13px]">
            <option value="">ক্যাটাগরি বাছাই…</option>
            <option value="auto">অটো (নাম দেখে)</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="নাম দিয়ে খুঁজুন…"
            className="min-w-[140px] flex-1 rounded-xl border border-border-base px-3 py-2 font-body text-[13px]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={BTN_LIGHT} disabled={running} onClick={() => setSelected(new Set(allIds))}>সবগুলো বাছাই ({total})</button>
          <button type="button" className={BTN_LIGHT} disabled={running} onClick={() => setSelected(new Set())}>বাছাই মুছুন</button>
          {!running ? (
            <button type="button" className={BTN} disabled={!selected.size} onClick={() => void startImport()}>ইমপোর্ট ({selected.size})</button>
          ) : (
            <button type="button" className={BTN_LIGHT} onClick={() => { stopRef.current = true; }}>থামান</button>
          )}
        </div>
        {selected.size > 0 && !running && (
          <p className="font-body text-[12px] font-bold text-brand-light">✓ {selected.size}টা প্রোডাক্ট বাছাই করা আছে</p>
        )}
        {progress && (
          <div>
            <div className="h-2 overflow-hidden rounded-full bg-surface-muted">
              <div className="h-full bg-brand-light transition-all" style={{ width: `${(progress.done / progress.of) * 100}%` }} />
            </div>
            <p className="mt-1 text-center font-body text-[12px] text-muted">{progress.done} / {progress.of}</p>
          </div>
        )}
      </div>

      {issues.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 font-body text-[12px] text-amber-900">
          <b>এগুলোতে সমস্যা হয়েছে:</b>
          <ul className="mt-1 max-h-72 list-disc overflow-auto pl-4">{issues.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </div>
      )}

      {rows.length === 0 && <div className={`${CARD} text-center font-body text-[13px] text-muted`}>ইমপোর্ট করার মতো কিছু নেই। (আগে &quot;সংযোগ&quot; ট্যাবে &quot;তালিকা রিফ্রেশ&quot; চাপুন)</div>}

      <div className="space-y-2">
        {rows.map((r) => {
          const isSel = selected.has(r.uddoogProductId);
          return (
            <label
              key={r.uddoogProductId}
              data-selected={isSel}
              className={`flex cursor-pointer items-center gap-3 rounded-2xl border-2 p-3 shadow-sh1 transition-colors duration-150 ${
                isSel
                  ? 'border-brand-light bg-brand-light/10 ring-2 ring-brand-light/25'
                  : 'border-border-base bg-white hover:border-brand-light/40'
              }`}
            >
              <input
                type="checkbox"
                checked={isSel}
                disabled={running}
                onChange={() => toggle(r.uddoogProductId)}
                className="h-5 w-5 shrink-0 accent-brand-light"
              />
              <Thumb src={r.thumbnail} />
              <div className="min-w-0 flex-1">
                <div className={`break-words font-body text-[13px] font-bold ${isSel ? 'text-brand-light' : 'text-ink'}`}>{r.name}</div>
                <div className="font-body text-[11.5px] text-muted">
                  {r.sitePrice !== null ? `সাইটে ৳${r.sitePrice}` : 'দাম নেই'}
                  {r.basePrice !== null ? ` · কেনা ৳${r.basePrice}` : ''}
                  {r.unitProfit ? ` · লাভ ৳${r.unitProfit}` : ''}
                  {r.priceMode === 'selling_price' ? ' · (Uddoog-এর selling price)' : ''}
                  {` · স্টক ${r.stock ?? '?'}`}{r.status !== 'active' ? ` · ${r.status}` : ''}
                </div>
              </div>
              {isSel && (
                <span aria-hidden="true" className="shrink-0 rounded-full bg-brand-light px-2 py-0.5 font-body text-[10.5px] font-extrabold text-white">বাছাই করা</span>
              )}
            </label>
          );
        })}
      </div>

      {total > PAGE && (
        <div className="flex items-center justify-center gap-3">
          <button type="button" className={BTN_LIGHT} disabled={page <= 1 || running} onClick={() => setPage((p) => p - 1)}>আগের</button>
          <span className="font-body text-[12.5px] text-muted">{page} / {Math.ceil(total / PAGE)}</span>
          <button type="button" className={BTN_LIGHT} disabled={page >= Math.ceil(total / PAGE) || running} onClick={() => setPage((p) => p + 1)}>পরের</button>
        </div>
      )}
    </div>
  );
}

// ─────────────────────── জোড়া ───────────────────────
function LinkedTab({ toast, reload }: { toast: (m: string) => void; reload: () => Promise<void> }) {
  const [rows, setRows] = useState<LinkedRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await listUddoogLinked();
    if (r.ok) setRows(r.data || []);
    else setError(r.message || 'লোড ব্যর্থ');
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggleSync(row: LinkedRow) {
    const r = await setUddoogStockSync(row.localId, !row.stockSync);
    toast(r.ok ? (row.stockSync ? 'এই প্রোডাক্টের স্টক সিঙ্ক বন্ধ' : 'স্টক সিঙ্ক চালু') : r.message || 'ব্যর্থ');
    void load();
  }
  async function unlink(row: LinkedRow) {
    if (!window.confirm(`"${row.localName}"-এর Uddoog লিংক খুলবেন? (প্রোডাক্টটা মুছবে না, শুধু স্টক সিঙ্ক বন্ধ হবে)`)) return;
    const r = await unlinkLocalFromUddoog(row.localId);
    toast(r.ok ? 'লিংক খোলা হয়েছে' : r.message || 'ব্যর্থ');
    void load();
    void reload();
  }

  if (error) return <p className="rounded-xl bg-red-50 p-3 font-body text-[12.5px] font-semibold text-danger">{error}</p>;
  if (!rows) return <p className="text-center font-body text-[13px] text-muted">লোড হচ্ছে…</p>;
  if (!rows.length) return <div className={`${CARD} text-center font-body text-[13px] text-muted`}>এখনো কিছু জোড়া নেই।</div>;

  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.localId} className={`${CARD} !p-3`}>
          <div className="break-words font-body text-[13.5px] font-extrabold text-ink">{r.localName}</div>
          <div className="break-words font-body text-[11.5px] text-muted">Uddoog: {r.uddoogName}</div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-body text-[12.5px]">
            <span>সাইটে স্টক: <b>{r.localStock}</b></span>
            <span>Uddoog স্টক: <b>{r.uddoogStock ?? '?'}</b></span>
            <span>দেখানো উচিত: <b>{r.shouldShow ?? '?'}</b></span>
            {r.removed && <span className="font-bold text-danger">Uddoog থেকে সরে গেছে</span>}
            {!r.removed && r.status && r.status !== 'active' && <span className="font-bold text-danger">{r.status}</span>}
          </div>
          <div className="mt-2 flex gap-2">
            <button type="button" className={BTN_LIGHT} onClick={() => void toggleSync(r)}>{r.stockSync ? 'স্টক সিঙ্ক: চালু' : 'স্টক সিঙ্ক: বন্ধ'}</button>
            <button type="button" className={BTN_LIGHT} onClick={() => void unlink(r)}>লিংক খুলুন</button>
          </div>
        </div>
      ))}
    </div>
  );
}
