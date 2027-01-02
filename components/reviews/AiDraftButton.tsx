'use client';

import { useState } from 'react';
import { draftCustomerReply } from '@/app/actions/panda';
import { useToast } from '@/components/admin/Toast';

/** উত্তরের AI খসড়া। নিজে কিছু পোস্ট করে না; onDraft না দিলে খসড়া দেখিয়ে কপি করতে দেয়। */
export default function AiDraftButton({ kind, id, onDraft }: { kind: 'question' | 'review'; id: number; onDraft?: (text: string) => void }) {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [notes, setNotes] = useState<string[]>([]);

  const run = async () => {
    setBusy(true);
    try {
      const r = await draftCustomerReply(kind, id);
      setNotes(r.notes);
      setDraft(r.reply);
      if (r.reply) onDraft?.(r.reply);
      else showToast('খসড়া বানানো গেল না');
    } catch {
      showToast('AI এখন সাড়া দিচ্ছে না, একটু পরে চেষ্টা করুন');
    } finally {
      setBusy(false);
    }
  };

  const copy = () => {
    navigator.clipboard.writeText(draft).then(() => showToast('কপি হয়েছে'), () => showToast('কপি করা গেল না'));
  };

  return (
    <div className="mt-2.5">
      <button type="button" onClick={run} disabled={busy} className="h-11 rounded-full bg-surface-muted px-4 font-body text-[12.5px] font-extrabold text-ink active:scale-95 disabled:opacity-50">
        {busy ? 'লিখছে...' : 'AI দিয়ে উত্তরের খসড়া'}
      </button>
      {!onDraft && draft && (
        <div className="mt-2 rounded-2xl border border-border-base/80 bg-surface-muted/60 p-3">
          <p className="whitespace-pre-wrap font-body text-[13px] font-medium leading-relaxed text-ink">{draft}</p>
          <button type="button" onClick={copy} className="mt-2 h-11 rounded-full bg-white px-4 font-body text-[12.5px] font-extrabold text-ink shadow-sh1">কপি করুন</button>
        </div>
      )}
      {notes.map((n, i) => (
        <p key={i} className="mt-1.5 font-body text-[11.5px] font-bold text-[#92400E]">{n}</p>
      ))}
    </div>
  );
}
