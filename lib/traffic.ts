export interface TrafficSummary {
  uniqueVisitors: number;
  totalViews: number;
  avgViews: string; // .toFixed(1)
}

export interface TrafficDayRow {
  key: string; // YYYY-MM-DD
  label: string; // বাংলা ফরম্যাট
  uniqueVisitors: number;
  totalViews: number;
  avgViews: string;
}

export interface TrendSeries {
  subtitle: string; // 'ঘণ্টাভিত্তিক ইউনিক ভিজিটর' | 'দৈনিক ইউনিক ভিজিটর'
  labels: string[];
  values: number[];
  total: number;
}

export interface TopViewedEntry {
  key: string;
  name: string;
  thumb: string | null; // image URL, null হলে fallback আইকন দেখাতে হবে
  count: number;
  pct: number;
}

// সবচেয়ে ব্যস্ত ৩-ঘণ্টার উইন্ডো (legacy renderTrafficPage bestWinStart/bestWinSum)
export function findPeakWindow(hourCounts: number[]): { start: number; sum: number } {
  let bestWinStart = 0;
  let bestWinSum = -1;
  for (let h = 0; h < 24; h++) {
    let sum = 0;
    for (let k = 0; k < 3; k++) sum += hourCounts[(h + k) % 24];
    if (sum > bestWinSum) {
      bestWinSum = sum;
      bestWinStart = h;
    }
  }
  return { start: bestWinStart, sum: bestWinSum };
}

// পূর্ণাঙ্গ বাংলা সময়-লেবেল (legacy bnHourLabel)
export function bnHourLabel(h: number): string {
  let period: string;
  if (h >= 5 && h < 12) period = 'সকাল';
  else if (h >= 12 && h < 16) period = 'দুপুর';
  else if (h >= 16 && h < 18) period = 'বিকাল';
  else if (h >= 18 && h < 21) period = 'সন্ধ্যা';
  else period = 'রাত';
  let hr12 = h % 12;
  if (hr12 === 0) hr12 = 12;
  return `${period} ${hr12}টা`;
}

// কম্প্যাক্ট AM/PM লেবেল (legacy shortHourLabel)
export function shortHourLabel(h: number): string {
  const suffix = h < 12 ? 'AM' : 'PM';
  let hr12 = h % 12;
  if (hr12 === 0) hr12 = 12;
  return `${hr12}${suffix}`;
}

export interface PeakHourLabels {
  short: string;
  full: string;
  note: string;
}

// stat card + peak-hour note টেক্সট (legacy renderTrafficPage peakLabelShort/Full/note)
export function peakHourLabels(peak: { start: number; sum: number }): PeakHourLabels {
  if (peak.sum <= 0) {
    return { short: '—', full: '—', note: 'এই সময়সীমায় পর্যাপ্ত ডাটা পাওয়া যায়নি' };
  }
  const endHour = (peak.start + 2) % 24;
  const short = `${shortHourLabel(peak.start)}-${shortHourLabel(endHour)}`;
  const full = `${bnHourLabel(peak.start)} - ${bnHourLabel(endHour)}`;
  return {
    short,
    full,
    note: `সবচেয়ে বেশি ভিজিটর আসে ${full} — এই সময়ে Facebook/TikTok অ্যাড চালালে সবচেয়ে বেশি রেজাল্ট পাবেন!`,
  };
}
