'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/admin/Toast';
import Checkbox from '@/components/common/Checkbox';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { SelectBox } from '@/components/common/FormField';
import {
  getUddoogCategoryOptions,
  getUddoogMatchSuggestions,
  getUddoogOverview,
  linkLocalToUddoog,
  listUddoogImportable,
  listUddoogLinked,
  queueUddoogProducts,
  refreshUddoogCatalog,
  runUddoogStockSync,
  saveUddoogStockBuffer,
  searchUddoogCatalog,
  setUddoogMatchDismissed,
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
import { BTN, BTN_DANGER, BTN_LIGHT, BTN_SKY, CARD, Chips, Empty, ErrorNote, Icon, INPUT, Loading, PANEL, Pill, SearchBox, Thumb, taka } from './ui';

type Tab = 'pick' | 'match' | 'linked' | 'stock';
type Match = MatchSuggestion & { dismissed: boolean };

function fmtTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('bn-BD', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

export default function UddoogClient({ initial }: { initial: UddoogOverview }) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<Tab>('pick');
  const [ov, setOv] = useState<UddoogOverview>(initial);

  const reloadOverview = useCallback(async () => {
    try {
      setOv(await getUddoogOverview());
    } catch {
      // ওভারভিউ রিফ্রেশ ব্যর্থ হলে পুরনো সংখ্যাই থাকুক
    }
  }, []);

  return (
    <div className="space-y-3">
      <Chips<Tab>
        value={tab}
        onChange={setTab}
        items={[
          { id: 'pick', label: 'নতুন নিন', count: ov.importable },
          { id: 'match', label: 'জোড়া বাকি' },
          { id: 'linked', label: 'জোড়া আছে', count: ov.linked },
          { id: 'stock', label: 'স্টক সিঙ্ক' },
        ]}
      />
      {tab === 'pick' && <PickTab toast={showToast} reload={reloadOverview} />}
      {tab === 'match' && <MatchTab toast={showToast} reload={reloadOverview} />}
      {tab === 'linked' && <LinkedTab toast={showToast} reload={reloadOverview} />}
      {tab === 'stock' && <ConnTab ov={ov} reload={reloadOverview} toast={showToast} />}
    </div>
  );
}

// ─────────────────────── বাছাই → AI লাইন ───────────────────────
function PickTab({ toast, reload }: { toast: (m: string) => void; reload: () => Promise<void> }) {
  const [rows, setRows] = useState<ImportableRow[] | null>(null);
  const [allIds, setAllIds] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [profit, setProfit] = useState(200);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [cats, setCats] = useState<{ id: string; name: string }[]>([]);
  const [cat, setCat] = useState('auto');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const stopRef = useRef(false);
  const PAGE = 30;
  const running = progress !== null;

  const load = useCallback(async (p: number, q: string) => {
    const r = await listUddoogImportable({ page: p, pageSize: PAGE, search: q });
    if (r.ok && r.data) {
      setRows(r.data.rows);
      setTotal(r.data.total);
      setAllIds(r.data.allIds);
      setProfit(r.data.profit);
    } else setRows([]);
  }, []);

  useEffect(() => { void load(page, search); }, [load, page, search]);
  useEffect(() => { void getUddoogCategoryOptions().then(setCats); }, []);

  const toggle = (id: string) => setSelected((prev) => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });

  async function queue() {
    const ids = Array.from(selected);
    stopRef.current = false;
    setIssues([]);
    let queued = 0;
    const problems: string[] = [];
    for (let i = 0; i < ids.length && !stopRef.current; i += 10) {
      setProgress({ done: i, of: ids.length });
      try {
        const r = await queueUddoogProducts(ids.slice(i, i + 10), cat);
        if (r.ok && r.data) {
          queued += r.data.queued;
          problems.push(...r.data.skipped.map((s) => `${s.name}: ${s.reason}`));
        } else problems.push(r.message || 'ব্যর্থ');
      } catch {
        problems.push('সংযোগ কেটে গেছে, বাকিগুলো আবার বাছাই করুন');
        break;
      }
    }
    setProgress(null);
    setIssues(problems);
    setSelected(new Set());
    toast(`${queued}টা AI লাইনে গেছে${problems.length ? `, ${problems.length}টায় সমস্যা` : ''}`);
    setPage(1);
    void load(1, search);
    void reload();
  }

  return (
    <div className="space-y-3">
      <div className={`${PANEL} space-y-2.5`}>
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <SearchBox value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="নাম দিয়ে খুঁজুন" />
          <SelectBox value={cat} onChange={setCat} className="sm:w-56">
            <option value="auto">ক্যাটাগরি: নাম দেখে</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </SelectBox>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={BTN_SKY} disabled={running || !total} onClick={() => setSelected(new Set(allIds))}>সব বাছাই ({total})</button>
          {selected.size > 0 && <button type="button" className={BTN_LIGHT} disabled={running} onClick={() => setSelected(new Set())}>বাছাই মুছুন</button>}
        </div>
        <p className="font-body text-[11.5px] font-semibold text-muted">
          বাছাই করলে সরাসরি AI লেখার লাইনে যাবে। প্রকাশ না করা পর্যন্ত কাস্টমার দেখবে না। দাম: কেনা দাম + ৳{profit}
        </p>
      </div>

      {issues.length > 0 && (
        <div className="rounded-[20px] border border-amber-200 bg-amber-50 p-3.5 font-body text-[12px] font-semibold text-[#92400E]">
          <b>এগুলো নেওয়া যায়নি</b>
          <ul className="mt-1 max-h-56 list-disc overflow-auto pl-4">{issues.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </div>
      )}

      {!rows && <Loading />}
      {rows && rows.length === 0 && <Empty title="নতুন কিছু নেই" hint="স্টক সিঙ্ক অংশে গিয়ে তালিকা রিফ্রেশ করতে পারেন" />}

      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        {rows?.map((r) => {
          const on = selected.has(r.uddoogProductId);
          return (
            <div key={r.uddoogProductId} onClick={() => !running && toggle(r.uddoogProductId)}
              className={`flex cursor-pointer items-center gap-2.5 rounded-[20px] border bg-white p-3 shadow-sh1 transition-all duration-brand active:scale-[0.99] ${on ? 'border-brand-light' : 'border-white/90'}`}>
              <Checkbox checked={on} onChange={() => !running && toggle(r.uddoogProductId)} label="বাছাই" />
              <Thumb src={r.thumbnail} />
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 font-body text-[13px] font-extrabold leading-snug text-ink">{r.name}</div>
                <div className="mt-1 font-body text-[11.5px] font-semibold text-muted">
                  <b className="text-[13px] font-black text-ink">{taka(r.sitePrice)}</b>
                  {r.unitProfit ? ` · লাভ ${taka(r.unitProfit)}` : ''} · স্টক {r.stock ?? '?'}{r.status !== 'active' ? ` · ${r.status}` : ''}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {total > PAGE && (
        <div className="flex items-center justify-center gap-3">
          <button type="button" className={BTN_LIGHT} disabled={page <= 1 || running} onClick={() => setPage((p) => p - 1)}>আগের</button>
          <span className="font-body text-[12.5px] font-bold text-muted">{page} / {Math.ceil(total / PAGE)}</span>
          <button type="button" className={BTN_LIGHT} disabled={page >= Math.ceil(total / PAGE) || running} onClick={() => setPage((p) => p + 1)}>পরের</button>
        </div>
      )}

      {(selected.size > 0 || running) && (
        <>
          <div className="h-20 lg:hidden" />
          <div className="fixed inset-x-3 z-[45] mx-auto flex max-w-[420px] items-center gap-3 rounded-[24px] border border-white/90 bg-white p-2.5 pl-4 shadow-sh2 lg:static lg:max-w-none" style={{ bottom: 'calc(92px + env(safe-area-inset-bottom, 0px))' }}>
            <span className="flex-1 font-body text-[12.5px] font-extrabold text-ink">{progress ? `${progress.done} / ${progress.of} হয়েছে` : `${selected.size}টা বাছাই`}</span>
            {running
              ? <button type="button" className={BTN_LIGHT} onClick={() => { stopRef.current = true; }}>থামান</button>
              : <button type="button" className={BTN} onClick={() => void queue()}>AI লাইনে নিন</button>}
          </div>
        </>
      )}
    </div>
  );
}

// ─────────────────────── জোড়া বাকি ───────────────────────
function MatchTab({ toast, reload }: { toast: (m: string) => void; reload: () => Promise<void> }) {
  const [items, setItems] = useState<Match[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'open' | 'out'>('open');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(10);

  const load = useCallback(async () => {
    const r = await getUddoogMatchSuggestions();
    if (r.ok) setItems(r.data || []);
    else setError(r.message || 'লোড ব্যর্থ');
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function link(localId: number, uddoogId: string) {
    const r = await linkLocalToUddoog(localId, uddoogId);
    if (!r.ok) return toast(r.message || 'ব্যর্থ');
    toast('জোড়া লেগেছে');
    setItems((p) => p?.filter((x) => x.local.id !== localId) ?? p);
    void reload();
  }
  async function setOut(localId: number, out: boolean) {
    const r = await setUddoogMatchDismissed(localId, out);
    if (!r.ok) return toast(r.message || 'ব্যর্থ');
    toast(out ? 'তালিকা থেকে সরানো হলো (প্রোডাক্ট মোছেনি)' : 'তালিকায় ফিরেছে');
    setItems((p) => p?.map((x) => (x.local.id === localId ? { ...x, dismissed: out } : x)) ?? p);
  }

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!items) return <Loading />;
  const open = items.filter((x) => !x.dismissed);
  const visible = (view === 'open' ? open : items.filter((x) => x.dismissed))
    .filter((x) => x.local.name.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div className="space-y-3">
      <div className={`${PANEL} space-y-2.5`}>
        <SearchBox value={search} onChange={setSearch} placeholder="আপনার প্রোডাক্ট খুঁজুন" />
        <Chips<'open' | 'out'> value={view} onChange={(v) => { setView(v); setLimit(10); }} items={[{ id: 'open', label: 'বাকি', count: open.length }, { id: 'out', label: 'বাদ দেওয়া', count: items.length - open.length }]} />
        <p className="font-body text-[11.5px] font-semibold text-muted">জোড়া দিলে শুধু স্টক মিলবে; নাম, ছবি, দাম বদলাবে না।</p>
      </div>
      {!visible.length && <Empty title={view === 'open' ? 'জোড়া বাকি নেই' : 'কিছু বাদ দেওয়া নেই'} />}
      {visible.slice(0, limit).map((s) => (
        <MatchCard key={s.local.id} s={s} onLink={link} onOut={() => void setOut(s.local.id, !s.dismissed)} />
      ))}
      {visible.length > limit && <button type="button" className={`${BTN_LIGHT} w-full`} onClick={() => setLimit((n) => n + 10)}>আরও দেখুন</button>}
    </div>
  );
}

function MatchCard({ s, onLink, onOut }: { s: Match; onLink: (localId: number, uddoogId: string) => Promise<unknown>; onOut: () => void }) {
  const [open, setOpen] = useState(false);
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
    <article className={`${CARD} p-3`}>
      <div className="flex items-start gap-2.5">
        <Thumb src={s.local.img} />
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 font-body text-[13.5px] font-extrabold leading-snug text-ink">{s.local.name}</div>
          <div className="mt-1 font-body text-[11.5px] font-semibold text-muted">#{s.local.id} · {taka(s.local.price)}</div>
        </div>
      </div>
      <div className="mt-2.5 flex justify-between gap-2 border-t border-border-base/60 pt-2.5">
        {s.dismissed
          ? <button type="button" className={BTN_LIGHT} onClick={onOut}>ফিরিয়ে আনুন</button>
          : <button type="button" className={BTN_DANGER} onClick={onOut}><Icon name="trash" />বাদ দিন</button>}
        <button type="button" className={open ? BTN : BTN_SKY} onClick={() => setOpen(!open)}>{open ? 'লুকান' : `জোড়া দিন${s.candidates.length ? ` (${s.candidates.length})` : ''}`}</button>
      </div>
      {open && (
        <div className="animate-soft-fade-in mt-2.5 space-y-2">
          {s.candidates.map((c) => (
            <CandidateRow key={c.uddoogProductId} name={c.name} thumb={c.thumbnail} price={c.sellingPrice} stock={c.stock} score={c.score} busy={busyId === c.uddoogProductId} onPick={() => void pick(c.uddoogProductId)} />
          ))}
          <input value={q} onChange={(e) => void search(e.target.value)} placeholder="Uddoog-এ নাম দিয়ে খুঁজুন" className={INPUT} />
          {hits.map((h) => (
            <CandidateRow key={h.uddoogProductId} name={h.name} thumb={h.thumbnail} price={h.sellingPrice} stock={h.stock} busy={busyId === h.uddoogProductId} onPick={() => void pick(h.uddoogProductId)} />
          ))}
        </div>
      )}
    </article>
  );
}

function CandidateRow({ name, thumb, price, stock, score, busy, onPick }: { name: string; thumb: string | null; price: number | null; stock: number | null; score?: number; busy: boolean; onPick: () => void }) {
  return (
    <div className="flex items-center gap-2.5 rounded-2xl border border-border-base/70 p-2">
      <Thumb src={thumb} />
      <div className="min-w-0 flex-1">
        <div className="line-clamp-2 font-body text-[12.5px] font-bold text-ink">{name}</div>
        <div className="font-body text-[11px] font-semibold text-muted">{taka(price)} · স্টক {stock ?? '?'}{typeof score === 'number' && ` · মিল ${Math.round(score * 100)}%`}</div>
      </div>
      <button type="button" disabled={busy} onClick={onPick} className={BTN}>{busy ? '…' : 'এটাই'}</button>
    </div>
  );
}

// ─────────────────────── স্টক সিঙ্ক ───────────────────────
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

      <div className={PANEL}>
        <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
          <Stat n={ov.catalogTotal} label="Uddoog ক্যাটালগে" />
          <Stat n={ov.importable} label="নেওয়া যায়" />
          <Stat n={ov.linked} label="জোড়া" />
          <Stat n={ov.localUnlinked} label="আপনার অজোড়া" />
        </div>
        {ov.catalogRemoved > 0 && <p className="mt-2 text-center font-body text-[12px] text-muted">Uddoog থেকে সরে গেছে: {ov.catalogRemoved}টা</p>}
      </div>

      <div className={`${PANEL} space-y-3`}>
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

        <details className="border-t border-border-base pt-3">
        <summary className="cursor-pointer font-body text-[12.5px] font-extrabold text-ink">সেফটি বাফার (এখন {ov.buffer})</summary>
        <div className="mt-2 flex items-end gap-2">
          <label className="flex-1 font-body text-[12.5px] font-bold text-ink">
            সেফটি বাফার (Uddoog স্টক থেকে এতটা বাদ দিয়ে সাইটে দেখাবে)
            <input
              type="number"
              min={0}
              max={50}
              value={buffer}
              onChange={(e) => setBuffer(e.target.value)}
              className={`${INPUT} mt-1`}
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
        </details>
      </div>

      {ov.lastRun && (
        <div className={`${PANEL} font-body text-[12.5px] text-muted`}>
          শেষ রান ({ov.lastRun.kind === 'stock' ? 'স্টক সিঙ্ক' : 'ক্যাটালগ'}): {fmtTime(ov.lastRun.at)} —{' '}
          <b className={ov.lastRun.ok ? 'text-success' : 'text-danger'}>{ov.lastRun.ok ? 'সফল' : 'ব্যর্থ'}</b>
          {!ov.lastRun.ok && typeof ov.lastRun.summary.error === 'string' && <div className="mt-1 text-danger">{ov.lastRun.summary.error}</div>}
        </div>
      )}

      {report && (
        <div className={`${PANEL} space-y-2 font-body text-[12.5px] text-ink`}>
          <h3 className="text-[14px] font-extrabold">পরীক্ষার ফল</h3>
          <p>মোট প্রোডাক্ট: <b>{report.total}</b> · স্ট্যাটাস: {Object.entries(report.statusCounts).map(([k, v]) => `${k} ${v}`).join(', ') || '—'}</p>
          <p>
            স্টক সংখ্যা জানা: <b>{report.stockKnown}</b>, অজানা: {report.stockNull}, শূন্য: {report.stockZero}
            {report.stockMin !== null && <> · সর্বনিম্ন {report.stockMin}, সর্বোচ্চ {report.stockMax}</>}
          </p>
          <p>আলাদা আলাদা স্টক মান: <b>{report.distinctStockValues}</b> — সবচেয়ে বেশি: {report.topStockValues.map((t) => `${t.value} (${t.count}টা)`).join(', ') || '—'}</p>
        </div>
      )}
    </div>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <div className="rounded-[18px] bg-surface-muted/70 p-3">
      <div className="font-body text-[22px] font-black text-ink">{n}</div>
      <div className="font-body text-[11.5px] font-semibold text-muted">{label}</div>
    </div>
  );
}

// ─────────────────────── জোড়া ───────────────────────
function LinkedTab({ toast, reload }: { toast: (m: string) => void; reload: () => Promise<void> }) {
  const [rows, setRows] = useState<LinkedRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<LinkedRow | null>(null);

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
    setAsking(null);
    const r = await unlinkLocalFromUddoog(row.localId);
    toast(r.ok ? 'লিংক খোলা হয়েছে' : r.message || 'ব্যর্থ');
    void load();
    void reload();
  }

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!rows) return <Loading />;
  if (!rows.length) return <Empty title="এখনো কিছু জোড়া নেই" />;

  return (
    <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
      {rows.map((r) => (
        <article key={r.localId} className={`${CARD} p-3`}>
          <div className="line-clamp-2 font-body text-[13.5px] font-extrabold text-ink">{r.localName}</div>
          <div className="truncate font-body text-[11px] font-semibold text-muted">Uddoog: {r.uddoogName}</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Pill>সাইটে {r.localStock}</Pill>
            <Pill>Uddoog {r.uddoogStock ?? '?'}</Pill>
            {r.shouldShow !== null && r.shouldShow !== r.localStock && <Pill tone="amber">হওয়া উচিত {r.shouldShow}</Pill>}
            {r.removed && <Pill tone="red">Uddoog থেকে সরে গেছে</Pill>}
            {!r.removed && r.status && r.status !== 'active' && <Pill tone="red">{r.status}</Pill>}
          </div>
          <div className="mt-2.5 flex gap-2 border-t border-border-base/60 pt-2.5">
            <button type="button" className={`${r.stockSync ? BTN_SKY : BTN_LIGHT} flex-1`} onClick={() => void toggleSync(r)}>{r.stockSync ? 'স্টক সিঙ্ক চালু' : 'স্টক সিঙ্ক বন্ধ'}</button>
            <button type="button" className={BTN_LIGHT} onClick={() => setAsking(r)}>লিংক খুলুন</button>
          </div>
        </article>
      ))}
      {asking && (
        <ConfirmDialog title="লিংক খুলবেন?" message={`${asking.localName}: প্রোডাক্ট মুছবে না, শুধু স্টক সিঙ্ক বন্ধ হবে।`} confirmLabel="লিংক খুলুন" onConfirm={() => void unlink(asking)} onCancel={() => setAsking(null)} />
      )}
    </div>
  );
}
