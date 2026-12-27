// AI-এর লেখা কোড দিয়ে পরিষ্কার ও যাচাই। এখানে কোনো AI নেই, তাই ফল প্রতিবার একই।
import { lookupSwatch, normalizeHex } from '@/lib/colorSwatches';
import type { Note, ProductContent } from './types';

const BN = '০১২৩৪৫৬৭৮৯';
const enDigits = (s: string) => s.replace(/[০-৯]/g, (d) => String(BN.indexOf(d)));
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const WARRANTY = /ওয়ারেন্টি|warranty|গ্যারান্টি/i;

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', Uuml: 'Ü', uuml: 'ü', Prime: '"', prime: "'", Oslash: 'Ø', oslash: 'ø' };

function clean(v: unknown, prose = true): string {
  let s = String(v ?? '')
    .replace(/&(nbsp|amp|lt|gt|quot|Uuml|uuml|Prime|prime|Oslash|oslash);/g, (_, e: string) => ENTITIES[e])
    .replace(/&Acirc;/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/Ⅱ/g, 'II')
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
  return clean(v, false)
    .replace(/\s*[–—]\s*/g, ' - ')
    .replace(/([^\s-])-\s+|\s+-([^\s-])/g, (_, a: string, b: string) => (a ? `${a} - ` : ` - ${b}`))
    .replace(/\s+,/g, ',')
    .replace(/^Original\s+/i, '')
    .replace(/\s+Colou?r$/i, '')
    .replace(/^([^(]*)\)+/, '$1')
    .slice(0, 140)
    .trim();
}

export const normBrand = (b: string) => (/^hoco$/i.test(b) ? 'HOCO' : /^v380\s*pro$/i.test(b) ? 'V380' : b);
const fixBrandText = (s: string) => s.replace(/\bHoco\b/g, 'HOCO');

const WARRANTY_BN = '৭ দিনের রিপ্লেসমেন্ট ওয়ারেন্টি';
export const warrantyBn = (w: string) => (/7\s*days?\s*replacement/i.test(w) ? WARRANTY_BN : w.trim());

/** ওয়ারেন্টি-ওয়ালা বাক্য ফেলে দেয় (ওয়ারেন্টি শুধু স্পেক টেবিলে) */
const noWarranty = (s: string) =>
  s.split('\n').map((line) => (line.match(/[^।?!]+[।?!]*/g) || []).filter((x) => !WARRANTY.test(x)).join('').trim()).join('\n').trim();

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split('\n') : []);

