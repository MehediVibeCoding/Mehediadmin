'use client';

import { useCallback, useEffect, useState } from 'react';
import UddoogClient from '@/components/uddoog/UddoogClient';
import UddoogOrdersTab from '@/components/uddoog/UddoogOrdersTab';
import UddoogAiTab from '@/components/uddoog/UddoogAiTab';
import UddoogFinanceTab from '@/components/uddoog/UddoogFinanceTab';
import { getUddoogPulse, type UddoogPulse } from '@/app/actions/aiContent';
import type { UddoogOverview } from '@/app/actions/uddoog';
import { Icon } from './ui';

type Section = 'products' | 'ai' | 'orders' | 'finance';

const SECTIONS: { id: Section; label: string }[] = [
  { id: 'products', label: 'প্রোডাক্ট' },
  { id: 'ai', label: 'AI লেখা' },
  { id: 'orders', label: 'অর্ডার' },
  { id: 'finance', label: 'আয়' },
];

const clock = (iso: string) => new Date(iso).toLocaleTimeString('bn-BD', { hour: 'numeric', minute: '2-digit' });

export default function UddoogShell({ initial }: { initial: UddoogOverview }) {
  const [section, setSection] = useState<Section>('products');
  const [pulse, setPulse] = useState<UddoogPulse | null>(null);
  const refresh = useCallback(() => { getUddoogPulse().then(setPulse).catch(() => {}); }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 30_000);
    const onVis = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [refresh, section]);

  const pause = pulse?.pause;
  const keys = pulse?.keys ?? [];

  return (
    <div className="space-y-3">
      {pause && (
        <div role="status" className={`flex items-start gap-2.5 rounded-[20px] border p-3.5 ${pause.kind === 'day' ? 'border-red-200/80 bg-red-50 text-danger' : 'border-amber-200 bg-amber-50 text-[#92400E]'}`}>
          <Icon name="clock" className="mt-0.5 h-5 w-5" />
          <div className="font-body text-[12.5px] font-semibold">
            <b className="block text-[13.5px] font-extrabold">{pause.kind === 'day' ? 'আজকের AI সীমা শেষ' : 'AI-এর মিনিটের সীমা শেষ'}</b>
            {pause.kind === 'day' ? `${clock(pause.until)}-এর দিকে নিজে থেকেই আবার চলবে।` : `${clock(pause.until)}-এ আবার চলবে, সাধারণত ১ থেকে ২ মিনিট।`}
          </div>
        </div>
      )}
      {section === 'ai' && keys.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-1">
          {keys.map((k) => (
            <span key={k.id} title={k.error || undefined}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-body text-[11px] font-extrabold ${k.state === 'ok' ? 'bg-success/10 text-ink' : k.state === 'day' || k.state === 'error' ? 'bg-red-50 text-danger' : 'bg-amber-50 text-[#92400E]'}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${k.state === 'ok' ? 'bg-success' : k.state === 'day' || k.state === 'error' ? 'bg-danger' : 'bg-amber-500'}`} />
              {k.label}{k.state === 'day' ? ' · আজ শেষ' : k.state === 'minute' && k.until ? ` · ${clock(k.until)}` : k.state === 'error' ? ' · ত্রুটি' : ''}
            </span>
          ))}
        </div>
      )}

      <nav className="flex gap-1 rounded-full border border-white/90 bg-white p-1 shadow-sh1" aria-label="Uddoog অংশ">
        {SECTIONS.map((s) => {
          const on = section === s.id;
          const badge = s.id === 'ai' ? pulse?.ready : 0;
          return (
            <button key={s.id} type="button" onClick={() => setSection(s.id)} aria-current={on}
              className={`flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full font-body text-[12.5px] font-extrabold transition-all duration-brand active:scale-95 ${on ? 'bg-brand-light text-white' : 'text-muted'}`}>
              {s.label}
              {!!badge && <span className={`rounded-full px-1.5 text-[10.5px] font-black leading-[18px] ${on ? 'bg-white/25' : 'bg-brand-light/15 text-ink'}`}>{badge}</span>}
            </button>
          );
        })}
      </nav>

      {section === 'products' && <UddoogClient initial={initial} />}
      {section === 'ai' && <UddoogAiTab onChanged={refresh} />}
      {section === 'orders' && <UddoogOrdersTab />}
      {section === 'finance' && <UddoogFinanceTab />}

      <a href="https://dropshop.com.bd" target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-1.5 py-2 font-body text-[12px] font-extrabold text-brand-light">
        Uddoog সাইটে যান <Icon name="external" className="h-3.5 w-3.5" />
      </a>
    </div>
  );
}
