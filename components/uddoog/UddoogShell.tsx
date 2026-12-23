'use client';

import { useEffect, useState } from 'react';
import UddoogClient from '@/components/uddoog/UddoogClient';
import UddoogOrdersTab from '@/components/uddoog/UddoogOrdersTab';
import UddoogAiTab from '@/components/uddoog/UddoogAiTab';
import UddoogFinanceTab from '@/components/uddoog/UddoogFinanceTab';
import { getUddoogPulse, type UddoogPulse } from '@/app/actions/aiContent';
import type { UddoogOverview } from '@/app/actions/uddoog';
import { CARD } from './ui';

type Section = 'products' | 'ai' | 'orders' | 'finance';

const when = (iso: string) => new Date(iso).toLocaleString('bn-BD', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export default function UddoogShell({ initial }: { initial: UddoogOverview }) {
  const [section, setSection] = useState<Section>('products');
  const [pulse, setPulse] = useState<UddoogPulse | null>(null);
  const [ordersOn, setOrdersOn] = useState(initial.ordersEnabled);
  useEffect(() => {
    const load = () => getUddoogPulse().then(setPulse).catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [section]);

  const steps: { id: Section; icon: string; label: string; value: string | number; sub: string }[] = [
    { id: 'products', icon: '📦', label: 'প্রোডাক্ট', value: initial.linked, sub: 'জোড়া' },
    { id: 'ai', icon: '✍️', label: 'AI লেখা', value: pulse ? pulse.ready : '…', sub: 'অনুমোদনে' },
    { id: 'orders', icon: '🚚', label: 'অর্ডার', value: ordersOn ? 'অটো' : 'হাতে', sub: 'পাঠানো' },
    { id: 'finance', icon: '💰', label: 'আয়', value: '৳', sub: 'হিসাব' },
  ];
  const run = initial.lastRun;
  const live: { id: Section; dot: string; name: string; text: string }[] = [
    { id: 'products', dot: !run ? 'bg-border-base' : run.ok ? 'bg-success' : 'bg-danger', name: 'Uddoog সিঙ্ক', text: run ? `${run.ok ? 'সফল' : 'ব্যর্থ'} · ${when(run.at)}` : 'এখনো চলেনি' },
    { id: 'ai', dot: pulse?.failed ? 'bg-danger' : pulse?.auto ? 'bg-success' : 'bg-border-base', name: 'AI লেখক', text: pulse ? `${pulse.paused ? 'সীমা শেষ, বিরতিতে' : pulse.auto ? 'নিজে চলছে' : 'অটো বন্ধ'} · লাইনে ${pulse.waiting}${pulse.failed ? ` · ব্যর্থ ${pulse.failed}` : ''}` : '…' },
    { id: 'orders', dot: ordersOn ? 'bg-success' : 'bg-border-base', name: 'অর্ডার পাঠানো', text: ordersOn ? 'কনফার্ম করলেই যাবে' : 'বন্ধ, হাতে বসাতে হবে' },
  ];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-4 gap-2">
        {steps.map((s, i) => {
          const on = section === s.id;
          return (
            <button key={s.id} type="button" onClick={() => setSection(s.id)} aria-current={on}
              className={`relative rounded-[20px] border px-1 pb-2.5 pt-3 text-center transition active:scale-95 ${on ? 'border-transparent bg-brand-grad text-white shadow-sh2' : 'border-white/90 bg-white text-ink shadow-sh1'}`}>
              <span className={`absolute left-2 top-1.5 font-body text-[10px] font-black ${on ? 'opacity-80' : 'text-muted'}`}>{i + 1}</span>
              <span className="block text-[18px]">{s.icon}</span>
              <span className="block font-body text-[11.5px] font-extrabold">{s.label}</span>
              <span className="block font-body text-[17px] font-black leading-tight">{s.value}</span>
              <span className="block font-body text-[9.5px] font-bold opacity-70">{s.sub}</span>
            </button>
          );
        })}
      </div>

      <div className={`${CARD} divide-y divide-border-base/60 px-4`}>
        {live.map((l) => (
          <button key={l.id} type="button" onClick={() => setSection(l.id)} className="flex w-full items-center gap-2.5 py-2.5 text-left">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${l.dot}`} />
            <span className="shrink-0 font-body text-[12.5px] font-extrabold text-ink">{l.name}</span>
            <span className="min-w-0 flex-1 truncate text-right font-body text-[11.5px] font-semibold text-muted">{l.text}</span>
            <span className="text-muted">›</span>
          </button>
        ))}
      </div>

      {section === 'products' && <UddoogClient initial={initial} />}
      {section === 'ai' && <UddoogAiTab />}
      {section === 'orders' && <UddoogOrdersTab initialEnabled={ordersOn} onEnabledChange={setOrdersOn} />}
      {section === 'finance' && <UddoogFinanceTab />}

      <a href="https://dropshop.com.bd" target="_blank" rel="noopener noreferrer" className="block py-2 text-center font-body text-[12px] font-extrabold text-brand-light">Uddoog সাইটে যান ↗</a>
    </div>
  );
}