function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  const part = s.slice(0, max);
  const end = Math.max(part.lastIndexOf('।'), part.lastIndexOf('?'));
  const sp = part.lastIndexOf(' ');
  return (end > 60 ? part.slice(0, end + 1) : sp > 0 ? part.slice(0, sp) : part).trim();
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
      if (typeof f === 'string') return f.includes(' — ') ? noWarranty(f.trim()) : '';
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
    if (key.startsWith('_')) continue;
    const val = shortValue(key, clean(v, false));
    if (key && val && !WARRANTY.test(key + val)) specs[key.slice(0, 40)] = val.slice(0, 160);
  }
  const w = warranty.trim();
  if (w) specs.Warranty = warrantyBn(w);

  const cats = Array.from(
    new Set(
      list(raw.cats)
        .map((c) => clean(c, false).toLowerCase())
        .filter((c) => c && c !== 'all' && (!validCategoryIds || validCategoryIds.includes(c)))
    )
  ).slice(0, 3);
  if (cats[0] === 'tools' && (!validCategoryIds || validCategoryIds.includes('accessories'))) {
    cats.splice(0, cats.length, ...['accessories', ...cats.filter((c) => c !== 'accessories')].slice(0, 3));
  }
  const colorName = cleanName(raw.colorName).slice(0, 40);
  const colorSwatch = normalizeHex(String(raw.colorSwatch || '')) || lookupSwatch(colorName);
  const name = fixBrandText(cleanName(raw.name));
  const imgAlts = list(raw.imgAlts).map((x) => fixBrandText(clean(x, false)).replace(/(\d),(?=\d{3}\s*mAh)/gi, '$1')).filter(Boolean);
  const title = clean(raw.metaTitle).replace(/\s*\|\s*Vangcur\s*$/i, '');
  return {
    ...(name ? { name } : {}),
    ...(cats.length ? { cats } : {}),
    ...(colorName ? { color_name: colorName } : {}),
    ...(colorSwatch ? { color_swatch: colorSwatch } : {}),
    ...(imgAlts.length ? { img_alts: imgAlts } : {}),
    name_bn: clean(raw.nameBn),
    desc_text: noWarranty(clean(raw.hero)),
    features,
    specs,
    quick_specs_text: list(raw.quickSpecs).map((x) => clean(x, false).replace(/\s*\n\s*/g, ' ').replace(/\b(Battery Capacity|Rechargeable Battery|Colou?r)\b:?/gi, '').trim()).filter((x) => x && !WARRANTY.test(x)).slice(0, 5).join(' • '),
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
    meta_title: title ? fixBrandText(cutWords(title, 60)) : '',
    meta_description: cut(clean(raw.metaDescription), 155),
    og_description: cut(clean(raw.ogDescription), 200),
    brand: normBrand(clean(raw.brand).slice(0, 40)),
    badge: BADGES.includes(String(raw.badge || '').trim().toUpperCase()) ? String(raw.badge).trim().toUpperCase() : 'NEW',
    old: 0,
  };
}

/** AI-এর কাঁচা কী → DB কী। রিভিশনে AI দুই ধরনের নামই ফেরত দিতে পারে। */
const RAW_TO_DB: Record<string, keyof ProductContent> = {
  name: 'name', cats: 'cats', colorName: 'color_name', colorSwatch: 'color_swatch', imgAlts: 'img_alts', nameBn: 'name_bn', hero: 'desc_text',
  features: 'features', specs: 'specs', quickSpecs: 'quick_specs_text', packaging: 'packaging_content', powerInfo: 'power_info',
  infoBoxes: 'info_boxes', faqs: 'faqs', metaTitle: 'meta_title', metaDescription: 'meta_description', ogDescription: 'og_description', brand: 'brand', badge: 'badge',
};

/** নোট বা নির্দেশনার [field] / [specs.Brightness] / [info_boxes[0].body] থেকে মূল DB কী */
export function flaggedKeys(feedback: string): Set<string> {
  const found = Array.from(feedback.matchAll(/^\[([A-Za-z_]+)[^\n]*?\]/gm), (m) => RAW_TO_DB[m[1]] || m[1]);
  return new Set(found);
}

/** রিভিশন: শুধু AI যে অংশ দিয়েছে সেটাই বদলায়, বাকি সব (পুরনো দাম সহ) আগের খসড়া থেকে থাকে */
export function mergeRevisedDraft(prev: ProductContent, raw: Record<string, unknown>, warranty: string, validCategoryIds?: string[], only?: Set<string>): ProductContent {
  const input: Record<string, unknown> = {};
  const changed: (keyof ProductContent)[] = [];
  for (const [rawKey, key] of Object.entries(RAW_TO_DB)) {
    const v = rawKey in raw ? raw[rawKey] : raw[key];
    if (v === undefined || v === null || (only?.size && !only.has(key))) continue;
    input[rawKey] = v;
    changed.push(key);
  }
  const next = normalizeDraft(input, warranty, validCategoryIds);
  const out: Record<string, unknown> = { ...prev };
  for (const key of changed) {
    const v = next[key];
    // ব্যাজ অচেনা হলে আগেরটা থাকে; পড়া যায়নি এমন খালি ফল দিয়ে আগের লেখা মোছা হয় না
    if (key === 'badge' && !BADGES.includes(String(input.badge).trim().toUpperCase())) continue;
    const empty = v === undefined || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length);
    if (empty && key !== 'power_info') continue;
    out[key] = v;
  }
  return out as unknown as ProductContent;
}

