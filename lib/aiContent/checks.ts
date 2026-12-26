// AI-এর লেখা কোড দিয়ে পরিষ্কার ও যাচাই। এখানে কোনো AI নেই, তাই ফল প্রতিবার একই।
import { lookupSwatch, normalizeHex } from '@/lib/colorSwatches';
import type { Note, ProductContent } from './types';

const BN = '০১২৩৪৫৬৭৮৯';
const enDigits = (s: string) => s.replace(/[০-৯]/g, (d) => String(BN.indexOf(d)));
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const WARRANTY = /ওয়ারেন্টি|warranty|গ্যারান্টি/i;

function clean(v: unknown, prose = true): string {
  let s = String(v ?? '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/#{2,}|\*\*/g, '');
  if (prose) {
    s = s
      .replace(/([0-9০-৯])\s*[–—]\s*(?=[0-9০-৯])/g, '$1 থেকে ')
      .replace(/([০-৯])-(?=[০-৯])/g, '$1 থেকে ')
      .replace(/\s*[—–]\s*|[ \t]+-[ \t]+/g, ', ');
  }
  return s
    .replace(/<\/?[a-zA-Z!/?][^>]*>/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function cleanName(v: unknown): string {
  return clean(v, false).replace(/\s*[–—]\s*/g, ' - ').slice(0, 140);
}

/** ওয়ারেন্টি-ওয়ালা বাক্য ফেলে দেয় (ওয়ারেন্টি শুধু স্পেক টেবিলে) */
const noWarranty = (s: string) =>
  s.split('\n').map((line) => (line.match(/[^।?!]+[।?!]*/g) || []).filter((x) => !WARRANTY.test(x)).join('').trim()).join('\n').trim();

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split('\n') : []);

function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  const part = s.slice(0, max);
  const end = Math.max(part.lastIndexOf('।'), part.lastIndexOf('?'));
  return (end > 60 ? part.slice(0, end + 1) : part.slice(0, part.lastIndexOf(' '))).trim();
}

export const BADGES = ['HOT', 'NEW', 'SALE', 'OFFER'];

/** "Battery: 2200mAh battery" → "2200mAh" (Key-র শব্দ Value-র শেষে আবার এলে বাদ) */
function shortValue(key: string, val: string): string {
  const last = key.trim().split(/\s+/).pop() || '';
  if (last.length < 3) return val;
  const esc = last.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return val.replace(new RegExp(`([0-9][A-Za-z]*)\\s+${esc}$`, 'i'), '$1');
}

/**
 * পুরনো (কাটা) দাম: ওয়েবে একই মডেলের বাজারদর পাওয়া গেলে সেটা, নইলে বিক্রির দামের ২৫ থেকে ৪৫% বেশি।
 * একই প্রোডাক্টে প্রতিবার একই সংখ্যা আসে (id থেকে), অ্যাডমিন প্রকাশের আগে বদলাতে পারেন।
 */
export function oldPrice(price: number, market: number, seed: number): number {
  if (!(price > 0)) return 0;
  if (market >= price * 1.1 && market <= price * 2.5) return Math.round(market);
  const extra = Math.min(900, Math.max(100, price * (0.25 + (seed % 5) * 0.05)));
  return Math.ceil((price + extra) / 10) * 10;
}

/** মেটা টাইটেল শব্দের মাঝখানে না কেটে ছোট করা */
function cutWords(s: string, max: number): string {
  if (s.length <= max) return s;
  const part = s.slice(0, max + 1);
  return (part.lastIndexOf(' ') > 20 ? part.slice(0, part.lastIndexOf(' ')) : s.slice(0, max)).replace(/[\s,|:]+$/, '');
}

export function normalizeDraft(raw: Record<string, unknown>, warranty: string, validCategoryIds?: string[]): ProductContent {
  const features = list(raw.features)
    .map((f) => {
      const o = f as { icon?: string; title?: string; text?: string };
      const title = clean(o.title);
      const text = noWarranty(clean(o.text));
      return title && text ? `${clean(o.icon) || '✨'}**${title}** — ${text}` : '';
    })
    .filter(Boolean)
    .slice(0, 6);

  const specs: Record<string, string> = {};
  for (const [k, v] of Object.entries((raw.specs || {}) as Record<string, unknown>)) {
    const key = clean(k, false);
    const val = shortValue(key, clean(v, false));
    if (key && val && !WARRANTY.test(key + val)) specs[key.slice(0, 40)] = val.slice(0, 160);
  }
  const w = warranty.trim();
  if (w) specs.Warranty = w === '৭ দিনের রিপ্লেসমেন্ট ওয়ারেন্টি' ? '7 Days Replacement Warranty' : w;

  const cats = Array.from(
    new Set(
      list(raw.cats)
        .map((c) => clean(c, false).toLowerCase())
        .filter((c) => c && c !== 'all' && (!validCategoryIds || validCategoryIds.includes(c)))
    )
  ).slice(0, 3);
  const colorName = cleanName(raw.colorName).slice(0, 40);
  const colorSwatch = normalizeHex(String(raw.colorSwatch || '')) || lookupSwatch(colorName);
  const name = cleanName(raw.name);
  const title = clean(raw.metaTitle).replace(/\s*\|\s*Vangcur\s*$/i, '');
  return {
    ...(name ? { name } : {}),
    ...(cats.length ? { cats } : {}),
    ...(colorName ? { color_name: colorName } : {}),
    ...(colorSwatch ? { color_swatch: colorSwatch } : {}),
    name_bn: clean(raw.nameBn),
    desc_text: noWarranty(clean(raw.hero)),
    features,
    specs,
    quick_specs_text: list(raw.quickSpecs).map((x) => clean(x, false)).filter((x) => x && !WARRANTY.test(x)).slice(0, 5).join(' • '),
    packaging_content: list(raw.packaging).map((x) => clean(x, false)).filter((x) => x && !WARRANTY.test(x)).join('\n'),
    power_info: list(raw.powerInfo).map((x) => clean(x, false)).filter((x) => x && !WARRANTY.test(x)).join('\n'),
    info_boxes: list(raw.infoBoxes)
      .map((b) => ({ title: clean((b as { title?: string }).title), body: noWarranty(clean((b as { body?: string }).body)) }))
      .filter((b) => b.title && b.body)
      .slice(0, 4),
    faqs: list(raw.faqs)
      .map((f) => ({ q: clean((f as { q?: string }).q), a: noWarranty(clean((f as { a?: string }).a)) }))
      .filter((f) => f.q && f.a && !WARRANTY.test(f.q))
      .slice(0, 4),
    meta_title: title ? `${cutWords(title, 50)} | Vangcur` : '',
    meta_description: cut(clean(raw.metaDescription), 155),
    og_description: cut(clean(raw.ogDescription), 200),
    brand: clean(raw.brand).slice(0, 40),
    badge: BADGES.includes(String(raw.badge || '').trim().toUpperCase()) ? String(raw.badge).trim().toUpperCase() : 'NEW',
    old: 0,
  };
}

const numbersIn = (s: string) => (enDigits(s).replace(/(\d),(?=\d)/g, '$1').match(/\d+(\.\d+)?/g) || []).map(Number);

/** ফরম্যাট, দৈর্ঘ্য ও "সোর্সে নেই এমন সংখ্যা" পরীক্ষা */
export function checkDraft(d: ProductContent, sourceText: string): Note[] {
  const notes: Note[] = [];
  const known = new Set(numbersIn(sourceText));
  const facts = [
    d.desc_text,
    ...d.features,
    d.power_info,
    ...d.faqs.map((f) => `${f.q} ${f.a}`),
    d.meta_title,
    d.meta_description,
  ].join('\n');
  const specFacts = [
    ...Object.entries(d.specs).filter(([k]) => k !== 'Warranty').map(([, v]) => v),
    d.quick_specs_text,
    d.packaging_content,
  ].join('\n');
  const invented = Array.from(new Set([
    ...numbersIn(facts).filter((n) => n > 4 && !known.has(n)),
    ...numbersIn(specFacts).filter((n) => n > 1 && !known.has(n)),
  ]));
  if (invented.length) notes.push({ level: 'red', text: `[specs] সোর্সে নেই এমন সংখ্যা: ${invented.slice(0, 8).join(', ')}` });
  if (/প্রস্তুতকারকের দাবি|অরিজিনাল|Need Confirmation/i.test(facts + '\n' + specFacts)) notes.push({ level: 'red', text: '[desc_text] নিষিদ্ধ শব্দ আছে (প্রস্তুতকারকের দাবি / অরিজিনাল)' });

  // হেডিং ইংরেজিতে হওয়ার কথা; ব্র্যাকেটের ভেতরের বাংলা রঙের নাম ধরা হয় না
  const headings = [...Object.keys(d.specs), d.quick_specs_text, ...d.features.map((f) => f.split(' — ')[0])].join(' ').replace(/\([^)]*\)/g, '');
  if (/[\u0980-\u09FF]/.test(headings)) notes.push({ level: 'red', text: '[specs] স্পেকের বাম পাশ, এক নজরে ও ফিচারের হেডিং ইংরেজিতে হতে হবে' });

  const hero = words(d.desc_text);
  if (hero < 80 || hero > 130) notes.push({ level: 'yellow', text: `[desc_text] হিরো ${hero} শব্দ (চাই ৯০ থেকে ১১৮)` });
  const off = d.features.filter((f) => {
    const n = words(f.split(' — ').slice(1).join(' '));
    return n < 11 || n > 18;
  }).length;
  if (off) notes.push({ level: 'yellow', text: `[features] ${off}টা ফিচার বেশি ছোট বা বড়` });
  if (d.features.length < 3) notes.push({ level: 'yellow', text: 'ফিচার ৩টার কম' });
  if (Object.keys(d.specs).filter((k) => k !== 'Warranty').length === 0) notes.push({ level: 'yellow', text: 'স্পেসিফিকেশন পাওয়া যায়নি' });
  if (!d.packaging_content) notes.push({ level: 'yellow', text: 'বক্সের তথ্য পাওয়া যায়নি' });
  return notes;
}
