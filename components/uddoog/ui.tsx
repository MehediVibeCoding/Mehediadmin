// Uddoog পেজের শেয়ার্ড অংশ। ক্লাস DESIGN_SYSTEM.md §৫ থেকে (স্কাই-ব্লু, গ্রেডিয়েন্ট ও রঙিন শ্যাডো ছাড়া)।
import type { ReactNode } from 'react';

export const CARD = 'rounded-[20px] border border-white/90 bg-white shadow-sh1';
export const PANEL = 'rounded-[24px] border border-white/90 bg-white p-3.5 shadow-sh1 sm:p-4';
const B = 'inline-flex h-11 lg:h-10 items-center justify-center gap-1.5 rounded-full px-4 font-body text-[12.5px] font-extrabold transition-all duration-brand active:scale-95 disabled:opacity-50';
export const BTN = `${B} bg-brand-light text-white hover:bg-brand-light-hover`;
export const BTN_LIGHT = `${B} bg-surface-muted text-ink hover:bg-border-base`;
export const BTN_SKY = `${B} border border-brand-light/40 bg-brand-light/10 text-ink`;
export const BTN_DANGER = `${B} border border-red-200/80 bg-red-50 text-danger`;
export const INPUT = 'h-11 w-full min-w-0 rounded-full border border-border-base/80 bg-surface-muted/50 px-4 font-body text-[13px] font-medium text-ink placeholder:text-muted/70 focus:bg-white';
export const MICRO = 'font-body text-[10.5px] font-extrabold uppercase tracking-wide text-muted';

export const taka = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? `৳${n.toLocaleString('en-US')}` : '—');

const PATHS = {
  search: <><circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" /></>,
  trash: <><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="m19 6-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /></>,
  refresh: <><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></>,
  sliders: <><path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h7M15 18h5" /><circle cx="16" cy="6" r="2" /><circle cx="8" cy="12" r="2" /><circle cx="13" cy="18" r="2" /></>,
  image: <><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="9" cy="9" r="1.5" /><path d="m21 15-5-5L5 21" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  external: <><path d="M14 4h6v6" /><path d="M20 4 10 14" /><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></>,
};

export function Icon({ name, className = 'h-4 w-4' }: { name: keyof typeof PATHS; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`} aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

export function Thumb({ src }: { src: string | null }) {
  const box = 'h-[52px] w-[52px] shrink-0 rounded-2xl border border-border-base/70';
  if (!src) return <span className={`${box} flex items-center justify-center bg-brand-light/10 text-brand-light`}><Icon name="image" className="h-5 w-5" /></span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" loading="lazy" className={`${box} bg-white object-contain`} />;
}

export function Chips<T extends string>({ items, value, onChange }: { items: { id: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="no-scrollbar flex gap-2 overflow-x-auto pb-0.5">
      {items.map((c) => {
        const on = c.id === value;
        return (
          <button key={c.id} type="button" onClick={() => onChange(c.id)} aria-pressed={on}
            className={`flex h-11 lg:h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 font-body text-[12px] font-extrabold transition-all duration-brand active:scale-95 ${on ? 'border-brand-light bg-brand-light text-white' : 'border-border-base/80 bg-white text-ink'}`}>
            {c.label}
            {typeof c.count === 'number' && <span className={`min-w-[22px] rounded-full px-1.5 text-center text-[10.5px] font-black leading-[18px] ${on ? 'bg-white/25' : 'bg-surface-muted text-muted'}`}>{c.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative min-w-0 flex-1">
      <Icon name="search" className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-brand-light" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={`${INPUT} pl-11`} />
    </div>
  );
}

export function Toggle({ on, onClick, label, sub }: { on: boolean; onClick: () => void; label: string; sub?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={onClick} className="flex w-full items-center justify-between gap-3 py-2.5 text-left">
      <span className="min-w-0">
        <span className="block font-body text-[13.5px] font-extrabold text-ink">{label}</span>
        {sub && <span className="block font-body text-[11.5px] font-semibold text-muted">{sub}</span>}
      </span>
      <span className={`relative h-7 w-12 shrink-0 rounded-full transition-all duration-brand ${on ? 'bg-brand-light' : 'bg-border-base'}`}>
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow-sh1 transition-all duration-brand ${on ? 'left-6' : 'left-1'}`} />
      </span>
    </button>
  );
}

export function Pill({ tone = 'gray', children }: { tone?: 'gray' | 'sky' | 'green' | 'amber' | 'red'; children: ReactNode }) {
  const t = { gray: 'bg-surface-muted text-muted', sky: 'bg-brand-light/10 text-ink', green: 'bg-success/10 text-ink', amber: 'bg-amber-50 text-[#92400E]', red: 'bg-red-50 text-danger' }[tone];
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-body text-[11px] font-extrabold ${t}`}>{children}</span>;
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5 rounded-[24px] border border-white/90 bg-white px-6 py-12 text-center shadow-sh1">
      <span className="font-body text-[14px] font-extrabold text-ink">{title}</span>
      {hint && <span className="font-body text-[12px] font-medium text-muted">{hint}</span>}
    </div>
  );
}

export const Loading = () => <div className={`${CARD} h-24 animate-pulse`} aria-label="লোড হচ্ছে" />;
export const ErrorNote = ({ children }: { children: ReactNode }) => <p className="rounded-2xl border border-red-200/80 bg-red-50 p-3 font-body text-[12.5px] font-semibold text-danger">{children}</p>;
