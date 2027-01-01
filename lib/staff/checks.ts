// পোস্টের কোড-দিয়ে-যাচাই: AI-র লেখায় ভুল দাম, ব্যক্তিগত তথ্য বা বানানো দাবি আছে কিনা।
import type { Captions, PostNote } from './types';

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
export const toAscii = (s: string) => s.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));

/** টাকার অঙ্ক মনে হয় এমন সংখ্যা: ৳/টাকা/Tk/BDT-এর পাশে, বা /- দিয়ে শেষ */
export function priceNumbers(text: string): number[] {
  const t = toAscii(text);
  const out: number[] = [];
  const re = /(?:৳|tk\.?|bdt)\s*([\d][\d,]*)|([\d][\d,]*)\s*(?:৳|টাকা|tk\b|bdt|\/-)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const n = Number((m[1] || m[2]).replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0) out.push(n);
  }
  return out;
}

const PHONE_RE = /(?:\+?88)?01[3-9][\d\s-]{8,10}/;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const FAKE_TEST = /(আমরা|আমি)\s*(নিজে|নিজেরা)?\s*(টেস্ট|পরীক্ষা)\s*করে(ছি|ছেন)|আমাদের টেস্টে|হাতে-কলমে পরীক্ষা/;
const MEDICAL = /(ক্যান্সার|ডায়াবেটিস|রোগ)\s*(সারায়|ভালো করে|নিরাময়)|১০০%\s*নিরাপদ|চিরজীবন\s*ওয়ারেন্টি/;

export function checkCaptions(
  caps: Captions,
  ctx: { allowedPrices: number[]; hasWarranty: boolean; kind: string; ownsProduct: boolean },
): PostNote[] {
  const notes: PostNote[] = [];
  const all = Object.entries(caps).filter(([, v]) => typeof v === 'string' && v) as [string, string][];
  if (!all.length) return [{ level: 'red', text: 'কোনো ক্যাপশন তৈরি হয়নি' }];

  for (const [name, text] of all) {
    if (PHONE_RE.test(toAscii(text))) notes.push({ level: 'red', text: `${name}: ফোন নম্বর আছে, বাদ দিন` });
    if (EMAIL_RE.test(text)) notes.push({ level: 'red', text: `${name}: ইমেইল আছে, বাদ দিন` });
    if (FAKE_TEST.test(text)) notes.push({ level: 'red', text: `${name}: "আমরা টেস্ট করেছি" ধরনের দাবি আছে, যা সত্য নয়` });
    if (MEDICAL.test(text)) notes.push({ level: 'red', text: `${name}: অতিরঞ্জিত বা ঝুঁকিপূর্ণ দাবি আছে` });
    if (ctx.ownsProduct) {
      const bad = priceNumbers(text).filter((n) => !ctx.allowedPrices.includes(n));
      if (bad.length) notes.push({ level: 'red', text: `${name}: দাম মিলছে না (${bad.join(', ')} টাকা)` });
      if (!ctx.hasWarranty && /ওয়ারেন্টি|গ্যারান্টি/.test(text)) notes.push({ level: 'yellow', text: `${name}: ওয়ারেন্টির তথ্য ডাটাবেজে নেই, তবু উল্লেখ আছে` });
    }
  }
  if (caps.threads && caps.threads.length > 480) notes.push({ level: 'yellow', text: 'Threads-এর লেখা ৫০০ অক্ষরের বেশি, ছেঁটে যাবে' });
  if (caps.instagram && caps.instagram.length > 2100) notes.push({ level: 'yellow', text: 'Instagram-এর লেখা অনেক বড়' });
  return notes;
}

export const flagOf = (notes: PostNote[]): 'red' | 'yellow' | 'green' =>
  notes.some((n) => n.level === 'red') ? 'red' : notes.some((n) => n.level === 'yellow') ? 'yellow' : 'green';
