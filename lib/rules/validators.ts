// স্তর ২: হার্ড কোড গেট (০% AI, ১০০% নির্ভুল পরীক্ষা)।
// রাইটার ও অডিটর — কারো ওপরেই অন্ধ বিশ্বাস না করে সংখ্যা, দাম, গোপনীয়তা, প্ল্যাটফর্ম লিমিট,
// ছবির নিরাপত্তা, প্রফিট-ফ্লোর ও SSRF নিরাপত্তা এখানে যাচাই করা হয়।
import type { Captions } from '@/lib/staff/types';

export interface RuleNote {
  level: 'red' | 'yellow' | 'info' | 'reject';
  text: string;
  platform?: 'facebook' | 'instagram' | 'threads' | 'scene' | 'system';
}

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
export const toAscii = (s: string): string => s.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));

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

/** হুবহু টোকেন-ভিত্তিক সংখ্যা বের করে (সাবস্ট্রিং নয়) */
export function extractNumbers(s: string): number[] {
  const cleaned = toAscii(s).replace(/(\d),(?=\d)/g, '$1');
  const matches = cleaned.match(/\d+(?:\.\d+)?/g) || [];
  return matches.map(Number).filter((n) => Number.isFinite(n));
}

/** সোর্সের সংখ্যা ও তার সমান একক (0.38kg ↔ 380g, 1.5m ↔ 150cm, dual ↔ 2) */
export function knownNumberSet(source: string): Set<number> {
  const known = new Set<number>(extractNumbers(source));
  const text = toAscii(source).replace(/(\d),(?=\d)/g, '$1');
  const re = /(\d+(?:\.\d+)?)\s*(kg|kW|cm|ml|mm|g|m|L|W)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const n = Number(m[1]);
    if (!Number.isFinite(n)) continue;
    const map: Record<string, number[]> = {
      kg: [n * 1000],
      g: [n / 1000],
      m: [n * 100],
      cm: [n / 100, n * 10],
      mm: [n / 10],
      L: [n * 1000],
      ml: [n / 1000],
      kW: [n * 1000],
      W: [n / 1000],
    };
    (map[m[2]] || []).forEach((x) => known.add(Math.round(x * 1000) / 1000));
  }
  if (/\b(dual|double)\b/i.test(text)) known.add(2);
  if (/\btriple\b/i.test(text)) known.add(3);
  if (/\bquad\b/i.test(text)) known.add(4);
  return known;
}

/** সোর্সে নেই এমন সংখ্যা-টোকেন ধরে (1500 থেকে 15 বা 50 পাস হবে না) */
export function findUnverifiedNumbers(proposed: string, sourceWithoutId: string, minValue = 0): number[] {
  const known = knownNumberSet(sourceWithoutId);
  const bad = extractNumbers(proposed).filter((n) => n > minValue && !known.has(n));
  return Array.from(new Set(bad));
}

/** শব্দের মাঝখানে না কেটে নিরাপদ সীমায় ছোট করা */
export function cutAtWordBoundary(s: string, max: number): string {
  const clean = s.trim();
  if (clean.length <= max) return clean;
  const part = clean.slice(0, max + 1);
  const cut = Math.max(part.lastIndexOf(' '), part.lastIndexOf('।'));
  return (cut > Math.floor(max * 0.45) ? part.slice(0, cut) : clean.slice(0, max)).replace(/[\s,|:—–-]+$/, '').trim();
}

export function openingWords(s: string, count = 4): string {
  return s.replace(/\s+/g, ' ').trim().split(' ').slice(0, count).join(' ').toLowerCase();
}

