'use client';

import { useCallback, useEffect, useState } from 'react';
import { applyProposal, listReports, revertProposal, setReportStatus } from '@/app/actions/staff';
import { useToast } from '@/components/admin/Toast';
import { BTN, BTN_LIGHT, Chips, Empty, ErrorNote, Loading, PANEL, Pill } from '@/components/uddoog/ui';
import type { AuditProposal, ReportRow } from '@/lib/staff/types';

type Filter = 'all' | 'audit' | 'brief' | 'watch' | 'competitor' | 'seo' | 'weekly';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'সব' },
  { id: 'brief', label: 'ব্রিফ' },
  { id: 'audit', label: 'প্রোডাক্ট অডিট' },
  { id: 'watch', label: 'সাইট পাহারা' },
  { id: 'competitor', label: 'প্রতিযোগী' },
  { id: 'seo', label: 'SEO' },
  { id: 'weekly', label: 'সাপ্তাহিক' },
];

export default function ReportsTab() {
  const [filter, setFilter] = useState<Filter>('all');
  const [rows, setRows] = useState<ReportRow[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const { showToast } = useToast();

  const load = useCallback(() => { listReports(filter).then((r) => { setRows(r); setError(''); }).catch((e) => setError(e instanceof Error ? e.message : 'লোড হয়নি')); }, [filter]);
  useEffect(() => { setRows(null); load(); }, [load]);

  const apply = async (id: string, i: number) => {
    setBusy(id + i);
    try {
      const r = await applyProposal(id, i);
      showToast(r.message);
      if (r.ok) load();
    } finally {
      setBusy('');
    }
  };
  const revert = async (id: string, i: number) => {
    setBusy(id + 'u' + i);
    try {
      const r = await revertProposal(id, i);
      showToast(r.message);
      if (r.ok) load();
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-3">
      <Chips items={FILTERS} value={filter} onChange={setFilter} />
      {error && <ErrorNote>{error}</ErrorNote>}
      {!rows && !error && <Loading />}
      {rows && !rows.length && <Empty title="এখনো কোনো রিপোর্ট নেই" hint="AI কর্মী চালু থাকলে নিজে থেকে তৈরি হবে।" />}
      {rows?.map((r) => {
        const proposals = ((r.data as { proposals?: AuditProposal[] })?.proposals || []) as AuditProposal[];
        return (
          <div key={r.id} className={PANEL}>
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone={r.status === 'applied' ? 'green' : r.status === 'dismissed' ? 'gray' : 'sky'}>{FILTERS.find((f) => f.id === r.kind)?.label ?? r.kind}</Pill>
              <span className="font-body text-[12px] font-semibold text-muted">{new Date(r.created_at).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
            </div>
            <h3 className="mt-2 font-body text-[14.5px] font-extrabold text-ink">{r.title}</h3>
            <p className="mt-1.5 whitespace-pre-wrap break-words font-body text-[13px] font-medium leading-relaxed text-ink">{r.body}</p>
            {proposals.length > 0 && (
              <div className="mt-3 space-y-2.5">
                {proposals.map((p, i) => (
                  <div key={i} className="rounded-[18px] border border-border-base/70 bg-surface-muted/40 p-3">
                    <p className="font-body text-[11px] font-extrabold uppercase text-muted">{p.field}</p>
                    {p.current && <p className="mt-1 font-body text-[12px] text-muted line-through">{p.current.slice(0, 300)}</p>}
                    <p className="mt-1 font-body text-[13px] font-semibold text-ink">{p.proposed}</p>
                    <p className="mt-1 font-body text-[11.5px] font-medium text-muted">{p.why}</p>
                    {p.auditorNote && <p className="mt-1 font-body text-[11.5px] font-bold text-[#92400E]">{p.auditorNote}</p>}
                    {p.applicable ? (
                      <button type="button" className={`${BTN} mt-2`} disabled={!!busy} onClick={() => apply(r.id, i)}>{busy === r.id + i ? '…' : 'এটা বসান'}</button>
                    ) : p.appliedAt && p.backup !== undefined ? (
                      <button type="button" className={`${BTN_LIGHT} mt-2`} disabled={!!busy} onClick={() => revert(r.id, i)}>{busy === r.id + 'u' + i ? '…' : 'আগের লেখায় ফিরুন'}</button>
                    ) : (
                      <p className="mt-1.5 font-body text-[11.5px] font-extrabold text-muted">বসানো হয়েছে বা নিজে এডিট করতে হবে</p>
                    )}
                  </div>
                ))}
              </div>
            )}
            {r.status === 'new' && r.kind !== 'brief' && (
              <button type="button" className={`${BTN_LIGHT} mt-3`} onClick={async () => { await setReportStatus(r.id, 'dismissed'); load(); }}>দেখা হয়েছে</button>
            )}
          </div>
        );
      })}
    </div>
  );
}
