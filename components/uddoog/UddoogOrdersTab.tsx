'use client';

import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/components/admin/Toast';
import {
  listUddoogOrders,
  pushUddoogOrderNow,
  refreshAllUddoogOrders,
  refreshUddoogOrder,
  removeUddoogOrderLink,
  saveManualUddoogOrderNo,
  setUddoogOrdersEnabled,
  type UddoogOrderRowView,
} from '@/app/actions/uddoogOrders';
import { PAD as CARD, BTN, BTN_LIGHT } from './ui';


const STATUS_BN: Record<string, string> = {
  pending: 'পেন্ডিং',
  confirmed: 'কনফার্মড',
  shipped: 'শিপড',
  delivered: 'ডেলিভার্ড',
  rejected: 'রিজেক্টেড',
  cancelled: 'ক্যান্সেলড',
};

function Chip({ children, tone }: { children: React.ReactNode; tone: 'green' | 'amber' | 'red' | 'gray' | 'blue' }) {
  const t = {
    green: 'bg-emerald-50 text-emerald-700',
    amber: 'bg-amber-50 text-amber-700',
    red: 'bg-red-50 text-danger',
    gray: 'bg-surface-muted text-muted',
    blue: 'bg-blue-50 text-blue-700',
  }[tone];
  return <span className={`inline-block rounded-full px-2.5 py-1 font-body text-[11px] font-extrabold ${t}`}>{children}</span>;
}

type Group = 'issue' | 'todo' | 'sent';
const GROUPS: { id: Group; label: string; bar: string }[] = [
  { id: 'issue', label: 'সমস্যা', bar: 'bg-danger' },
  { id: 'todo', label: 'পাঠানো বাকি', bar: 'bg-warn' },
  { id: 'sent', label: 'পাঠানো', bar: 'bg-success' },
];
function groupOf(r: UddoogOrderRowView): Group {
  const closed = r.status === 'rejected' || r.status === 'cancelled';
  const s = r.link?.state;
  if (s === 'failed' || s === 'uncertain' || (s === 'sent' && closed)) return 'issue';
  return s === 'sent' || s === 'pushing' || closed ? 'sent' : 'todo';
}

