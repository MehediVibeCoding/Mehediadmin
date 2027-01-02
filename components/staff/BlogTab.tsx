'use client';

import { useCallback, useEffect, useState } from 'react';
import { approveBlog, listPosts, rejectBlog } from '@/app/actions/staff';
import { useToast } from '@/components/admin/Toast';
import { BTN, BTN_DANGER, BTN_LIGHT, Empty, ErrorNote, Loading, PANEL, Pill } from '@/components/uddoog/ui';
import type { PostRow } from '@/lib/staff/types';

export default function BlogTab({ onChanged }: { onChanged: () => void }) {
  const [rows, setRows] = useState<PostRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const { showToast } = useToast();

  const load = useCallback(() => { listPosts('blogs').then(setRows).catch((e) => setError(e instanceof Error ? e.message : 'লোড হয়নি')); }, []);
  useEffect(load, [load]);

  const act = async (id: string, publish: boolean) => {
    setBusy(id + publish);
    try {
      const r = await approveBlog(id, publish);
      showToast(r.message);
      if (r.ok) { load(); onChanged(); }
    } finally {
      setBusy('');
    }
  };

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!rows) return <Loading />;
  if (!rows.length) return <Empty title="এখনো কোনো ব্লগের খসড়া নেই" hint="সেটিংসে সপ্তাহে ব্লগের সংখ্যা ঠিক থাকলে কর্মী ফাঁকা সময়ে লিখবে।" />;

  return (
    <div className="space-y-3">
      {rows.map((r) => {
        const b = r.blog;
        if (!b) return null;
        const done = r.status === 'published' || r.status === 'approved';
        return (
          <div key={r.id} className={PANEL}>
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone={r.status === 'published' ? 'green' : r.status === 'approved' ? 'sky' : r.status === 'rejected' ? 'gray' : 'amber'}>{r.status === 'published' ? 'প্রকাশিত' : r.status === 'approved' ? 'খসড়া গাইড পেজে' : r.status === 'rejected' ? 'বাতিল' : 'অনুমোদনের অপেক্ষায়'}</Pill>
              <span className="font-body text-[12px] font-semibold text-muted">{new Date(r.created_at).toLocaleDateString('bn-BD', { timeZone: 'Asia/Dhaka' })}</span>
            </div>
            <h3 className="mt-2 font-body text-[15px] font-extrabold text-ink">{b.title}</h3>
            <p className="mt-1 font-body text-[12.5px] font-medium text-muted">{b.metaDescription}</p>
            {r.notes.length > 0 && (
              <ul className="mt-2 space-y-1">{r.notes.map((n, i) => <li key={i} className={`rounded-xl px-3 py-1.5 font-body text-[12px] font-semibold ${n.level === 'red' ? 'bg-red-50 text-danger' : 'bg-amber-50 text-[#92400E]'}`}>{n.text}</li>)}</ul>
            )}
            <button type="button" className="mt-2 font-body text-[12.5px] font-extrabold text-[#0F6FC6]" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'লুকান' : 'পুরো লেখা পড়ুন'}</button>
            {open === r.id && (
              <div className="mt-2 space-y-3 font-body text-[13px] leading-relaxed text-ink">
                <p>{b.intro}</p>
                {b.sections.map((s, i) => (
                  <div key={i}><h4 className="font-extrabold">{s.heading}</h4>{s.paragraphs.map((p, j) => <p key={j} className="mt-1">{p}</p>)}</div>
                ))}
                {b.faqs.length > 0 && <div><h4 className="font-extrabold">সচরাচর প্রশ্ন</h4>{b.faqs.map((f, i) => <p key={i} className="mt-1"><b>{f.q}</b> {f.a}</p>)}</div>}
                {b.sources.length > 0 && <div><h4 className="font-extrabold">তথ্যসূত্র</h4>{b.sources.map((s) => <p key={s.url}><a className="text-[#0F6FC6] underline" href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a></p>)}</div>}
              </div>
            )}
            {!done && r.status !== 'rejected' && (
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={BTN} disabled={!!busy} onClick={() => act(r.id, true)}>{busy === r.id + 'true' ? '…' : 'অনুমোদন ও প্রকাশ'}</button>
                <button type="button" className={BTN_LIGHT} disabled={!!busy} onClick={() => act(r.id, false)}>শুধু খসড়া গাইড পেজে রাখুন</button>
                <button type="button" className={BTN_DANGER} disabled={!!busy} onClick={async () => { setBusy(r.id + 'rej'); try { const res = await rejectBlog(r.id, 'মালিক বাতিল করেছেন'); showToast(res.message); if (res.ok) { load(); onChanged(); } } finally { setBusy(''); } }}>বাতিল</button>
              </div>
            )}
            {b.pageUrl && <p className="mt-2 break-all font-body text-[12px] font-semibold text-muted">পেজ: {b.pageUrl}</p>}
          </div>
        );
      })}
    </div>
  );
}
