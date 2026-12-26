import { mutate, preload } from 'swr';
import type { Order, OrderStatus } from '@/types';
import type { OrdersPageResult } from '@/app/actions/orders';
import { API, adminFetch } from '@/lib/adminApi';
import { mapOrderRow, ORDER_STATUS_ORDER } from '@/lib/orders';
import { PAGE_SIZE } from '@/lib/constants/pagination';

// অর্ডার তালিকার SWR ক্যাশ ঘিরে সব হেল্পার একজায়গায়:
//  - ordersUrl(): ফিল্টার/পেজ → ক্যাশ-কী (URL)
//  - applyOrderInsert()/applyOrderUpdate(): রিয়েলটাইম ইভেন্ট আসামাত্র ক্যাশের সব তালিকায় সরাসরি বসানো —
//    সার্ভারে ঘোরার অপেক্ষা ছাড়াই নতুন অর্ডার "Pending"-এ দেখা যায়
//  - revalidateOrders(): পেছনে নীরবে সত্যিকারের ডাটার সাথে মিলিয়ে নেওয়া (ট্রাস্ট স্কোর, ডায়মন্ড ট্যাগ, সঠিক গণনা)

export type StatusFilter = 'all' | OrderStatus;

export interface OrdersQuery {
  page: number;
  status: StatusFilter;
  search: string;
  from: string | null;
  to: string | null;
}

// এই সেশনে যেসব কী ব্যবহার হয়েছে — গ্লোবাল mutate-এ সবগুলোতে নিজে ঘোরার জন্য
const knownKeys = new Map<string, OrdersQuery>();

export function ordersUrl(q: OrdersQuery): string {
  const sp = new URLSearchParams({ page: String(q.page), pageSize: String(PAGE_SIZE), status: q.status });
  if (q.search) sp.set('search', q.search);
  if (q.from) sp.set('from', q.from);
  if (q.to) sp.set('to', q.to);
  const url = `${API.orders}?${sp.toString()}`;
  if (knownKeys.has(url)) knownKeys.delete(url);
  knownKeys.set(url, q);
  if (knownKeys.size > 30) {
    const oldest = knownKeys.keys().next().value;
    if (oldest !== undefined) knownKeys.delete(oldest);
  }
  return url;
}

/** একটা ফিল্টার-কম্বো আগেভাগে টেনে রাখে — ট্যাব ক্লিক করলে সাথে সাথে দেখায় */
export function preloadOrders(q: OrdersQuery): void {
  void preload(ordersUrl(q), adminFetch);
}

/** সব স্ট্যাটাস-ট্যাবের প্রথম পেজ (সার্চ/তারিখ ছাড়া) আগেভাগে টেনে রাখে */
export function preloadStatusTabs(): void {
  for (const status of ['all', ...ORDER_STATUS_ORDER] as StatusFilter[]) {
    preloadOrders({ page: 1, status, search: '', from: null, to: null });
  }
}

function forEachKey(fn: (key: string, q: OrdersQuery) => void): void {
  knownKeys.forEach((q, key) => fn(key, q));
}

/** নতুন অর্ডার (Realtime INSERT-এর কাঁচা সারি) ক্যাশের সব তালিকায় সাথে সাথে বসায় */
export function applyOrderInsert(raw: unknown): void {
  if (!raw || typeof raw !== 'object') return;
  const order = mapOrderRow(raw);
  if (!order.id) return;
  forEachKey((key, q) => {
    void mutate<OrdersPageResult>(
      key,
      (cur) => {
        if (!cur) return cur;
        if (cur.rows.some((r) => r.id === order.id)) return cur; // একই ইভেন্ট দুবার এলে
        const st = order.status;
        const unfiltered = !q.search && !q.from && !q.to;
        const matches = q.status === 'all' || q.status === st;
        let rows = cur.rows;
        let total = cur.total;
        // সার্চ/তারিখ ফিল্টার থাকলে ঠিক কোন সারি মিলবে তা এখানে বলা যায় না — পরের রিভ্যালিডেশন ঠিক করবে
        if (unfiltered && matches) {
          total += 1;
          if (q.page === 1) rows = [order, ...rows].slice(0, PAGE_SIZE);
        }
        return {
          ...cur,
          rows,
          total,
          grandTotal: cur.grandTotal + 1,
          statusCounts: { ...cur.statusCounts, [st]: (cur.statusCounts[st] || 0) + 1 },
        };
      },
      { revalidate: false }
    );
  });
}

/** অর্ডার আপডেট (Realtime UPDATE) — যেসব তালিকায় সারিটা আছে সেখানে নতুন মান বসায় (কাউন্ট ঠিক করবে রিভ্যালিডেশন) */
export function applyOrderUpdate(raw: unknown): void {
  if (!raw || typeof raw !== 'object') return;
  const next = mapOrderRow(raw);
  if (!next.id) return;
  forEachKey((key) => {
    void mutate<OrdersPageResult>(
      key,
      (cur) => {
        if (!cur || !cur.rows.some((r) => r.id === next.id)) return cur;
        return {
          ...cur,
          rows: cur.rows.map((r): Order =>
            r.id === next.id
              ? { ...r, ...next, risk: r.risk, member_tier: r.member_tier, item_profit_snapshot: r.item_profit_snapshot }
              : r
          ),
        };
      },
      { revalidate: false }
    );
  });
}

/** সব অর্ডার-তালিকা (যেগুলো স্ক্রিনে খোলা আছে) নীরবে সার্ভারের সাথে মেলায় */
export function revalidateOrders(): void {
  forEachKey((key) => {
    void mutate(key);
  });
}

/** পেন্ডিং ব্যাজ সার্ভারের সাথে মেলায় */
export function refreshPendingCount(): void {
  void mutate(API.pendingCount);
}

/** লগআউটে ব্রাউজারে জমে থাকা সব অ্যাডমিন ডাটা মুছে ফেলে (শেয়ার্ড কম্পিউটারের জন্য) */
export function clearAdminCache(): void {
  knownKeys.clear();
  void mutate(
    (key) => typeof key === 'string' && key.startsWith('/api/admin/'),
    undefined,
    { revalidate: false }
  );
}