const numbersIn = (s: string) => (enDigits(s).replace(/(\d),(?=\d)/g, '$1').match(/\d+(\.\d+)?/g) || []).map(Number);

/** সোর্সের সংখ্যা ও তার সমান একক (0.38kg = 380g, 1.5m = 150cm, dual = 2) */
function knownNumbers(source: string): Set<number> {
  const known = new Set(numbersIn(source));
  const text = enDigits(source).replace(/(\d),(?=\d)/g, '$1');
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*(kg|kW|cm|ml|mm|g|m|L|W)\b/g)) {
    const n = Number(m[1]);
    const out: Record<string, number[]> = { kg: [n * 1000], g: [n / 1000], m: [n * 100], cm: [n / 100, n * 10], mm: [n / 10], L: [n * 1000], ml: [n / 1000], kW: [n * 1000], W: [n / 1000] };
    out[m[2]].forEach((x) => known.add(Math.round(x * 1000) / 1000));
  }
  if (/\b(dual|double)\b/i.test(text)) known.add(2);
  if (/\btriple\b/i.test(text)) known.add(3);
  if (/\bquad\b/i.test(text)) known.add(4);
  return known;
}

export interface CheckContext { price?: number; imgCount?: number }

/** ফরম্যাট, দৈর্ঘ্য ও "সোর্সে নেই এমন সংখ্যা" পরীক্ষা। প্রতিটা নোটে আসল ঘরের নাম থাকে, যাতে অটো সংশোধন ঠিক ঘরটা বদলায় */
export function checkDraft(d: ProductContent, sourceText: string, ctx: CheckContext = {}): Note[] {
  const notes: Note[] = [];
  const red = (field: string, text: string) => notes.push({ level: 'red', text: `[${field}] ${text}` });
  const yellow = (field: string, text: string, fix = false) => notes.push({ level: 'yellow', text: `[${field}] ${text}`, ...(fix ? { fix } : {}) });
  const known = knownNumbers(sourceText);
  const fields: [string, string, number][] = [
    ['name', d.name || '', 4], ['name_bn', d.name_bn, 4], ['desc_text', d.desc_text, 4], ['features', d.features.join('\n'), 4],
    ['specs', Object.entries(d.specs).filter(([k]) => k !== 'Warranty').map(([k, v]) => `${k}: ${v}`).join('\n'), 1],
    ['quick_specs_text', d.quick_specs_text, 1], ['packaging_content', d.packaging_content, 1], ['power_info', d.power_info, 4],
    ['info_boxes', d.info_boxes.map((b) => `${b.title} ${b.body}`).join('\n'), Infinity],
    ['faqs', d.faqs.map((f) => `${f.q} ${f.a}`).join('\n'), 4], ['meta_title', d.meta_title, 4],
    ['meta_description', d.meta_description, 4], ['og_description', d.og_description, 4],
  ];
  const junk = /Walmart\.com|homducts\.pk|Alibaba|Amazon\.com|SHOPNOBUY|Select Brand|near me|Benefits & Usability|Pros and Cons|How It Works|Speciation|Answer:\s*There are|Packing list/i;
  const banned = /প্রস্তুতকারকের দাবি|অরিজিনাল|Need Confirmation|এক কথায়|শুধু তাই নয়|আধুনিক যুগে|সেরা মানের|দারুণ|অসাধারণ/i;
  for (const [field, text, min] of fields) {
    const invented = Array.from(new Set(numbersIn(text).filter((n) => n > min && !known.has(n))));
    if (invented.length) red(field, `সোর্সে নেই এমন সংখ্যা: ${invented.slice(0, 8).join(', ')}`);
    if (junk.test(text)) red(field, 'অন্য সাইটের নাম বা স্ক্র্যাপ করা আবর্জনা আছে');
    if (banned.test(text)) red(field, 'নিষিদ্ধ শব্দ আছে');
    if (/&(Uuml|Acirc|Prime|Oslash|nbsp);/i.test(text)) red(field, 'HTML কোড রয়ে গেছে');
    if (/\bHoco\b|V380 Pro/.test(field === 'name' ? text.replace(/V380 Pro/g, '') : text)) yellow(field, 'ব্র্যান্ড বানান ঠিক নয় (HOCO / V380)', true);
  }
  for (const [field, text] of [['desc_text', d.desc_text], ['meta_description', d.meta_description], ['og_description', d.og_description], ['faqs', d.faqs.map((f) => f.a).join(' ')], ['features', d.features.join(' ')]]) {
    if (/(Black|White|Blue|Pink|Purple|Gray|Green|Brown)\s*\([\u0980-\u09FF ]+\)/.test(text)) yellow(field, 'রং স্বাভাবিক বাংলায় লিখুন, "Black (কালো)" নয়', true);
  }

  const headings = [...Object.keys(d.specs), d.quick_specs_text, ...d.features.map((f) => f.split(' — ')[0])].join(' ').replace(/\([^)]*\)/g, '');
  if (/[\u0980-\u09FF]/.test(headings)) {
    for (const field of ['specs', 'quick_specs_text', 'features']) red(field, 'স্পেকের বাম পাশ, এক নজরে ও ফিচারের হেডিং ইংরেজিতে হতে হবে');
  }

  const hero = words(d.desc_text);
  if (hero < 80 || hero > 130) yellow('desc_text', `হিরো ${hero} শব্দ (চাই ৯০ থেকে ১১৮)`, true);
  const off = d.features.filter((f) => {
    const n = words(f.split(' — ').slice(1).join(' '));
    return n < 11 || n > 18;
  }).length;
  if (off) yellow('features', `${off}টা ফিচার বেশি ছোট বা বড়`, true);
  if (!d.features.length || d.features.some((f) => !f.trim())) red('features', 'ফিচার খালি');
  else if (d.features.length < 3) yellow('features', 'ফিচার ৩টার কম');
  if (!d.name_bn.trim()) red('name_bn', 'বাংলা নাম খালি');
  if (/\|\s*Vangcur/i.test(d.meta_title)) yellow('meta_title', '"| Vangcur" থাকবে না', true);
  if (d.meta_title.length < 40 || d.meta_title.length > 62) yellow('meta_title', `Meta title ${d.meta_title.length} অক্ষর (চাই ৫০ থেকে ৬০)`, true);
  if (d.meta_description.length < 120 || d.meta_description.length > 158) yellow('meta_description', `Meta description ${d.meta_description.length} অক্ষর (চাই ১২০ থেকে ১৫৫)`, true);
  if (!d.faqs.length) yellow('faqs', 'FAQ ফাঁকা');
  if (!d.info_boxes.length) yellow('info_boxes', 'অতিরিক্ত তথ্য ফাঁকা');
  const alts = d.img_alts || [];
  if (ctx.imgCount && (alts.length !== ctx.imgCount || new Set(alts).size !== alts.length)) yellow('img_alts', 'ছবির alt সংখ্যায় মেলেনি বা একই alt দুবার আছে', true);
  const prices = Array.from(enDigits(d.desc_text).replace(/(\d),(?=\d)/g, '$1').matchAll(/৳\s*(\d+)|(\d+)\s*টাকা/g), (m) => Number(m[1] || m[2]));
  if (ctx.price && prices.some((p) => p !== ctx.price)) red('desc_text', 'বিবরণে ভুল দাম লেখা');
  if (d.cats?.[0] === 'tools') red('cats', '"tools" প্রাইমারি ক্যাটাগরি হবে না');
  if (Object.keys(d.specs).filter((k) => k !== 'Warranty').length === 0) yellow('specs', 'স্পেসিফিকেশন পাওয়া যায়নি');
  if (!d.packaging_content) notes.push({ level: 'yellow', text: 'বক্সের তথ্য পাওয়া যায়নি' });
  return notes;
}
