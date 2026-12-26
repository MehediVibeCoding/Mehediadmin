export interface DateRangeInput {
  start: Date;
  end: Date;
}
interface DayAgg {
  revenue: number;
  profit: number;
  orders: number;
}
export interface ProfitSummary {
  totalProfit: number;
  totalRevenue: number;
  totalOrders: number;
  avgProfit: number;
}
export interface ProfitDayRow {
  key: string; // YYYY-MM-DD
  label: string; // বাংলা ফরম্যাট
  orders: number;
  revenue: number;
  profit: number;
}

// টেবিল: দিন অনুযায়ী সাজানো, সাম্প্রতিক আগে (legacy renderProfitPage tbl.innerHTML অংশ)
export function buildProfitDayTable(dayMap: Map<string, DayAgg>): ProfitDayRow[] {
  const dayKeys = [...dayMap.keys()].sort((a, b) => b.localeCompare(a));
  return dayKeys.map((k) => {
    const d = new Date(k + 'T00:00:00');
    const label = d.toLocaleDateString('bn-BD', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    const row = dayMap.get(k)!;
    return { key: k, label, orders: row.orders, revenue: row.revenue, profit: row.profit };
  });
}

export interface ProfitChartSeries {
  labels: string[];
  values: number[]; // প্রতিদিনের নিট প্রফিট
  subtitle: string; // 'dd MMM – dd MMM yyyy' রেঞ্জ লেবেল (legacy prfTrendSub)
}

// চার্টের জন্য start→end প্রতিটা দিনের লেবেল/ভ্যালু (legacy renderProfitChart data-prep,
// ৯০ দিনের বেশি হলে ক্যাপ করা হয় — চার্ট খুব ঘন হয়ে যাওয়া ঠেকাতে)
const CHART_MAX_DAYS = 90;

export function buildProfitChartSeries(dayMap: Map<string, DayAgg>, range: DateRangeInput): ProfitChartSeries {
  const start = new Date(range.start);
  start.setHours(0, 0, 0, 0);
  const end = new Date(range.end);
  end.setHours(0, 0, 0, 0);

  const dayCount = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
  const capped = Math.min(dayCount, CHART_MAX_DAYS);

  const labels: string[] = [];
  const values: number[] = [];
  for (let i = 0; i < capped; i++) {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    const key = d.toLocaleDateString('en-CA');
    labels.push(d.toLocaleDateString('bn-BD', { month: 'short', day: 'numeric' }));
    values.push(dayMap.get(key)?.profit || 0);
  }

  const subtitle =
    start.toLocaleDateString('bn-BD', { day: 'numeric', month: 'short' }) +
    ' – ' +
    end.toLocaleDateString('bn-BD', { day: 'numeric', month: 'short', year: 'numeric' });

  return { labels, values, subtitle };
}

// ══════════════════════════════════════════════════════════════
//  দিনভিত্তিক সারাংশ (ডাটাবেজের admin_profit_days() থেকে) — প্রফিট পেজ এখন
//  সব অর্ডার না এনে শুধু এই ছোট দিন-তালিকা নেয়। প্রফিটের নিয়ম একই:
//  অর্ডারের স্ন্যাপশট → না থাকলে নাম মিলিয়ে → না পেলে ২০০ (হিসাব ডাটাবেজে হয়)।
// ══════════════════════════════════════════════════════════════
export interface ProfitDay {
  day: string; // YYYY-MM-DD (UTC, আগের created_at.slice(0,10)-এর মতোই)
  orders: number;
  revenue: number;
  profit: number;
}

// রেঞ্জের মধ্যের দিনগুলো (filterProfitOrders-এর সাথে হুবহু একই তারিখ-তুলনা)
export function filterProfitDays(days: ProfitDay[], range: DateRangeInput): ProfitDay[] {
  const start = new Date(range.start);
  start.setHours(0, 0, 0, 0);
  const endExclusive = new Date(range.end);
  endExclusive.setHours(0, 0, 0, 0);
  endExclusive.setDate(endExclusive.getDate() + 1);
  return days.filter((r) => {
    if (!r.day) return false;
    const d = new Date(r.day + 'T00:00:00');
    return d >= start && d < endExclusive;
  });
}

export function profitDaysToMap(days: ProfitDay[]): Map<string, DayAgg> {
  const dayMap = new Map<string, DayAgg>();
  days.forEach((r) => {
    dayMap.set(r.day, {
      revenue: Number(r.revenue) || 0,
      profit: Number(r.profit) || 0,
      orders: Number(r.orders) || 0,
    });
  });
  return dayMap;
}

export function computeProfitSummaryFromDays(days: ProfitDay[]): ProfitSummary {
  const totalProfit = days.reduce((s, r) => s + (Number(r.profit) || 0), 0);
  const totalRevenue = days.reduce((s, r) => s + (Number(r.revenue) || 0), 0);
  const totalOrders = days.reduce((s, r) => s + (Number(r.orders) || 0), 0);
  const avgProfit = totalOrders ? totalProfit / totalOrders : 0;
  return { totalProfit, totalRevenue, totalOrders, avgProfit };
}