const PHONE_RE = /(?:\+?88)?01[3-9][\d\s-]{8,10}/;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const URL_RE = /https?:\/\/\S+|www\.\S+/i;
const FAKE_TEST_RE = /(আমরা|আমি)\s*(নিজে|নিজেরা)?\s*(টেস্ট|পরীক্ষা)\s*করে(ছি|ছেন)|আমাদের টেস্টে|হাতে-কলমে পরীক্ষা/;
const MEDICAL_OR_OVERCLAIM_RE = /(ক্যান্সার|ডায়াবেটিস|রোগ)\s*(সারায়|ভালো করে|নিরাময়)|১০০%\s*(নিরাপদ|অরিজিনাল|গ্যারান্টি)|চিরজীবন\s*ওয়ারেন্টি|নিশ্চিত\s*লাভ/;
const AI_CLICHE_RE = /আধুনিক যুগে|এক কথায়|শুধু তাই নয়|মিস করবেন না|অসাধারণ মান|সেরা মানের/;
const WATER_SCENE_RE = /\b(rain|underwater|submerged|splash|pouring water|in the pool|bathtub|shower|wet surface)\b/i;
const WATERPROOF_FACT_RE = /water\s*-?\s*proof|water\s*-?\s*resistant|ipx[4-9]|ip6[5-9]|ওয়াটারপ্রুফ|পানি\s*নিরোধক/i;
const JUNK_RE = /Walmart\.com|homducts\.pk|Alibaba|Amazon\.com|SHOPNOBUY|Select Brand|near me|Packing list|&(nbsp|amp|lt|gt|quot);/i;
const PROMISE_OR_LEAK_RE = /কুপন\s*কোড|ফ্রি\s*ডেলিভারি\s*দিচ্ছি|১০০%\s*রিফান্ড|কালকেই\s*পৌঁছে\s*যাবে|VC-[A-Z0-9-]+|ডিসকাউন্ট\s*কোড/i;

export interface CaptionCheckContext {
  allowedPrices: number[];
  hasWarranty: boolean;
  kind: string;
  ownsProduct: boolean;
  productText?: string;
  imagePrompt?: string | null;
  recentOpenings?: string[];
}

