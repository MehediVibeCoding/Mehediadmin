// বাংলাদেশি স্থায়ী ইভেন্ট, শুক্রবার, ঋতু ও চান্দ্র উৎসব হেল্পার (০% AI, পিউর কোড)।
// চান্দ্র উৎসবের (রমজান, ঈদ) তারিখ বছরে বদলায় — তাই needsWebDateCheck=true দিয়ে ওয়েব যাচাই করতে বলা হয়।

export interface BdEvent {
  id: string;
  name: string;
  kind: 'fixed' | 'weekly' | 'lunar';
  month?: number; // 1-12
  day?: number; // 1-31
  leadDays: number;
  suggestedCategories: string[];
  promptHint: string;
  needsWebDateCheck?: boolean;
}

export const FIXED_BD_EVENTS: BdEvent[] = [
  { id: 'new_year', name: 'হ্যাপি নিউ ইয়ার', kind: 'fixed', month: 1, day: 1, leadDays: 6, suggestedCategories: ['rgb', 'lamp', 'unique'], promptHint: 'রুম মেকওভার ও নতুন বছরের গিফট' },
  { id: 'falgun_valentine', name: 'পহেলা ফাল্গুন ও ভ্যালেন্টাইন', kind: 'fixed', month: 2, day: 14, leadDays: 7, suggestedCategories: ['crystalball', 'acrylic', 'lamp'], promptHint: 'প্রিয়জনের জন্য গিফট আইডিয়া' },
  { id: 'ekushey', name: '২১ ফেব্রুয়ারি (ভাষা দিবস)', kind: 'fixed', month: 2, day: 21, leadDays: 3, suggestedCategories: [], promptHint: 'শ্রদ্ধাঞ্জলি — কোনো বিক্রির চাপ নয়' },
  { id: 'independence', name: '২৬ মার্চ (স্বাধীনতা দিবস)', kind: 'fixed', month: 3, day: 26, leadDays: 3, suggestedCategories: [], promptHint: 'শুভেচ্ছা ও হালকা ডেকর পোস্ট' },
  { id: 'boishakh', name: 'পহেলা বৈশাখ', kind: 'fixed', month: 4, day: 14, leadDays: 7, suggestedCategories: ['unique', 'lamp', 'waterbottle'], promptHint: 'নববর্ষের উপহার ও ঘর সাজানো' },
  { id: 'eleven_eleven', name: '১১.১১ সেল', kind: 'fixed', month: 11, day: 11, leadDays: 7, suggestedCategories: ['tws', 'powerbank', 'rgb'], promptHint: 'বড় ছাড়ের ক্যাম্পেইন ও হট প্রোডাক্ট' },
  { id: 'twelve_twelve', name: '১২.১২ সেল', kind: 'fixed', month: 12, day: 12, leadDays: 7, suggestedCategories: ['tws', 'powerbank', 'smartwatch'], promptHint: 'বছর-শেষের ফ্ল্যাশ অফার' },
  { id: 'victory', name: '১৬ ডিসেম্বর (বিজয় দিবস)', kind: 'fixed', month: 12, day: 16, leadDays: 3, suggestedCategories: [], promptHint: 'শ্রদ্ধা ও শুভেচ্ছা — অতিরঞ্জিত বিক্রি নয়' },
];

export const LUNAR_BD_EVENTS: BdEvent[] = [
  { id: 'ramadan', name: 'পবিত্র রমজান', kind: 'lunar', leadDays: 10, suggestedCategories: ['lamp', 'kitchenaccessories', 'waterbottle'], promptHint: 'ইফতার-সেহরি ও ঘরোয়া ব্যবহারের গ্যাজেট', needsWebDateCheck: true },
  { id: 'eid_fitr', name: 'ঈদুল ফিতর', kind: 'lunar', leadDays: 12, suggestedCategories: ['tws', 'smartwatch', 'rgb', 'crystalball'], promptHint: 'ঈদ গিফট ও উৎসবের সাজ', needsWebDateCheck: true },
  { id: 'eid_adha', name: 'ঈদুল আজহা', kind: 'lunar', leadDays: 10, suggestedCategories: ['kitchenaccessories', 'fan', 'powerbank'], promptHint: 'পরিবার ও ঘরের দরকারি গ্যাজেট', needsWebDateCheck: true },
];

const DHAKA_MS = 6 * 3600_000;
const DAY_MS = 86_400_000;

export function dhakaParts(nowMs = Date.now()): { year: number; month: number; day: number; weekday: number } {
  const d = new Date(nowMs + DHAKA_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay() };
}

export interface UpcomingEvent {
  event: BdEvent;
  date: string;
  daysAway: number;
}

/** আগামী `windowDays` দিনের ভেতরে থাকা স্থায়ী ইভেন্ট ও শুক্রবার */
export function getUpcomingBdEvents(nowMs = Date.now(), windowDays = 7): UpcomingEvent[] {
  const out: UpcomingEvent[] = [];
  const today = dhakaParts(nowMs);
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  for (const ev of FIXED_BD_EVENTS) {
    if (!ev.month || !ev.day) continue;
    let target = Date.UTC(today.year, ev.month - 1, ev.day);
    if (target < todayUtc) target = Date.UTC(today.year + 1, ev.month - 1, ev.day);
    const daysAway = Math.round((target - todayUtc) / DAY_MS);
    if (daysAway <= Math.max(windowDays, ev.leadDays)) {
      const dt = new Date(target);
      out.push({ event: ev, date: dt.toISOString().slice(0, 10), daysAway });
    }
  }
  const daysToFri = (5 - today.weekday + 7) % 7;
  if (daysToFri <= 2) {
    const fri = new Date(todayUtc + daysToFri * DAY_MS).toISOString().slice(0, 10);
    out.push({
      event: { id: 'friday', name: 'শুক্রবার (জুমার দিন)', kind: 'weekly', leadDays: 1, suggestedCategories: ['lamp', 'humidifier'], promptHint: 'সংক্ষিপ্ত ও শালীন জুমার শুভেচ্ছা' },
      date: fri,
      daysAway: daysToFri,
    });
  }
  return out.sort((a, b) => a.daysAway - b.daysAway);
}

/** বর্তমান মাস দেখে বাংলাদেশের মৌসুমি ফোকাস */
export function getCurrentSeasonFocus(nowMs = Date.now()): { season: string; categories: string[] } {
  const m = dhakaParts(nowMs).month;
  if (m >= 3 && m <= 6) return { season: 'গ্রীষ্মকাল', categories: ['fan', 'waterbottle', 'powerbank'] };
  if (m >= 7 && m <= 9) return { season: 'বর্ষাকাল', categories: ['humidifier', 'wifiups', 'powerbank', 'light'] };
  if (m >= 11 || m <= 2) return { season: 'শীতকাল', categories: ['rgb', 'lamp', 'acrylic', 'crystalball'] };
  return { season: 'শরৎ-হেমন্ত', categories: ['tws', 'smartwatch', 'unique'] };
}

/** উৎসব বা শুক্রবার-ধাঁচের পোস্ট দিন পার হয়ে গেলে আর কখনো ছাড়া যাবে না */
export function isTimeSensitiveEventPost(kind: string, topic: string | null | undefined): boolean {
  if (kind === 'festival') return true;
  const t = topic || '';
  return /জুমা|শুক্রবার|ঈদ|রমজান|বৈশাখ|বিজয়|স্বাধীনতা|ভাষা দিবস|নিউ ইয়ার|১১\.১১|১২\.১২|ভ্যালেন্টাইন/.test(t);
}
