'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import useSWR, { mutate } from 'swr';
import { createClient } from '@/lib/supabase/client';
import { API, adminFetch, adminPost } from '@/lib/adminApi';
import { applyOrderInsert, applyOrderUpdate, refreshPendingCount, revalidateOrders } from '@/lib/ordersSwr';
import { playChaChing } from '@/lib/sound';
import { sendBrowserNotification, requestNotifPermission } from '@/lib/browserNotification';
import { useToast } from '@/components/admin/Toast';

interface OrdersRealtimeContextValue {
  pendingCount: number;
  /** সার্ভার-ক্যাশ মোছার পর নতুন/আপডেট হওয়া অর্ডার ইভেন্টে +1 করে বদলায় — Customers পেজ এটার উপর নির্ভর করে নিজের লিস্ট রিফ্রেশ করে */
  ordersVersion: number;
}

const OrdersRealtimeContext = createContext<OrdersRealtimeContextValue>({
  pendingCount: 0,
  ordersVersion: 0,
});

// ট্যাব ১ মিনিটের বেশি পিছনে (ব্যাকগ্রাউন্ডে) থাকলে ফোনের ব্রাউজার ওয়েবসকেট বন্ধ করে দেয় এবং ইভেন্ট মিস হয়।
// তাই ফিরে এলে সব ডাটা নতুন করে আনা হয়।
const HIDDEN_RESET_MS = 60_000;

// যেসব পেজ নিজেই SWR দিয়ে ডাটা আনে (সার্ভার-রেন্ডার ডাটা নেই) — এগুলোতে router.refresh() অপ্রয়োজনীয়
// (বাড়তি একটা পুরো-পেজ সার্ভার রেন্ডার বাঁচে)। বাকি পেজে (প্রফিট, কাস্টমার…) আগের মতোই রিফ্রেশ হয়।
const SWR_DRIVEN_PATHS = new Set(['/', '/orders']);

const fetchPendingCount = (url: string) => adminFetch<{ count: number }>(url).then((r) => r.count);

// legacy alertNewOrder() + admin-orders-watch realtime channel + pendBadge —
// সব পেজেই সক্রিয় থাকা দরকার (শুধু Orders পেজ খোলা থাকলে না), তাই এখানে
// (admin) layout-এ একবারই mount হয়।
//
// 🚀 নতুন অর্ডার এখন তাৎক্ষণিক: ইভেন্টের payload.new-এ পুরো সারিটাই থাকে — সেটা সরাসরি অর্ডার-তালিকার
// ক্যাশে বসে যায় (+ পেন্ডিং ব্যাজ +১), তারপর পেছনে নীরবে সার্ভারের সাথে মিলিয়ে নেওয়া হয়।
// আগে: ৮০০ms অপেক্ষা → ক্যাশ-মোছার অ্যাকশন → কাউন্ট অ্যাকশন → তালিকার অ্যাকশন → router.refresh()
// (সবগুলো একটার পর একটা) — তাই রিফ্রেশ না দিলে অনেকক্ষণ দেখা যেত না।
export function OrdersRealtimeProvider({ children }: { children: React.ReactNode }) {
  const [ordersVersion, setOrdersVersion] = useState(0);
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const { showToast } = useToast();
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const { data: pendingCount = 0 } = useSWR<number>(API.pendingCount, fetchPendingCount);

  useEffect(() => {
    requestNotifPermission();

    // বাল্ক আপডেটে (যেমন ২০টি অর্ডার একসাথে) প্রতিটা ইভেন্টে সার্ভার ঘোরানো হয় না —
    // সব ইভেন্ট একটি ডিবাউন্সড মিলানোয় জমা হয় (শেষ ইভেন্টের ৪০০ms পরে একবার)। তাৎক্ষণিক দেখানো আলাদা, ওটা ডিবাউন্স হয় না।
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingScope: 'orders' | 'all' = 'orders';
    const scheduleRefresh = (scope: 'orders' | 'all' = 'orders') => {
      if (scope === 'all') pendingScope = 'all';
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(async () => {
        refreshTimer = null;
        const scope2 = pendingScope;
        pendingScope = 'orders';

        // অর্ডার-তালিকা ও ব্যাজ সার্ভারে ক্যাশ হয় না — সাথে সাথে মেলাও, কোনো অপেক্ষা ছাড়াই
        revalidateOrders();
        refreshPendingCount();

        // ড্যাশবোর্ড/প্রফিট/কাস্টমারের সার্ভার-ক্যাশ আগে মুছতে হবে, নইলে পুনরায় আনলে পুরনোটাই ফিরত
        try {
          await adminPost(API.revalidate, { scope: scope2 });
        } catch {
          // ব্যর্থ হলেও ২ মিনিট পরে ক্যাশ নিজে নতুন হবে
        }
        void mutate(API.dashboard);
        void mutate(API.bkashSummary);
        setOrdersVersion((v) => v + 1);
        if (!SWR_DRIVEN_PATHS.has(pathnameRef.current)) router.refresh();
      }, 400);
    };

    const supabase = createClient();
    const channel = supabase
      .channel('admin-orders-watch')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'orders' },
        (payload) => {
          const row = payload.new as { order_num?: string; status?: string } | null;
          // ⚡ তাৎক্ষণিক: তালিকার মাথায় বসাও + ব্যাজ +১ (পেছনে মিলানো আসছে)
          if (row) applyOrderInsert(row);
          if (!row?.status || row.status === 'pending') {
            void mutate<number>(API.pendingCount, (c = 0) => c + 1, { revalidate: false });
          }
          scheduleRefresh();
          const orderNum = row?.order_num || 'নতুন';
          playChaChing();
          sendBrowserNotification('🛒 নতুন অর্ডার!', `অর্ডার নং: ${orderNum} — এখনই দেখুন`, () =>
            router.push('/orders')
          );
          showToastRef.current(`🔔 নতুন অর্ডার এসেছে! ${orderNum}`);
        }
      )
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders' }, (payload) => {
        if (payload.new) applyOrderUpdate(payload.new);
        scheduleRefresh();
      })
      .subscribe();

    // ট্যাব ব্যাকগ্রাউন্ডে ১ মিনিটের বেশি থাকার পর সামনে এলে: সব ডাটা (প্রোডাক্টসহ) নতুন করে
    let hiddenAt: number | null = null;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      const was = hiddenAt;
      hiddenAt = null;
      if (was !== null && Date.now() - was > HIDDEN_RESET_MS) scheduleRefresh('all');
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <OrdersRealtimeContext.Provider value={{ pendingCount, ordersVersion }}>
      {children}
    </OrdersRealtimeContext.Provider>
  );
}

export function useOrdersRealtime(): OrdersRealtimeContextValue {
  return useContext(OrdersRealtimeContext);
}
