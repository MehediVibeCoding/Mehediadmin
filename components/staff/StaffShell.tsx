'use client';

import { useCallback, useEffect, useState } from 'react';
import { getStaffOverview, runStaffNow, saveConfig, type StaffOverview } from '@/app/actions/staff';
import { useToast } from '@/components/admin/Toast';
import { BTN_SKY, PANEL, Pill, Toggle } from '@/components/uddoog/ui';
import BlogTab from './BlogTab';
import PostsTab from './PostsTab';
import ReportsTab from './ReportsTab';
import SettingsTab from './SettingsTab';
import type { StaffConfig } from '@/lib/staff/types';

type Section = 'posts' | 'blog' | 'reports' | 'settings';

const clock = (iso: string) => new Date(iso).toLocaleTimeString('bn-BD', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit' });
const STATE_TEXT: Record<string, string> = { worked: 'কাজ করেছে', idle: 'কাজ নেই', paused: 'সীমার বিরতি', busy: 'প্রোডাক্টের কাজ চলছে', off: 'বন্ধ', error: 'সমস্যা' };

export default function StaffShell({ initial }: { initial: StaffOverview }) {
  const [ov, setOv] = useState(initial);
  const [section, setSection] = useState<Section>('posts');
  const [running, setRunning] = useState(false);
  const { showToast } = useToast();

  const refresh = useCallback(() => { getStaffOverview().then(setOv).catch(() => {}); }, []);
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 90_000);
    return () => clearInterval(t);
  }, [refresh]);

  const toggle = async () => {
    const next = !ov.config.enabled;
    const r = await saveConfig({ enabled: next });
    showToast(r.ok ? (next ? 'AI কর্মী চালু হয়েছে' : 'AI কর্মী বন্ধ হয়েছে') : r.message);
    if (r.ok) refresh();
  };

  const runNow = async () => {
    setRunning(true);
    try {
      const r = await runStaffNow();
      showToast(r.message);
      refresh();
    } finally {
      setRunning(false);
    }
  };

  const tick = ov.state.lastTick;
  const c = ov.counts;
  const SECTIONS: { id: Section; label: string; badge?: number }[] = [
    { id: 'posts', label: 'পোস্ট', badge: c.needsImage + c.review },
    { id: 'blog', label: 'ব্লগ', badge: c.blogs },
    { id: 'reports', label: 'রিপোর্ট', badge: c.newReports },
    { id: 'settings', label: 'সেটিংস' },
  ];

  return (
    <div className="space-y-3">
      <div className={PANEL}>
        <Toggle on={ov.config.enabled} onClick={toggle} label="AI কর্মী" sub={ov.config.enabled ? 'চালু। প্রতি ৫ মিনিটে একটা করে কাজ করে' : 'বন্ধ। কিছুই নিজে থেকে চলবে না'} />
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {ov.productBusy && ov.config.yieldToProducts && <Pill tone="amber">প্রোডাক্টের কাজ চলছে, তাই AI কর্মী অপেক্ষায়</Pill>}
          {tick && <Pill tone={tick.state === 'error' ? 'red' : tick.state === 'paused' ? 'amber' : 'gray'}>{STATE_TEXT[tick.state] ?? tick.state} · {clock(tick.at)}</Pill>}
          {c.needsImage > 0 && <Pill tone="amber">ছবি দরকার: {c.needsImage.toLocaleString('bn-BD')}টি</Pill>}
          {c.review > 0 && <Pill tone="sky">অনুমোদনের অপেক্ষায়: {c.review.toLocaleString('bn-BD')}টি</Pill>}
          {c.approved > 0 && <Pill tone="green">সময়ের অপেক্ষায়: {c.approved.toLocaleString('bn-BD')}টি</Pill>}
          {(c.attention ?? 0) > 0 && <Pill tone="red">হোল্ড: {(c.attention ?? 0).toLocaleString('bn-BD')}টি</Pill>}
          {(c.missed ?? 0) > 0 && <Pill tone="amber">মিসড: {(c.missed ?? 0).toLocaleString('bn-BD')}টি</Pill>}
          {ov.tokenHealth?.some((t) => t.status === 'expiring' || t.status === 'expired') && <Pill tone="red">টোকেন নবায়ন দরকার</Pill>}
          <button type="button" className={`${BTN_SKY} ml-auto h-11 lg:h-9`} disabled={running} onClick={runNow}>{running ? 'চলছে…' : 'এখনই একধাপ চালান'}</button>
        </div>
        {tick && tick.state !== 'idle' && <p className="mt-2 font-body text-[12px] font-medium text-muted">{tick.message}</p>}
        {ov.keys.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {ov.keys.map((k) => <Pill key={k.id} tone={k.state === 'ok' ? 'green' : k.state === 'minute' ? 'amber' : 'red'}>{k.label}{k.state === 'day' ? ' · আজ শেষ' : k.state === 'minute' && k.until ? ` · ${clock(k.until)}` : k.state === 'error' ? ' · ত্রুটি' : ''}</Pill>)}
          </div>
        )}
      </div>

      <nav className="flex gap-1 rounded-full border border-white/90 bg-white p-1 shadow-sh1" aria-label="AI কর্মীর অংশ">
        {SECTIONS.map((s) => {
          const on = section === s.id;
          return (
            <button key={s.id} type="button" onClick={() => setSection(s.id)} aria-current={on}
              className={`flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full font-body text-[12.5px] font-extrabold transition-all duration-brand active:scale-95 ${on ? 'bg-brand-light text-white' : 'text-muted'}`}>
              {s.label}
              {!!s.badge && <span className={`rounded-full px-1.5 text-[10.5px] font-black leading-[18px] ${on ? 'bg-white/25' : 'bg-brand-light/15 text-ink'}`}>{s.badge}</span>}
            </button>
          );
        })}
      </nav>

      {section === 'posts' && <PostsTab onChanged={refresh} />}
      {section === 'blog' && <BlogTab onChanged={refresh} />}
      {section === 'reports' && <ReportsTab />}
      {section === 'settings' && <SettingsTab overview={ov} onSaved={(config: StaffConfig) => setOv({ ...ov, config })} />}
    </div>
  );
}
