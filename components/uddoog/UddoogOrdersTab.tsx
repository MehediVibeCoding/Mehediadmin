'use client';

import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/components/admin/Toast';
import StatusPill from '@/components/admin/StatusPill';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import {
  listRemoteUddoogOrders,
  listUddoogOrders,
  refreshAllUddoogOrders,
  refreshUddoogOrder,
  removeUddoogOrderLink,
  saveManualUddoogOrderNo,
  type RemoteUddoogOrder,
  type UddoogOrderRowView,
} from '@/app/actions/uddoogOrders';
import { formatDateBn } from '@/lib/dateFormat';
import { BTN, BTN_LIGHT, BTN_SKY, CARD, Chips, Empty, ErrorNote, Icon, INPUT, Loading, MICRO, Pill, SearchBox, taka } from './ui';

type View = 'todo' | 'linked';

const CLOSED = ['rejected', 'cancelled'];

export default function UddoogOrdersTab() {
  const { showToast } = useToast();
  const [rows, setRows] = useState<UddoogOrderRowView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('todo');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [limit, setLimit] = useState(20);

  const load = useCallback(async () => {
    const r = await listUddoogOrders();
    if (r.ok) { setRows(r.data || []); setError(null); }
    else setError(r.message || 'লোড ব্যর্থ');
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function refreshAll() {
    setRefreshing(true);
    const r = await refreshAllUddoogOrders();
    setRefreshing(false);
    showToast(r.ok && r.data ? `${r.data.updated}টা আপডেট${r.data.failed ? `, ${r.data.failed}টা ব্যর্থ` : ''}` : r.message || 'ব্যর্থ');
    void load();
  }

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!rows) return <Loading />;

  const linked = rows.filter((r) => r.link?.orderNo);
  const todo = rows.filter((r) => !r.link?.orderNo && !CLOSED.includes(r.status));
  const q = search.trim().toLowerCase();
  const visible = (view === 'todo' ? todo : linked).filter((r) => `${r.orderNum} ${r.customerName} ${r.customerPhone} ${r.link?.orderNo ?? ''}`.toLowerCase().includes(q));

  return (
    <div className="space-y-3">
      <Chips<View> value={view} onChange={(v) => { setView(v); setLimit(20); }} items={[{ id: 'todo', label: 'জোড়া বাকি', count: todo.length }, { id: 'linked', label: 'জোড়া আছে', count: linked.length }]} />
      <div className="flex gap-2">
        <SearchBox value={search} onChange={setSearch} placeholder="অর্ডার, নাম বা ফোন" />
        <button type="button" aria-label="সব স্ট্যাটাস রিফ্রেশ" disabled={refreshing} onClick={() => void refreshAll()} className={`${BTN_SKY} h-11 w-11 !px-0`}>
          <Icon name="refresh" className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>
      {!visible.length && <Empty title={view === 'todo' ? 'জোড়া বাকি কোনো অর্ডার নেই' : 'এখনো কোনো জোড়া নেই'} hint="Uddoog-জোড়া প্রোডাক্ট আছে এমন অর্ডারই এখানে আসে" />}
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        {visible.slice(0, limit).map((r) => <OrderCard key={r.orderId} r={r} onChanged={load} toast={showToast} />)}
      </div>
      {visible.length > limit && <button type="button" className={`${BTN_LIGHT} w-full`} onClick={() => setLimit(limit + 20)}>আরও দেখুন</button>}
    </div>
  );
}

function OrderCard({ r, onChanged, toast }: { r: UddoogOrderRowView; onChanged: () => Promise<void>; toast: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [no, setNo] = useState('');
  const [picking, setPicking] = useState(false);
  const [asking, setAsking] = useState(false);
  const link = r.link?.orderNo ? r.link : null;

  async function run(fn: () => Promise<{ ok: boolean; message?: string }>, done: string) {
    setBusy(true);
    const res = await fn();
    toast(res.ok ? done : res.message || 'ব্যর্থ');
    await onChanged();
    setBusy(false);
  }

  return (
    <article className={`${CARD} flex flex-col gap-2.5 p-3`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-body text-[14px] font-black text-ink">{r.orderNum}</div>
          <div className="truncate font-body text-[11.5px] font-semibold text-muted">{r.customerName} · {r.customerPhone}</div>
          <div className="font-body text-[11px] font-semibold text-muted">{formatDateBn(r.createdAt ?? '')}</div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <StatusPill status={r.status as Parameters<typeof StatusPill>[0]['status']} />
          <span className="font-body text-[14px] font-black text-ink">{taka(r.total)}</span>
        </div>
      </div>

      <ul className="space-y-0.5 font-body text-[12px] font-semibold">
        {r.items.map((i, idx) => <li key={idx} className={i.linked ? 'text-ink' : 'text-muted'}>{i.name} × {i.qty}{i.linked ? '' : ' (নিজের স্টক)'}</li>)}
      </ul>

      {link ? (
        <>
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border-base/60 pt-2.5">
            <span className="font-mono text-[12px] font-bold text-ink">{link.orderNo}</span>
            {link.uddoogStatus && <Pill tone="sky">{link.uddoogStatus}</Pill>}
            {link.paymentStatus && <Pill>{link.paymentStatus}</Pill>}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-border-base/70 px-3 py-2"><div className={MICRO}>Uddoog-এ বিক্রি</div><div className="font-body text-[15px] font-black text-ink">{taka(link.total)}</div></div>
            <div className="rounded-xl border border-border-base/70 px-3 py-2"><div className={MICRO}>আপনার লাভ</div><div className="font-body text-[15px] font-black text-success">{taka(link.earning)}</div></div>
          </div>
          <div className="flex gap-2">
            <button type="button" className={`${BTN_SKY} flex-1`} disabled={busy} onClick={() => void run(() => refreshUddoogOrder(r.orderId), 'স্ট্যাটাস আপডেট হয়েছে')}>স্ট্যাটাস আনুন</button>
            <button type="button" className={BTN_LIGHT} disabled={busy} onClick={() => setAsking(true)}>জোড়া খুলুন</button>
          </div>
        </>
      ) : (
        <div className="space-y-2 border-t border-border-base/60 pt-2.5">
          <div className="flex gap-2">
            <input value={no} onChange={(e) => setNo(e.target.value)} placeholder="Uddoog অর্ডার আইডি" className={INPUT} />
            <button type="button" className={`${BTN} h-11`} disabled={busy || no.trim().length < 4} onClick={() => void run(() => saveManualUddoogOrderNo(r.orderId, no), 'জোড়া লেগেছে')}>জুড়ুন</button>
          </div>
          <button type="button" className={`${BTN_SKY} w-full`} disabled={busy} onClick={() => setPicking(true)}>Uddoog তালিকা থেকে বাছুন</button>
        </div>
      )}

      {picking && <PickSheet onClose={() => setPicking(false)} onPick={(orderNo) => { setPicking(false); void run(() => saveManualUddoogOrderNo(r.orderId, orderNo), 'জোড়া লেগেছে'); }} />}
      {asking && (
        <ConfirmDialog title="জোড়া খুলবেন?" message="Uddoog-এ থাকা অর্ডার বাতিল হবে না।" confirmLabel="জোড়া খুলুন"
          onConfirm={() => { setAsking(false); void run(() => removeUddoogOrderLink(r.orderId), 'জোড়া খোলা হয়েছে'); }} onCancel={() => setAsking(false)} />
      )}
    </article>
  );
}

function PickSheet({ onClose, onPick }: { onClose: () => void; onPick: (orderNo: string) => void }) {
  const [list, setList] = useState<RemoteUddoogOrder[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    void listRemoteUddoogOrders().then((r) => (r.ok ? setList(r.data || []) : setError(r.message || 'তালিকা আনা যায়নি')));
  }, []);
  const visible = (list || []).filter((o) => !o.used && `${o.orderNo} ${o.customer}`.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div className="animate-soft-fade-in fixed inset-0 z-[60] flex items-end justify-center bg-ink/45 backdrop-blur-[3px] md:items-center md:p-5" onClick={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true">
      <div className="animate-sheet-up flex max-h-[85dvh] w-full max-w-[520px] flex-col overflow-hidden rounded-t-[30px] bg-white shadow-[0_-12px_50px_rgba(26,26,26,0.22)] md:rounded-[28px]">
        <div className="space-y-2.5 border-b border-border-base/60 p-4">
          <div className="flex items-center justify-between">
            <h2 className="font-body text-[18px] font-black text-ink">Uddoog অর্ডার বাছুন</h2>
            <button type="button" className={BTN_LIGHT} onClick={onClose}>বন্ধ</button>
          </div>
          <div className="flex"><SearchBox value={q} onChange={setQ} placeholder="আইডি, নাম বা ফোন" /></div>
        </div>
        <div className="sleek-scrollbar flex-1 space-y-2 overflow-y-auto p-3" style={{ paddingBottom: 'calc(16px + env(safe-area-inset-bottom, 0px))' }}>
          {error && <ErrorNote>{error}</ErrorNote>}
          {!list && !error && <Loading />}
          {list && !visible.length && <Empty title="জোড়া দেওয়ার মতো অর্ডার নেই" />}
          {visible.map((o) => (
            <button key={o.orderNo} type="button" onClick={() => onPick(o.orderNo)} className="flex w-full items-center justify-between gap-2 rounded-2xl border border-border-base/70 p-3 text-left transition-all duration-brand active:scale-[0.98]">
              <span className="min-w-0">
                <span className="block font-mono text-[12.5px] font-bold text-ink">{o.orderNo}</span>
                <span className="block truncate font-body text-[11.5px] font-semibold text-muted">{o.customer || '—'} · {formatDateBn(o.createdAt ?? '')}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-body text-[14px] font-black text-ink">{taka(o.total)}</span>
                <span className="font-body text-[11px] font-semibold text-muted">{o.status}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