/** সব ৩ প্ল্যাটফর্ম (FB, IG, Threads) ও image_scene একসাথে যাচাই */
export function checkSocialCaptionsHard(caps: Captions, ctx: CaptionCheckContext): RuleNote[] {
  const notes: RuleNote[] = [];
  const entries: { name: 'facebook' | 'instagram' | 'threads'; text: string }[] = [
    { name: 'facebook', text: caps.facebook || '' },
    { name: 'instagram', text: caps.instagram || '' },
    { name: 'threads', text: caps.threads || '' },
  ];
  const nonEmpty = entries.filter((e) => e.text.trim().length > 0);
  if (!nonEmpty.length) {
    return [{ level: 'red', platform: 'system', text: 'কোনো ক্যাপশন তৈরি হয়নি' }];
  }
  for (const { name, text } of nonEmpty) {
    const ascii = toAscii(text);
    if (PHONE_RE.test(ascii)) notes.push({ level: 'red', platform: name, text: `${name}: ফোন নম্বর পাওয়া গেছে — বাদ দিন` });
    if (EMAIL_RE.test(text)) notes.push({ level: 'red', platform: name, text: `${name}: ইমেইল পাওয়া গেছে — বাদ দিন` });
    if (FAKE_TEST_RE.test(text)) notes.push({ level: 'red', platform: name, text: `${name}: "আমরা টেস্ট করেছি" ধরনের অসত্য দাবি আছে` });
    if (MEDICAL_OR_OVERCLAIM_RE.test(text)) notes.push({ level: 'red', platform: name, text: `${name}: অতিরঞ্জিত বা ঝুঁকিপূর্ণ দাবি আছে` });
    if (JUNK_RE.test(text)) notes.push({ level: 'red', platform: name, text: `${name}: বাইরের সাইটের নাম বা HTML আবর্জনা আছে` });
    if (AI_CLICHE_RE.test(text)) notes.push({ level: 'yellow', platform: name, text: `${name}: AI-ধাঁচের ক্লিশে শব্দ আছে — স্বাভাবিক করুন` });
    if (ctx.ownsProduct) {
      const badPrices = priceNumbers(text).filter((n) => !ctx.allowedPrices.includes(n));
      if (badPrices.length) {
        notes.push({ level: 'red', platform: name, text: `${name}: ভুল দাম (${Array.from(new Set(badPrices)).join(', ')} টাকা)` });
      }
      if (!ctx.hasWarranty && /ওয়ারেন্টি|গ্যারান্টি|warranty/i.test(text)) {
        notes.push({ level: 'red', platform: name, text: `${name}: ডাটাবেজে ওয়ারেন্টি নেই, তবু ওয়ারেন্টির উল্লেখ আছে` });
      }
    }
    if (name === 'instagram') {
      if (URL_RE.test(text)) {
        notes.push({ level: 'red', platform: 'instagram', text: 'instagram: ক্যাপশনে ক্লিকেবল লিংক (URL) রাখা যাবে না — শুধু vangcur.com লিখুন' });
      }
      const tags = (text.match(/#[^\s#.,!?()[\]{}:;"']+/g) || []).length;
      if (tags > 8) notes.push({ level: 'yellow', platform: 'instagram', text: `instagram: হ্যাশট্যাগ বেশি (${tags}টি, ৫–৭টি ভালো)` });
    }
    if (name === 'threads' && text.length > 480) {
      notes.push({ level: 'red', platform: 'threads', text: `threads: লেখা ${text.length} অক্ষর — ৫০০ সীমা ছাড়াবে` });
    } else if (name === 'threads' && text.length > 440) {
      notes.push({ level: 'yellow', platform: 'threads', text: `threads: লেখা ${text.length} অক্ষর — আরেকটু ছোট করুন` });
    }
    if (name === 'facebook') {
      const firstLine = openingWords(text, 4);
      if (firstLine && ctx.recentOpenings?.some((o) => openingWords(o, 4) === firstLine)) {
        notes.push({ level: 'yellow', platform: 'facebook', text: 'facebook: শুরুর লাইনটি সাম্প্রতিক আরেকটি পোস্টের সাথে মিলে যাচ্ছে' });
      }
    }
  }
  if (ctx.imagePrompt && WATER_SCENE_RE.test(ctx.imagePrompt) && !WATERPROOF_FACT_RE.test(ctx.productText || '')) {
    notes.push({ level: 'red', platform: 'scene', text: 'ছবির প্রম্পট: ওয়াটারপ্রুফ প্রমাণ নেই, অথচ পানি/বৃষ্টির দৃশ্য লেখা হয়েছে' });
  }
  return notes;
}

/** কাস্টমার প্রশ্নোত্তর ও রিভিউ রিপ্লাই হার্ড চেক (প্রম্পট-ইনজেকশন ও ভুয়া অফার ব্লক) */
export function checkCustomerReplyHard(reply: string, allowedPrices: number[], hasWarranty: boolean): RuleNote[] {
  const notes: RuleNote[] = [];
  const t = reply.trim();
  if (!t) return [{ level: 'red', platform: 'system', text: 'উত্তর ফাঁকা' }];
  const ascii = toAscii(t);
  if (PHONE_RE.test(ascii)) notes.push({ level: 'red', text: 'উত্তরে ফোন নম্বর আছে — বাদ দিন' });
  if (EMAIL_RE.test(t)) notes.push({ level: 'red', text: 'উত্তরে ইমেইল আছে — বাদ দিন' });
  if (PROMISE_OR_LEAK_RE.test(t)) notes.push({ level: 'red', text: 'অননুমোদিত অফার/কুপন/ডেলিভারি প্রতিশ্রুতি আছে' });
  if (allowedPrices.length > 0) {
    const bad = priceNumbers(t).filter((n) => !allowedPrices.includes(n));
    if (bad.length) notes.push({ level: 'red', text: `ভুল দাম উল্লেখ: ${Array.from(new Set(bad)).join(', ')} টাকা` });
  }
  if (!hasWarranty && /ওয়ারেন্টি|গ্যারান্টি|warranty/i.test(t)) {
    notes.push({ level: 'red', text: 'ডাটাবেজে ওয়ারেন্টি নেই, তবু উত্তরে ওয়ারেন্টি লেখা হয়েছে' });
  }
  return notes;
}

export const flagOfNotes = (notes: RuleNote[]): 'red' | 'yellow' | 'green' =>
  notes.some((n) => n.level === 'red') ? 'red' : notes.some((n) => n.level === 'yellow') ? 'yellow' : 'green';

/** প্রফিট ফ্লোর হার্ড গেট: খরচ + ন্যূনতম মার্জিনের নিচে কখনো দাম প্রস্তাব করা যাবে না */
export function checkPriceFloor(proposedPrice: number, costBase: number, minMarginTk: number, minMarginPct: number): { ok: boolean; floor: number; margin: number } {
  const floorByTk = costBase + Math.max(0, minMarginTk);
  const floorByPct = Math.ceil(costBase * (1 + Math.max(0, minMarginPct) / 100));
  const floor = Math.max(floorByTk, floorByPct);
  const rounded = Math.round(proposedPrice);
  return { ok: Number.isFinite(rounded) && costBase > 0 && rounded >= floor, floor: Math.ceil(floor), margin: Math.round(rounded - costBase) };
}

/** SSRF প্রতিরোধ: বাইরের URL শুধু পাবলিক HTTPS */
export function isSafeExternalUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || !host.includes('.')) return false;
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) return false;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224) return false;
  }
  if (host.includes(':') && (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80'))) return false;
  return true;
}
