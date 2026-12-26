'use client';

import { useCallback, useEffect, useState } from 'react';
import DateRangePicker, { type DateRange } from '@/components/common/DateRangePicker';
import SectionHeading from '@/components/common/SectionHeading';
import { getUddoogFinance, type FinanceView } from '@/app/actions/uddoogOrders';
import { formatDateBn } from '@/lib/dateFormat';
import { CARD, Chips, ErrorNote, Loading, MICRO, PANEL, Pill, taka } from './ui';

type View = 'overview' | 'orders' | 'payouts';

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const text = (r: Record<string, unknown>, k: string) => (r[k] === null || r[k] === undefined || r[k] === '' ? '—' : String(r[k]));
const num = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

function Tile({ label, value, money = true }: { label: string; value: number | null | undefined; money?: boolean }) {
  return (
    <div className={`${CARD} min-w-0 p-3`}>
      <div className={MICRO}>{label}</div>
      <div className="mt-0.5 truncate font-body text-[18px] font-black text-ink">{money ? taka(value) : typeof value === 'number' ? value.toLocaleString('en-US') : '—'}</div>
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows: { label: string; count: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  if (!rows.length) return null;
  return (
    <section className={PANEL}>
      <SectionHeading>{title}</SectionHeading>
      <div className="mt-2 space-y-2">
        {rows.map((r) => (
          <div key={r.label}>
            <div className="flex justify-between font-body text-[12px] font-bold text-ink"><span>{r.label}</span><span>{r.count}</span></div>
            <div className="mt-1 h-1.5 rounded-full bg-surface-muted"><div className="h-1.5 rounded-full bg-brand-light" style={{ width: `${(r.count / max) * 100}%` }} /></div>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function UddoogFinanceTab() {
  const [range, setRange] = useState<DateRange | null>(null);
  const [data, setData] = useState<FinanceView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>('overview');

  const load = useCallback(async (r: DateRange | null) => {
    setLoading(true);
    setError(null);
    const res = await getUddoogFinance(r ? { from: ymd(r.start), to: ymd(r.end) } : {});
    if (res.ok && res.data) setData(res.data);
    else setError(res.message || 'লোড ব্যর্থ');
    setLoading(false);
  }, []);
  useEffect(() => { void load(null); }, [load]);

  const sum = data?.summary ?? {};
  const totals = data?.sales?.totals ?? {};

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DateRangePicker active={!!range} range={range} allowClear inactiveLabel="সব সময়" minDaysBack={730} onApply={(r) => { setRange(r); void load(r); }} />
        <span className="font-body text-[11.5px] font-semibold text-muted">আপনার মূল লাভের হিসাবে মেশে না</span>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}
      {loading && <Loading />}

      {data && !loading && (
        <>
          <section className="relative overflow-hidden rounded-[24px] bg-gradient-to-br from-brand-light to-brand-light-hover p-5 text-white shadow-sh1 sm:p-6">
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_14%_0%,rgba(255,255,255,0.30),transparent_55%)]" />
            <div className="relative z-10 font-body text-[11px] font-extrabold uppercase tracking-[0.14em] text-white/90">ওয়ালেট ব্যালেন্স</div>
            <div className="relative z-10 mt-1 font-body text-[34px] font-black leading-tight text-white">{taka(sum.balance)}</div>
            <div className="relative z-10 mt-4 grid grid-cols-2 gap-3 border-t border-white/20 pt-3">
              <div><div className="font-body text-[11px] font-bold text-white/80">পেন্ডিং পেআউট</div><div className="font-body text-[18px] font-black text-white">{taka(sum.pending_payout)}</div></div>
              <div><div className="font-body text-[11px] font-bold text-white/80">আসছে (চলমান অর্ডার)</div><div className="font-body text-[18px] font-black text-white">{taka(sum.upcoming_earnings)}</div></div>
            </div>
          </section>

          <Chips<View> value={view} onChange={setView} items={[{ id: 'overview', label: 'সারাংশ' }, { id: 'orders', label: 'অর্ডার ধরে', count: data.earnings.length }, { id: 'payouts', label: 'পেআউট', count: data.payouts.length }]} />

          {view === 'overview' && (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <Tile label="ডেলিভার্ড আয়" value={sum.delivered_earning} />
                <Tile label="পেআউট পেয়েছেন" value={sum.payout_received} />
                <Tile label="প্রসেসিং-এ" value={sum.payout_processing} />
              </div>
              {data.sales ? (
                <>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <Tile label="মোট বিক্রি" value={totals.revenue} />
                    <Tile label="মোট লাভ" value={totals.earning} />
                    <Tile label="অর্ডার" value={totals.orders_count} money={false} />
                    <Tile label="পিস বিক্রি" value={totals.units_sold} money={false} />
                    <Tile label="গড় অর্ডার" value={typeof totals.average_order_value === 'number' ? Math.round(totals.average_order_value) : null} />
                    <Tile label="পরিশোধিত" value={totals.paid} />
                    <Tile label="বাকি" value={totals.due} />
                  </div>
                  <Breakdown title="অর্ডারের অবস্থা" rows={data.sales.byStatus} />
                  <Breakdown title="পেমেন্টের অবস্থা" rows={data.sales.byPayment} />
                  {data.sales.topProducts.length > 0 && (
                    <section className={PANEL}>
                      <SectionHeading>সেরা প্রোডাক্ট</SectionHeading>
                      <div className="mt-1 divide-y divide-border-base/60">
                        {data.sales.topProducts.slice(0, 10).map((p, i) => (
                          <div key={i} className="flex items-center gap-3 py-2.5">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-light/10 font-body text-[12px] font-black text-ink">{i + 1}</span>
                            <span className="line-clamp-2 min-w-0 flex-1 font-body text-[12.5px] font-bold text-ink">{p.name}</span>
                            <span className="shrink-0 text-right"><span className="block font-body text-[13px] font-black text-ink">{taka(p.revenue)}</span><span className="font-body text-[11px] font-semibold text-muted">{p.quantity} পিস</span></span>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </>
              ) : <ErrorNote>বিক্রির সারাংশ এখন আনা যায়নি।</ErrorNote>}
            </>
          )}

          {view === 'orders' && (
            <section className={`${PANEL} divide-y divide-border-base/60`}>
              {!data.earnings.length && <p className="py-4 text-center font-body text-[12.5px] text-muted">কোনো অর্ডার নেই</p>}
              {data.earnings.map((e, i) => {
                const no = text(e, 'order_no') !== '—' ? text(e, 'order_no') : text(e, 'id');
                return (
                  <div key={i} className="space-y-1.5 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-[12px] font-bold text-ink">{no}</div>
                        <div className="truncate font-body text-[11.5px] font-semibold text-muted">{data.vcByOrderNo[no] ? `${data.vcByOrderNo[no]} · ` : ''}{text(e, 'customer_name')} · মোট {taka(num(e.total))}</div>
                      </div>
                      <div className="shrink-0 font-body text-[15px] font-black text-success">{taka(num(e.earning))}</div>
                    </div>
                    <div className="flex flex-wrap gap-1.5"><Pill>{text(e, 'status')}</Pill><Pill tone="sky">পেআউট: {text(e, 'payout_status')}</Pill></div>
                  </div>
                );
              })}
            </section>
          )}

          {view === 'payouts' && (
            <section className={`${PANEL} divide-y divide-border-base/60`}>
              {!data.payouts.length && <p className="py-4 text-center font-body text-[12.5px] text-muted">কোনো পেআউট নেই</p>}
              {data.payouts.map((p, i) => (
                <div key={i} className="flex items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate font-body text-[13px] font-extrabold text-ink">{text(p, 'sheet_title')}</div>
                    <div className="truncate font-body text-[11.5px] font-semibold text-muted">{formatDateBn(String(p.paid_at ?? ''))} · {text(p, 'payout_method')}{p.bank_name ? ` · ${String(p.bank_name)}` : ''}{p.account_number ? ` · শেষে ${String(p.account_number).slice(-4)}` : ''}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-body text-[15px] font-black text-ink">{taka(num(p.amount))}</div>
                    <Pill tone={String(p.status) === 'paid' ? 'green' : 'amber'}>{text(p, 'status')}</Pill>
                  </div>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
