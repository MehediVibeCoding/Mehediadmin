'use client';

import { useState } from 'react';
import UddoogClient from '@/components/uddoog/UddoogClient';
import UddoogOrdersTab from '@/components/uddoog/UddoogOrdersTab';
import UddoogAiTab from '@/components/uddoog/UddoogAiTab';
import UddoogFinanceTab from '@/components/uddoog/UddoogFinanceTab';
import type { UddoogOverview } from '@/app/actions/uddoog';

type Section = 'products' | 'ai' | 'orders' | 'finance';

const SECTIONS: { id: Section; label: string; sub: string }[] = [
  { id: 'products', label: 'প্রোডাক্ট ও স্টক', sub: 'ইমপোর্ট · মেলান · সিঙ্ক' },
  { id: 'ai', label: 'AI লেখক', sub: 'লেখা · অনুমোদন' },
  { id: 'orders', label: 'অর্ডার', sub: 'পাঠানো · স্ট্যাটাস' },
  { id: 'finance', label: 'ফাইন্যান্স', sub: 'পেআউট · আয়' },
];

export default function UddoogShell({ initial }: { initial: UddoogOverview }) {
  const [section, setSection] = useState<Section>('products');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-base bg-white p-4 shadow-sh1">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-light text-[20px] text-white">🚚</div>
          <div>
            <div className="font-body text-[15px] font-black text-ink">Uddoog DropShop</div>
            <div className="font-body text-[12px] font-semibold text-muted">Vangcur Gadgets · ড্রপশিপিং সংযোগ</div>
          </div>
        </div>
        <a
          href="https://dropshop.com.bd"
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-xl border border-border-base bg-white px-4 py-2.5 font-body text-[13px] font-extrabold text-ink transition active:scale-[0.97]"
        >
          Uddoog সাইটে যান ↗
        </a>
      </div>

      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 rounded-2xl bg-surface-muted p-1.5">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setSection(s.id)}
            className={`rounded-xl px-2 py-2.5 text-center transition ${section === s.id ? 'bg-white shadow-sh1' : ''}`}
          >
            <div className={`font-body text-[13px] font-extrabold ${section === s.id ? 'text-ink' : 'text-muted'}`}>{s.label}</div>
            <div className="font-body text-[10.5px] font-semibold text-muted">{s.sub}</div>
          </button>
        ))}
      </div>

      {section === 'products' && <UddoogClient initial={initial} />}
      {section === 'ai' && <UddoogAiTab />}
      {section === 'orders' && <UddoogOrdersTab initialEnabled={initial.ordersEnabled} />}
      {section === 'finance' && <UddoogFinanceTab />}
    </div>
  );
}