export default function UddoogOrdersTab({ initialEnabled, onEnabledChange }: { initialEnabled: boolean; onEnabledChange: (v: boolean) => void }) {
  const [filter, setFilter] = useState<Group | null>(null);
  const { showToast } = useToast();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [rows, setRows] = useState<UddoogOrderRowView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await listUddoogOrders();
    if (r.ok) {
      setRows(r.data || []);
      setError(null);
    } else setError(r.message || 'লোড ব্যর্থ');
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggle() {
    const next = !enabled;
    if (next) {
      const ok = window.confirm(
        'অর্ডার সংযোগ চালু করবেন?\n\nচালু থাকলে অর্ডার কনফার্ম করলেই Uddoog-জোড়া আইটেমসহ আসল অর্ডার Uddoog-এ চলে যাবে (পার্সেলও পাঠাতে পারে)।\n\nনিশ্চিত থাকুন: ডেভেলপারের কাছ থেকে Pending/অ্যাডভান্সের উত্তর পেয়েছেন।'
      );
      if (!ok) return;
    }
    setBusy('switch');
    const r = await setUddoogOrdersEnabled(next);
    setBusy(null);
    if (r.ok) {
      setEnabled(next);
      onEnabledChange(next);
      showToast(next ? 'অর্ডার সংযোগ চালু' : 'অর্ডার সংযোগ বন্ধ');
    } else showToast(r.message || 'ব্যর্থ');
  }

  async function refreshAll() {
    setBusy('all');
    const r = await refreshAllUddoogOrders();
    setBusy(null);
    showToast(r.ok && r.data ? `${r.data.updated}টা আপডেট${r.data.failed ? `, ${r.data.failed}টা ব্যর্থ` : ''}` : r.message || 'ব্যর্থ');
    void load();
  }

  return (
    <div className="space-y-3">
      <div className={`${CARD} space-y-3`}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="font-body text-[14px] font-black text-ink">অর্ডার Uddoog-এ পাঠানো</div>
            <div className="mt-0.5 font-body text-[12px] leading-relaxed text-muted">
              {enabled
                ? 'চালু — অর্ডার কনফার্ম করলে Uddoog-জোড়া আইটেম নিজে থেকে Uddoog-এ যাবে।'
                : 'বন্ধ — কিছুই Uddoog-এ যাচ্ছে না। আপনি হাতে অর্ডার বসান, তারপর নিচে Uddoog নম্বর লিখে রাখুন।'}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            disabled={busy === 'switch'}
            onClick={() => void toggle()}
            className={`relative h-8 w-14 shrink-0 rounded-full transition ${enabled ? 'bg-emerald-500' : 'bg-gray-300'}`}
          >
            <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${enabled ? 'left-7' : 'left-1'}`} />
          </button>
        </div>
        <details className="rounded-[18px] bg-amber-50 p-3 font-body text-[12px] leading-relaxed text-amber-900">
          <summary className="cursor-pointer font-extrabold">⚠️ চালু করার আগে পড়ুন</summary>
          সুইচ চালুর আগে Uddoog-এর কাছে জেনে নিন: Pending অর্ডার কি নিজে চলে যায়? অ্যাডভান্স ৳২০০ কীভাবে ধরে? নইলে কাস্টমারের কাছ থেকে পুরো টাকা চাওয়া হতে পারে।
        </details>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {GROUPS.map((g) => (
          <button key={g.id} type="button" aria-pressed={filter === g.id} onClick={() => setFilter(filter === g.id ? null : g.id)}
            className={`${CARD} !p-3 text-center ${filter === g.id ? 'ring-2 ring-brand-light' : ''}`}>
            <div className="font-body text-[22px] font-black text-ink">{rows?.filter((r) => groupOf(r) === g.id).length ?? '…'}</div>
            <div className="font-body text-[11px] font-bold text-muted">{g.label}</div>
            <div className={`mx-auto mt-1.5 h-1 w-8 rounded-full ${g.bar}`} />
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between">
        <h3 className="font-body text-[13px] font-extrabold text-ink">Uddoog-জোড়া আইটেমসহ অর্ডার</h3>
        <button type="button" className={BTN_LIGHT} disabled={busy !== null} onClick={() => void refreshAll()}>
          {busy === 'all' ? 'রিফ্রেশ হচ্ছে…' : 'সব স্ট্যাটাস রিফ্রেশ'}
        </button>
      </div>

      {error && <p className="rounded-xl bg-red-50 p-3 font-body text-[12.5px] font-semibold text-danger">{error}</p>}
      {!rows && !error && <p className="text-center font-body text-[13px] text-muted">লোড হচ্ছে…</p>}
      {rows && rows.length === 0 && <div className={`${CARD} text-center font-body text-[13px] text-muted`}>এখনো কোনো অর্ডারে Uddoog-জোড়া আইটেম নেই।</div>}

      {rows && GROUPS.flatMap((g) => rows.filter((r) => groupOf(r) === g.id && (!filter || filter === g.id))).map((r) => (
        <OrderCard key={r.orderId} r={r} enabled={enabled} onChanged={load} toast={showToast} />
      ))}
    </div>
  );
}

function OrderCard({ r, enabled, onChanged, toast }: { r: UddoogOrderRowView; enabled: boolean; onChanged: () => Promise<void>; toast: (m: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const link = r.link;
  const canPush = enabled && r.status === 'confirmed' && (!link || link.state === 'failed') && r.items.some((i) => i.linked);
  const closedButSent = link?.state === 'sent' && (r.status === 'rejected' || r.status === 'cancelled');

  async function run(key: string, fn: () => Promise<{ ok: boolean; message?: string }>, okMsg: string) {
    setBusy(key);
    const res = await fn();
    setBusy(null);
    toast(res.ok ? okMsg : res.message || 'ব্যর্থ');
    await onChanged();
  }

  async function push() {
    setBusy('push');
    const res = await pushUddoogOrderNow(r.orderId);
    setBusy(null);
    if (!res.ok || !res.data) toast(res.message || 'ব্যর্থ');
    else {
      const o = res.data;
      toast(
        o.kind === 'sent' ? `Uddoog-এ গেছে: ${o.orderNo}`
        : o.kind === 'disabled' ? 'সুইচ বন্ধ আছে'
        : o.kind === 'already' ? 'আগেই পাঠানো হয়েছে'
        : o.kind === 'skipped' ? o.reason
        : o.message
      );
    }
    await onChanged();
  }

  return (
    <div className={`${CARD} relative overflow-hidden`}>
      <span className={`absolute inset-y-0 left-0 w-1.5 ${GROUPS.find((g) => g.id === groupOf(r))?.bar}`} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-body text-[14px] font-black text-ink">{r.orderNum}</div>
          <div className="font-body text-[12px] text-muted">{r.customerName} · {r.customerPhone}</div>
        </div>
        <div className="text-right">
          <Chip tone={r.status === 'confirmed' ? 'green' : r.status === 'pending' ? 'amber' : r.status === 'rejected' || r.status === 'cancelled' ? 'red' : 'blue'}>
            {STATUS_BN[r.status] || r.status}
          </Chip>
          <div className="mt-1 font-body text-[12px] font-bold text-ink">৳{r.total.toLocaleString('en-US')}</div>
        </div>
      </div>

      <ul className="mt-2 space-y-0.5 font-body text-[12px]">
        {r.items.map((i, idx) => (
          <li key={idx} className="flex items-start gap-1.5">
            <span className={i.linked ? 'text-emerald-600' : 'text-muted'}>{i.linked ? '●' : '○'}</span>
            <span className={i.linked ? 'text-ink' : 'text-muted'}>{i.name} × {i.qty}{i.linked ? '' : ' (আপনার নিজের — Uddoog-এ যাবে না)'}</span>
          </li>
        ))}
      </ul>

      <div className="mt-3 rounded-xl bg-surface-muted p-3">
        {!link && <div className="font-body text-[12px] font-semibold text-muted">Uddoog-এ এখনো জোড়া/পাঠানো হয়নি</div>}
        {link && (
          <div className="space-y-1 font-body text-[12.5px]">
            <div className="flex flex-wrap items-center gap-2">
              {link.state === 'sent' && <Chip tone="green">{link.origin === 'manual' ? 'হাতে জোড়া' : 'পাঠানো হয়েছে'}</Chip>}
              {link.state === 'pushing' && <Chip tone="amber">পাঠানো হচ্ছে…</Chip>}
              {link.state === 'failed' && <Chip tone="red">ব্যর্থ</Chip>}
              {link.state === 'uncertain' && <Chip tone="red">অনিশ্চিত</Chip>}
              {link.orderNo && <span className="font-mono text-[12px] font-bold text-ink">{link.orderNo}</span>}
            </div>
            {link.state === 'sent' && (
              <div className="text-muted">
                অর্ডার: <b className="text-ink">{link.uddoogStatus || '—'}</b> · পেমেন্ট: <b className="text-ink">{link.paymentStatus || '—'}</b>
              </div>
            )}
            {link.error && <div className="font-semibold text-danger">{link.error}</div>}
            {link.state === 'uncertain' && (
              <div className="text-amber-800">উত্তর পাওয়া যায়নি — অর্ডার Uddoog-এ তৈরি হয়ে থাকতে পারে। Uddoog প্যানেলে দেখুন; থাকলে নম্বরটা নিচে লিখে জোড়া দিন, না থাকলে &quot;জোড়া খুলুন&quot; চাপুন।</div>
            )}
            {closedButSent && <div className="font-semibold text-danger">এই অর্ডার এখানে বাতিল/রিজেক্ট, কিন্তু Uddoog-এ আছে — Uddoog প্যানেল থেকে বাতিল করুন।</div>}
          </div>
        )}

        <div className="mt-2 flex flex-wrap gap-2">
          {canPush && <button type="button" className={BTN} disabled={busy !== null} onClick={() => void push()}>{busy === 'push' ? 'পাঠাচ্ছে…' : link?.state === 'failed' ? 'আবার পাঠান' : 'Uddoog-এ পাঠান'}</button>}
          {link?.state === 'sent' && link.orderNo && (
            <button type="button" className={BTN_LIGHT} disabled={busy !== null} onClick={() => void run('ref', () => refreshUddoogOrder(r.orderId), 'স্ট্যাটাস আপডেট হয়েছে')}>
              {busy === 'ref' ? '…' : 'স্ট্যাটাস রিফ্রেশ'}
            </button>
          )}
          {link && link.state !== 'pushing' && (
            <button
              type="button"
              className={BTN_LIGHT}
              disabled={busy !== null}
              onClick={() => {
                if (window.confirm('জোড়া খুলবেন? (Uddoog-এ থাকা অর্ডার বাতিল হবে না)')) void run('rm', () => removeUddoogOrderLink(r.orderId), 'জোড়া খোলা হয়েছে');
              }}
            >
              জোড়া খুলুন
            </button>
          )}
        </div>

        {(!link || link.state === 'failed' || link.state === 'uncertain') && (
          <div className="mt-2 flex gap-2">
            <input
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="Uddoog নম্বর বসান (ORD-…)"
              className="min-w-0 flex-1 rounded-xl border border-border-base bg-white px-3 py-2 font-body text-[12.5px]"
            />
            <button type="button" className={BTN_LIGHT} disabled={busy !== null || manual.trim().length < 4} onClick={() => void run('man', () => saveManualUddoogOrderNo(r.orderId, manual), 'জোড়া লেগেছে')}>
              জুড়ুন
            </button>
          </div>
        )}
        {r.deliveryRef && <div className="mt-2 font-body text-[11.5px] text-muted">ইনভয়েসের ডেলিভারি রেফারেন্স: <b className="text-ink">{r.deliveryRef}</b></div>}
      </div>
    </div>
  );
}
