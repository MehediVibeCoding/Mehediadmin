// Uddoog পেজের চারটা অংশের একই ডিজাইন (অর্ডার ও ড্যাশবোর্ড পেজের ধাঁচে)
export const CARD = 'rounded-[24px] border border-white/90 bg-white shadow-sh1';
export const PAD = `${CARD} p-4 sm:p-5`;
const B = 'rounded-full px-4 py-2.5 font-body text-[12.5px] font-extrabold transition-all duration-brand active:scale-95 disabled:opacity-50';
export const BTN = `${B} bg-brand-grad text-white shadow-sh2`;
export const BTN_LIGHT = `${B} border border-border-base/80 bg-white text-ink hover:border-brand-light hover:text-brand-light`;
export const SEG = 'flex gap-1 rounded-full border border-white/90 bg-white p-1 shadow-sh1';
export const segItem = (on: boolean) => `flex-1 rounded-full px-1 py-2.5 font-body text-[12px] font-extrabold transition ${on ? 'bg-brand-light text-white' : 'text-muted'}`;
