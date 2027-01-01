'use client';

import { useState } from 'react';
import { checkPlatform, saveConfig, type StaffOverview } from '@/app/actions/staff';
import { useToast } from '@/components/admin/Toast';
import { BTN, BTN_LIGHT, BTN_SKY, INPUT, MICRO, PANEL, Pill, Toggle } from '@/components/uddoog/ui';
import { POST_KINDS, type Slot, type StaffConfig } from '@/lib/staff/types';

const ENV_HELP: Record<string, string> = {
  facebook: 'META_PAGE_ID, META_PAGE_ACCESS_TOKEN',
  instagram: 'META_IG_USER_ID (আর Facebook-এর টোকেন)',
  threads: 'THREADS_USER_ID, THREADS_ACCESS_TOKEN',
};

export default function SettingsTab({ overview, onSaved }: { overview: StaffOverview; onSaved: (c: StaffConfig) => void }) {
  const [cfg, setCfg] = useState<StaffConfig>(overview.config);
  const [competitors, setCompetitors] = useState(overview.config.competitors.join('\n'));
  const [busy, setBusy] = useState(false);
  const { showToast } = useToast();

  const setSlot = (i: number, patch: Partial<Slot>) => setCfg({ ...cfg, slots: cfg.slots.map((s, j) => (j === i ? { ...s, ...patch } : s)) });

  const save = async () => {
    setBusy(true);
    try {
      const r = await saveConfig({ ...cfg, competitors: competitors.split('\n').map((x) => x.trim()).filter(Boolean) });
      showToast(r.message);
      if (r.ok && r.config) { setCfg(r.config); onSaved(r.config); }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className={PANEL}>
        <p className={MICRO}>দিনের পোস্ট (ঢাকার সময়)</p>
        <div className="mt-2 space-y-2.5">
          {cfg.slots.map((s, i) => (
            <div key={s.id} className="flex flex-wrap items-center gap-2 rounded-[18px] border border-border-base/70 p-2.5">
              <input type="checkbox" checked={s.on} onChange={(e) => setSlot(i, { on: e.target.checked })} aria-label="চালু" className="h-5 w-5" />
              <input type="time" value={s.time} onChange={(e) => setSlot(i, { time: e.target.value })} className={`${INPUT} !h-10 !w-[120px]`} />
              <select value={s.kind} onChange={(e) => setSlot(i, { kind: e.target.value as Slot['kind'] })} className={`${INPUT} !h-10 !w-auto min-w-[150px] flex-1`}>
                {POST_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
              </select>
              <button type="button" className={BTN_LIGHT} onClick={() => setCfg({ ...cfg, slots: cfg.slots.filter((_, j) => j !== i) })}>মুছুন</button>
            </div>
          ))}
        </div>
        {cfg.slots.length < 8 && (
          <button type="button" className={`${BTN_SKY} mt-2.5`} onClick={() => setCfg({ ...cfg, slots: [...cfg.slots, { id: `s${Date.now().toString(36).slice(-5)}`, time: '11:00', kind: 'tips', on: true }] })}>+ নতুন সময়</button>
        )}
      </div>

      <div className={PANEL}>
        <p className={MICRO}>কোথায় পোস্ট যাবে</p>
        {(['facebook', 'instagram', 'threads'] as const).map((p) => (
          <div key={p} className="border-b border-border-base/50 last:border-0">
            <Toggle on={cfg.platforms[p]} onClick={() => setCfg({ ...cfg, platforms: { ...cfg.platforms, [p]: !cfg.platforms[p] } })} label={p === 'facebook' ? 'Facebook পেজ' : p === 'instagram' ? 'Instagram' : 'Threads'}
              sub={overview.platforms[p] ? 'টোকেন বসানো আছে' : `টোকেন নেই, Vercel env লাগবে: ${ENV_HELP[p]}`} />
            {overview.platforms[p] && (
              <button type="button" className="mb-2 font-body text-[12px] font-extrabold text-brand-primary" onClick={async () => { const r = await checkPlatform(p); showToast(r.message); }}>সংযোগ পরীক্ষা করুন</button>
            )}
          </div>
        ))}
        <p className="mt-2 font-body text-[11.5px] font-medium text-muted">ওয়েবসাইটের ব্লগ আলাদা, ব্লগ ট্যাবে অনুমোদন দিলেই যায়।</p>
      </div>

      <div className={PANEL}>
        <p className={MICRO}>কাজের নিয়ম</p>
        <Toggle on={cfg.yieldToProducts} onClick={() => setCfg({ ...cfg, yieldToProducts: !cfg.yieldToProducts })} label="প্রোডাক্টের কাজ আগে" sub="উদ্যোগের প্রোডাক্ট লাইনে থাকলে AI কর্মী নতুন কাজ ধরবে না (পোস্ট প্রকাশ বাদে)" />
        <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
          <label className="font-body text-[12px] font-extrabold text-ink">সপ্তাহে ব্লগ<input type="number" min={0} max={7} value={cfg.blogPerWeek} onChange={(e) => setCfg({ ...cfg, blogPerWeek: Number(e.target.value) })} className={`${INPUT} mt-1`} /></label>
          <label className="font-body text-[12px] font-extrabold text-ink">দিনে প্রোডাক্ট অডিট<input type="number" min={0} max={30} value={cfg.auditPerDay} onChange={(e) => setCfg({ ...cfg, auditPerDay: Number(e.target.value) })} className={`${INPUT} mt-1`} /></label>
          <label className="font-body text-[12px] font-extrabold text-ink">লেখায় ব্র্যান্ডের নাম<input value={cfg.brandName} onChange={(e) => setCfg({ ...cfg, brandName: e.target.value })} className={`${INPUT} mt-1`} /></label>
        </div>
        <label className="mt-2.5 block font-body text-[12px] font-extrabold text-ink">আপনার অতিরিক্ত লেখার নিয়ম (ঐচ্ছিক)
          <textarea value={cfg.extraRules} onChange={(e) => setCfg({ ...cfg, extraRules: e.target.value })} rows={3} placeholder="যেমন: সবসময় শেষে ক্যাশ অন ডেলিভারির কথা লিখবে" className="mt-1 w-full rounded-[18px] border border-border-base/80 bg-surface-muted/50 p-3 font-body text-[13px] font-medium focus:bg-white" />
        </label>
        <label className="mt-2.5 block font-body text-[12px] font-extrabold text-ink">প্রতিযোগীর সাইট (প্রতি লাইনে একটা, https:// সহ)
          <textarea value={competitors} onChange={(e) => setCompetitors(e.target.value)} rows={3} placeholder="https://example.com" className="mt-1 w-full rounded-[18px] border border-border-base/80 bg-surface-muted/50 p-3 font-body text-[13px] font-medium focus:bg-white" />
        </label>
      </div>

      <div className={PANEL}>
        <p className={MICRO}>সংযোগের অবস্থা</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Pill tone={overview.keys.length ? 'green' : 'red'}>Gemini Key {overview.keys.length}টি</Pill>
          <Pill tone={overview.tavilyKeys ? 'green' : 'amber'}>Tavily {overview.tavilyKeys}টি</Pill>
          <Pill tone={overview.gsc ? 'green' : 'gray'}>{overview.gsc ? 'Search Console যুক্ত' : 'Search Console নেই'}</Pill>
        </div>
        {!overview.gsc && <p className="mt-2 font-body text-[11.5px] font-medium text-muted">SEO রিপোর্টের জন্য Vercel env-এ GSC_SITE_URL (যেমন sc-domain:vangcur.com) বসান, আর GA4-এর সার্ভিস অ্যাকাউন্ট ইমেইলকে Search Console-এ ব্যবহারকারী করুন।</p>}
      </div>

      <button type="button" className={`${BTN} w-full`} disabled={busy} onClick={save}>{busy ? 'সেভ হচ্ছে…' : 'সেটিংস সেভ করুন'}</button>
    </div>
  );
}
