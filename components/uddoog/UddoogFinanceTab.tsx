'use client';

import { useCallback, useEffect, useState } from 'react';
import { getUddoogFinance, type FinanceView } from '@/app/actions/uddoogOrders';

const CARD = 'rounded-2xl border border-border-base bg-white p-4 shadow-sh1';
const BTN = 'rounded-xl bg-brand-light px-4 py-2.5 font-body text-[13px] font-bold text-white transition active:scale-[0.97] disabled:opacity-50';

const SUMMARY_LABELS: { key: string; label: string; tone: string }[] = [
  { key: 'balance', label: 'ওয়ালেট ব্যালেন্স', tone: 'from-emerald-500 to-emerald-600' },
  { key: 'pending_payout', label: 'পেন্ডিং পেআউট', tone: 'from-amber-500 to-orange-500' },
  { key: 'upcoming_earnings', label: 'আসছে (চলমান অর্ডার)', tone: 'from-sky-500 to-blue-600' },
  { key: 'delivered_earning', label: 'ডেলিভার্ড অর্ডারের আয়', tone: 'from-violet-500 to-purple-600' },
  { key: 'payout_received', label: 'পেআউট পেয়েছেন', tone: 'from-teal-500 to-cyan-600' },
  { key: 'payout_processing', label: 'প্রসেসিং-এ', tone: 'from-rose-500 to-pink-600' },
];

function money(n: unknown): string {
  const v = typeof n === 'number' ? n : Number(n);
  return Number.isFinite(v) ? `৳${v.toLocaleString('en-US')}` : '—';
}
function text(r: Record<string, unknown>, k: string): string {
  const v = r[k];
  return v === null || v === undefined || v === '' ? '—' : String(v);
}
function dateText(v: unknown): string {
  if (!v) return '—';
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('bn-BD', { dateStyle: 'medium' });
}

function Pill({ label, value }: { label: string; value: string }) {
  return (
    <span className="rounded-full bg-surface-muted px-2.5 py-1 font-body text-[11px] font-bold text-muted">
      {label}: <span className="text-ink">{value}</span>
    </span>
  );
}

export default function UddoogFinanceTab() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState<FinanceView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (f: string, t: string) => {
    setLoading(true);
    setError(null);
    const r = await getUddoogFinance({ from: f || undefined, to: t || undefined });
    if (r.ok && r.data) setData(r.data);
    else setError(r.message || 'লোড ব্যর্থ');
    setLoading(false);
  }, []);

  useEffect(() => {
    void load('', '');
  }, [load]);

  const extraKeys = data ? Object.keys(data.summary).filter((k) => !SUMMARY_LABELS.some((s) => s.key === k)) : [];

  return (
    <div className="space-y-3">
      <div className={`${CARD} flex flex-wrap items-end gap-2`}>
        <label className="font-body text-[12px] font-bold text-ink">
          থেকে
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 block rounded-xl border border-border-base px-3 py-2 text-[13px]" />
        </label>
        <label className="font-body text-[12px] font-bold text-ink">
          পর্যন্ত
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 block rounded-xl border border-border-base px-3 py-2 text-[13px]" />
        </label>
        <button type="button" className={BTN} disabled={loading} onClick={() => void load(from, to)}>
          {loading ? 'আনছে…' : 'দেখুন'}
        </button>
        <p className="w-full font-body text-[11.5px] text-muted">শুধু দেখার জন্য — এই ডাটা আপনার ডাটাবেজে কপি হয় না, আপনার নিজস্ব সেলস/লাভের হিসাবে মেশে না।</p>
      </div>

      {error && <p className="rounded-xl bg-red-50 p-3 font-body text-[12.5px] font-semibold text-danger">{error}</p>}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {SUMMARY_LABELS.filter((s) => data.summary[s.key] !== undefined).map((s) => (
              <div key={s.key} className={`rounded-2xl bg-gradient-to-br ${s.tone} p-3.5 text-white shadow-sh1`}>
                <div className="font-body text-[11px] font-bold opacity-90">{s.label}</div>
                <div className="mt-1 font-body text-[20px] font-black">{money(data.summary[s.key])}</div>
              </div>
            ))}
          </div>
          {extraKeys.length > 0 && (
            <div className={`${CARD} flex flex-wrap gap-1.5`}>
              {extraKeys.map((k) => <Pill key={k} label={k} value={money(data.summary[k])} />)}
            </div>
          )}

          <div className={CARD}>
            <h3 className="font-body text-[14px] font-black text-ink">পেআউট ইতিহাস</h3>
            {data.payouts.length === 0 && <p className="mt-2 font-body text-[12.5px] text-muted">কোনো পেআউট নেই।</p>}
            <div className="mt-2 divide-y divide-border-base">
              {data.payouts.map((p, i) => (
                <div key={i} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate font-body text-[13px] font-bold text-ink">{text(p, 'sheet_title')}</div>
                    <div className="font-body text-[11.5px] text-muted">
                      {dateText(p.paid_at)} · {text(p, 'payout_method')} {p.account_number ? `· ${String(p.account_number)}` : ''}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-body text-[14px] font-black text-ink">{money(p.amount)}</div>
                    <span className={`font-body text-[11px] font-extrabold ${String(p.status) === 'paid' ? 'text-emerald-600' : 'text-amber-600'}`}>{text(p, 'status')}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className={CARD}>
            <h3 className="font-body text-[14px] font-black text-ink">অর্ডার ধরে আয়</h3>
            {data.earnings.length === 0 && <p className="mt-2 font-body text-[12.5px] text-muted">কোনো অর্ডার নেই।</p>}
            <div className="mt-2 divide-y divide-border-base">
              {data.earnings.map((e, i) => {
                const no = text(e, 'order_no') !== '—' ? text(e, 'order_no') : text(e, 'id');
                const vc = data.vcByOrderNo[no];
                return (
                  <div key={i} className="space-y-1.5 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-[12px] font-bold text-ink">{no}{vc ? <span className="ml-2 font-body text-brand-light">{vc}</span> : null}</div>
                        <div className="truncate font-body text-[11.5px] text-muted">{text(e, 'customer_name')} · মোট {money(e.total)}</div>
                      </div>
                      <div className="font-body text-[14px] font-black text-emerald-600">{money(e.earning)}</div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Pill label="অর্ডার" value={text(e, 'status')} />
                      <Pill label="পেআউট" value={text(e, 'payout_status')} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
