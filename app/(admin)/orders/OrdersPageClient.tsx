'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import type { OrderStatus } from '@/types';
import { updateOrderStatus, bulkUpdateOrderStatus, type OrdersPageResult } from '@/app/actions/orders';
import { API, adminFetch, adminPost } from '@/lib/adminApi';
import {
  ordersUrl,
  preloadStatusTabs,
  refreshPendingCount,
  revalidateOrders,
  type StatusFilter,
} from '@/lib/ordersSwr';
import { playChaChing } from '@/lib/sound';
import { useToast } from '@/components/admin/Toast';
import { OrdersSkeleton } from '@/components/admin/skeletons';
import PageErrorBox from '@/components/common/PageErrorBox';
import OrdersToolbar from '@/components/orders/OrdersToolbar';
import OrdersTable from '@/components/orders/OrdersTable';
import OrderDetailModal from '@/components/orders/OrderDetailModal';
import Pagination, { PAGE_SIZE } from '@/components/common/Pagination';
import type { DateRange } from '@/components/common/DateRangePicker';

// স্থানীয় সময়ের দিনের শুরু/শেষ → ISO (ডাটাবেজে created_at তুলনার জন্য)
function rangeToIso(range: DateRange): { from: string; to: string } {
  const start = new Date(range.start);
  start.setHours(0, 0, 0, 0);
  const end = new Date(range.end);
  end.setHours(23, 59, 59, 999);
  return { from: start.toISOString(), to: end.toISOString() };
}

const EMPTY: OrdersPageResult = {
  rows: [],
  total: 0,
  grandTotal: 0,
  statusCounts: { pending: 0, confirmed: 0, shipped: 0, delivered: 0, cancelled: 0, rejected: 0 },
};

// 🚀 পেজের শেল সাথে সাথে খোলে (সার্ভারে ডাটার জন্য আটকায় না); তালিকা আসে /api/admin/orders থেকে SWR দিয়ে:
//  - একবার দেখা ফিল্টার/পেজে ফিরলে আগের তালিকা সাথে সাথে দেখায় আর পেছনে নতুনটা এনে বদলে দেয়
//  - ফিল্টার বদলালে নতুন ডাটা না আসা পর্যন্ত পুরনো তালিকা (ঝাপসা) থাকে — স্কেলেটন নয়
//  - সব স্ট্যাটাস-ট্যাব আগেভাগে টানা থাকে, তাই "Pending" ক্লিক প্রায় তাৎক্ষণিক
//  - নতুন অর্ডার রিয়েলটাইম থেকে সরাসরি ক্যাশে বসে (OrdersRealtimeProvider → lib/ordersSwr.ts)
export default function OrdersPageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<StatusFilter>('all');
  const [dateRange, setDateRange] = useState<DateRange | null>(null);
  const [page, setPage] = useState(1);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkPendingStatus, setBulkPendingStatus] = useState<OrderStatus | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [viewingId, setViewingId] = useState<string | null>(null);
  // কীবোর্ড (J/K) দিয়ে বেছে নেওয়া সারি
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const { showToast } = useToast();
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const iso = dateRange ? rangeToIso(dateRange) : null;
  const key = ordersUrl({
    page,
    status: filterStatus,
    search: debouncedSearch,
    from: iso?.from ?? null,
    to: iso?.to ?? null,
  });

  const { data, error, isLoading, mutate } = useSWR<OrdersPageResult>(key, adminFetch);

  const { rows, total, grandTotal, statusCounts } = data ?? EMPTY;
  // নতুন ফিল্টারের ডাটা আসার অপেক্ষায় থাকলে পুরনো তালিকা ঝাপসা দেখানো (keepPreviousData)
  const loading = isLoading && !!data;

  // পেজ শেষ হয়ে গেলে (যেমন অর্ডার মুছে/বদলে) সর্বশেষ বৈধ পেজে নামানো
  useEffect(() => {
    if (!data) return;
    const maxPage = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
    if (page > maxPage) setPage(maxPage);
  }, [data, page]);

  // প্রথম তালিকা আসার পর অন্য সব স্ট্যাটাস-ট্যাব নীরবে আগেভাগে টেনে রাখি
  const preloadedRef = useRef(false);
  useEffect(() => {
    if (!data || preloadedRef.current) return;
    preloadedRef.current = true;
    const t = setTimeout(preloadStatusTabs, 300);
    return () => clearTimeout(t);
  }, [data]);

  // এরর শুধু একবার টোস্ট (প্রথম ডাটা থাকলে তালিকা যেমন আছে তেমনই থাকে)
  useEffect(() => {
    if (error && data) showToastRef.current('❌ অর্ডার লোড ব্যর্থ হয়েছে');
  }, [error, data]);

  // Dashboard-এর "পেন্ডিং অর্ডার" quick-action শর্টকাট থেকে আসলে (?status=pending)
  // সেই স্ট্যাটাস ফিল্টার প্রি-সিলেক্ট করে দাও, তারপর URL পরিষ্কার করো
  useEffect(() => {
    const status = searchParams.get('status');
    if (status) {
      setFilterStatus(status as OrderStatus);
      router.replace('/orders');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // সার্চ টাইপ করার সময় প্রতি অক্ষরে সার্ভার কল না করে ৩০০ms পরে
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const viewingOrder = viewingId ? rows.find((o) => o.id === viewingId) || null : null;

  // ── কীবোর্ড শর্টকাট ──
  // /  → সার্চে ফোকাস | J / K → পরের / আগের অর্ডার (মডাল খোলা থাকলে মডালই পাল্টে যায়)
  // Enter → বাছাই করা অর্ডার খোলা | Esc ও Shift+C/X মডালের ভেতরে হ্যান্ডেল হয়
  // টাইপ করার সময় (input/textarea/select) কিছুই চলে না; Ctrl/Cmd/Alt চাপা থাকলেও না।
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const viewingIdRef = useRef(viewingId);
  viewingIdRef.current = viewingId;
  const focusedIdRef = useRef(focusedId);
  focusedIdRef.current = focusedId;

  useEffect(() => {
    function scrollRowIntoView(id: string) {
      requestAnimationFrame(() => {
        // মোবাইল কার্ড ও ডেস্কটপ টেবিল দুটোই DOM-এ থাকে (একটা CSS-এ লুকানো) — দৃশ্যমানটা বেছে নিই
        const els = document.querySelectorAll<HTMLElement>(`[data-order-id="${id}"]`);
        for (const el of Array.from(els)) {
          if (el.offsetParent !== null) {
            el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            break;
          }
        }
      });
    }

    function onKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;

      const list = rowsRef.current;
      const modalOpen = !!viewingIdRef.current;

      if (e.code === 'Slash' && !e.shiftKey && !modalOpen) {
        e.preventDefault();
        document.getElementById('orders-search')?.focus();
        return;
      }

      if ((e.code === 'KeyJ' || e.code === 'KeyK') && !e.shiftKey) {
        if (!list.length) return;
        e.preventDefault();
        const dir = e.code === 'KeyJ' ? 1 : -1;
        const cur = viewingIdRef.current ?? focusedIdRef.current;
        const idx = cur ? list.findIndex((o) => o.id === cur) : -1;
        const nextIdx = idx === -1 ? (dir === 1 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, idx + dir));
        const id = list[nextIdx].id;
        setFocusedId(id);
        if (modalOpen) setViewingId(id);
        else scrollRowIntoView(id);
        return;
      }

      // Enter: শুধু যখন কোনো বোতাম/লিংকে ফোকাস নেই (নইলে সেই বোতামের নিজের Enter-এ হস্তক্ষেপ হতো)
      if (e.key === 'Enter' && !modalOpen && focusedIdRef.current && (e.target === document.body || el === null)) {
        if (list.some((o) => o.id === focusedIdRef.current)) {
          e.preventDefault();
          setViewingId(focusedIdRef.current);
        }
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // ফিল্টার বদলালে সবসময় ১ পেজে
  const selectFilter = useCallback((s: StatusFilter) => {
    setFilterStatus(s);
    setPage(1);
  }, []);

  const applyDate = useCallback((r: DateRange | null) => {
    setDateRange(r);
    setPage(1);
  }, []);

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      if (next.size === 0) setBulkPendingStatus(null);
      return next;
    });
  }

  function toggleSelectAll(checked: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      rows.forEach((o) => (checked ? next.add(o.id) : next.delete(o.id)));
      if (next.size === 0) setBulkPendingStatus(null);
      return next;
    });
  }

  async function handleStatusChange(id: string, status: OrderStatus) {
    const res = await updateOrderStatus(id, status);
    if (res.status === 'ok') {
      // ⚡ সাথে সাথে সারির স্ট্যাটাস বদলে দেখাই, তারপর পেছনে কাউন্ট/ফিল্টারের সাথে মিলিয়ে নিই
      void mutate((cur) => cur && { ...cur, rows: cur.rows.map((o) => (o.id === id ? { ...o, status } : o)) }, { revalidate: false });
      if (status === 'confirmed') playChaChing();
      showToastRef.current('✅ স্ট্যাটাস আপডেট হয়েছে');
      revalidateOrders();
      refreshPendingCount();
    } else {
      showToastRef.current('❌ ' + (res.message || 'স্ট্যাটাস আপডেট ব্যর্থ হয়েছে'));
    }
  }

  async function confirmBulk() {
    if (!bulkPendingStatus) return;
    setBulkBusy(true);
    const ids = Array.from(selectedIds);
    const res = await bulkUpdateOrderStatus(ids, bulkPendingStatus);
    setBulkBusy(false);
    if (res.status === 'ok') {
      showToastRef.current(`✅ ${res.changed}টি অর্ডার আপডেট হয়েছে`);
      setSelectedIds(new Set());
      setBulkPendingStatus(null);
      revalidateOrders();
      refreshPendingCount();
    } else {
      showToastRef.current('❌ ' + (res.message || 'বাল্ক আপডেট ব্যর্থ হয়েছে'));
    }
  }

  function cancelBulk() {
    setBulkPendingStatus(null);
    setSelectedIds(new Set());
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      // রিফ্রেশ বোতাম মানেই সত্যিকারের নতুন ডাটা — সার্ভারের ট্যাগ-ক্যাশ (ড্যাশবোর্ড ইত্যাদি) মুছে তালিকা আনি
      await Promise.all([adminPost(API.revalidate, { scope: 'orders' }).catch(() => {}), mutate()]);
      refreshPendingCount();
      showToastRef.current('🔄 রিফ্রেশ হয়েছে');
    } finally {
      setRefreshing(false);
    }
  }

  // 🚀 স্কেল ফিক্স: আগে listOrders() (server action) দিয়ে সব অর্ডার একসাথে
  // মেমোরিতে এনে, ক্লায়েন্টে CSV বানিয়ে data: URI হিসেবে ডাউনলোড হতো —
  // অর্ডার ৫,০০০-৫০,০০০ ছাড়ালে Server Action payload সীমা বা ব্রাউজারের
  // data: URI দৈর্ঘ্য সীমায় আটকে যেতে পারত। এখন সরাসরি /api/export-orders
  // Route Handler-এ নেভিগেট করি — ওটা Supabase থেকে ব্যাচে ব্যাচে পড়ে CSV
  // স্ট্রিম করে ব্রাউজারে ফাইল ডাউনলোড করায়, পুরো ডাটা কখনো একসাথে
  // মেমোরিতে থাকে না।
  function exportAll() {
    window.location.href = '/api/export-orders?status=all';
    showToastRef.current('⬇️ CSV ডাউনলোড শুরু হয়েছে');
  }

  function exportRange(range: DateRange) {
    const iso = rangeToIso(range);
    const params = new URLSearchParams({ status: 'all', from: iso.from, to: iso.to });
    window.location.href = `/api/export-orders?${params.toString()}`;
    showToastRef.current('⬇️ CSV ডাউনলোড শুরু হয়েছে');
  }

  function clearFilters() {
    setSearch('');
    setDebouncedSearch('');
    setFilterStatus('all');
    setDateRange(null);
    setPage(1);
  }

  if (!data && error) {
    return (
      <PageErrorBox
        title="অর্ডার লোড করতে সমস্যা হয়েছে"
        message={error instanceof Error ? error.message : String(error)}
        hint="সাধারণত এর কারণ: Vercel-এ SUPABASE_SERVICE_ROLE_KEY / NEXT_PUBLIC_SUPABASE_URL ভুল বা missing, অথবা ইন্টারনেট সংযোগ নেই। পেজ রিফ্রেশ করে দেখুন।"
      />
    );
  }
  // শুধু একদম প্রথমবার (কোনো ক্যাশ নেই) — loading.tsx-এর একই স্কেলেটন, তাই চোখে লাফ লাগে না
  if (!data) return <OrdersSkeleton />;

  return (
    <div>
      <OrdersToolbar
        search={search}
        onSearchChange={setSearch}
        filterStatus={filterStatus}
        onSelectFilter={selectFilter}
        statusCounts={statusCounts}
        totalCount={grandTotal}
        selectedCount={selectedIds.size}
        bulkPendingStatus={bulkPendingStatus}
        onSelectBulk={setBulkPendingStatus}
        onConfirmBulk={confirmBulk}
        onCancelBulk={cancelBulk}
        bulkBusy={bulkBusy}
        dateActive={!!dateRange}
        dateRange={dateRange}
        onDateApply={applyDate}
        onExportAll={exportAll}
        onExportRange={exportRange}
        onRefresh={handleRefresh}
        refreshing={refreshing || isLoading}
        onClearFilters={clearFilters}
      />

      {/* মোবাইলে: কার্ডগুলো সরাসরি নীল ক্যানভাসের উপর (কার্ডের ভেতরে কার্ড নেই);
          ডেস্কটপে (≥1024px): একটাই সাদা কার্ডে টেবিল + পেজিনেশন */}
      <div className="lg:overflow-hidden lg:rounded-[24px] lg:border lg:border-white/90 lg:bg-white lg:shadow-sh1">
        <div className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
          <OrdersTable
            orders={rows}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelect}
            onToggleSelectAll={toggleSelectAll}
            onView={(id) => {
              setViewingId(id);
              setFocusedId(id);
            }}
            focusedId={focusedId}
          />
        </div>
        {total > 0 && (
          <div className="mt-3 rounded-[20px] border border-white/90 bg-white p-3.5 shadow-sh1 lg:mt-0 lg:rounded-none lg:border-0 lg:border-t lg:border-border-base/60 lg:px-5 lg:shadow-none">
            <Pagination page={page} total={total} onPageChange={setPage} bare />
          </div>
        )}
      </div>

      {/* সিলেকশন বার ভাসমান থাকলে শেষ কার্ড যেন ঢাকা না পড়ে */}
      {selectedIds.size > 0 && <div className="h-28 lg:hidden" />}

      {viewingOrder && (
        <OrderDetailModal key={viewingOrder.id} order={viewingOrder} onClose={() => setViewingId(null)} onStatusChange={handleStatusChange} />
      )}
    </div>
  );
}
