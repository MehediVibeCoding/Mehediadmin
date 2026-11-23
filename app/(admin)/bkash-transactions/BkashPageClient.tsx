'use client';

import { useEffect, useRef, useState } from 'react';
import useSWR, { mutate } from 'swr';
import type { Order, OrderStatus } from '@/types';
import {
  getBkashLinkedOrder,
  type BkashFilter,
  type BkashPayment,
  type BkashPageResult,
} from '@/app/actions/bkash';
import { API } from '@/lib/adminApi';
import PageSkeleton from '@/components/admin/PageSkeleton';
import { updateOrderStatus } from '@/app/actions/orders';
import { playChaChing } from '@/lib/sound';
import { useToast } from '@/components/admin/Toast';
import BkashStatCards from '@/components/bkash/BkashStatCards';
import BkashToolbar from '@/components/bkash/BkashToolbar';
import BkashTable from '@/components/bkash/BkashTable';
import RawSmsModal from '@/components/bkash/RawSmsModal';
import OrderDetailModal from '@/components/orders/OrderDetailModal';
import Pagination, { PAGE_SIZE } from '@/components/common/Pagination';

// নতুন পেমেন্ট এসএমএস ধরার জন্য ট্যাব খোলা থাকলে এই বিরতিতে নীরবে রিফ্রেশ হয়
const AUTO_REFRESH_MS = 30_000;

export default function BkashPageClient() {
  const [refreshing, setRefreshing] = useState(false);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filter, setFilter] = useState<BkashFilter>('all');
  const [page, setPage] = useState(1);

  const [smsPayment, setSmsPayment] = useState<BkashPayment | null>(null);
  const [viewingOrder, setViewingOrder] = useState<Order | null>(null);
  const [openingOrderId, setOpeningOrderId] = useState<string | null>(null);

  const { showToast } = useToast();
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const sp = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), filter });
  if (debouncedSearch) sp.set('search', debouncedSearch);
  const key = `${API.bkash}?${sp.toString()}`;
  // নতুন পেমেন্ট এসএমএস ধরার জন্য ট্যাব খোলা থাকলে নিজে নিজে নীরবে রিফ্রেশ (SWR refreshInterval);
  // ট্যাবে ফিরে এলেও সাথে সাথে (revalidateOnFocus)
  const { data, error, isValidating } = useSWR<BkashPageResult>(key, {
    refreshInterval: AUTO_REFRESH_MS,
    refreshWhenHidden: false,
    revalidateOnFocus: true,
  });
  const loading = isValidating && !!data;

  // সার্চ টাইপ করার সময় প্রতি অক্ষরে কল না করে ৩০০ms পরে
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  // পেজ শেষ হয়ে গেলে সর্বশেষ বৈধ পেজে নামানো
  useEffect(() => {
    if (!data) return;
    const maxPage = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
    if (page > maxPage) setPage(maxPage);
  }, [data, page]);

  useEffect(() => {
    if (error && !data) showToastRef.current('❌ বিকাশ লেনদেন লোড ব্যর্থ হয়েছে');
  }, [error, data]);

  function selectFilter(f: BkashFilter) {
    setFilter(f);
    setPage(1);
  }

  function clearFilters() {
    setSearch('');
    setDebouncedSearch('');
    setFilter('all');
    setPage(1);
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await mutate(key);
    } finally {
      setRefreshing(false);
    }
  }

  async function openOrder(orderId: string) {
    if (openingOrderId) return;
    setOpeningOrderId(orderId);
    try {
      const order = await getBkashLinkedOrder(orderId);
      if (order) setViewingOrder(order);
      else showToast('❌ অর্ডারটি পাওয়া যায়নি');
    } catch {
      showToast('❌ অর্ডার লোড ব্যর্থ হয়েছে');
    } finally {
      setOpeningOrderId(null);
    }
  }

  async function handleStatusChange(id: string, status: OrderStatus) {
    const res = await updateOrderStatus(id, status);
    if (res.status === 'ok') {
      setViewingOrder((prev) => (prev && prev.id === id ? { ...prev, status } : prev));
      if (status === 'confirmed') playChaChing();
      showToastRef.current('✅ স্ট্যাটাস আপডেট হয়েছে');
    } else {
      showToastRef.current('❌ ' + (res.message || 'স্ট্যাটাস আপডেট ব্যর্থ হয়েছে'));
    }
  }

  if (!data) return <PageSkeleton />;
  const { rows, total, counts, today } = data;

  return (
    <div>
      <BkashStatCards today={today} unusedCount={counts.unused} activeFilter={filter} onSelectFilter={selectFilter} />

      <BkashToolbar
        search={search}
        onSearchChange={setSearch}
        filter={filter}
        onSelectFilter={selectFilter}
        counts={counts}
        onRefresh={handleRefresh}
        refreshing={refreshing || loading}
        onClearFilters={clearFilters}
      />

      {/* মোবাইলে: কার্ডগুলো সরাসরি নীল ক্যানভাসের উপর; ডেস্কটপে (≥1024px): একটাই সাদা কার্ডে টেবিল + পেজিনেশন */}
      <div className="lg:overflow-hidden lg:rounded-[24px] lg:border lg:border-white/90 lg:bg-white lg:shadow-sh1">
        <div className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
          <BkashTable
            payments={rows}
            openingOrderId={openingOrderId}
            onOpenOrder={openOrder}
            onViewSms={setSmsPayment}
          />
        </div>
        {total > 0 && (
          <div className="mt-3 rounded-[20px] border border-white/90 bg-white p-3.5 shadow-sh1 lg:mt-0 lg:rounded-none lg:border-0 lg:border-t lg:border-border-base/60 lg:px-5 lg:shadow-none">
            <Pagination page={page} total={total} onPageChange={setPage} bare />
          </div>
        )}
      </div>

      {smsPayment && <RawSmsModal payment={smsPayment} onClose={() => setSmsPayment(null)} />}

      {viewingOrder && (
        <OrderDetailModal order={viewingOrder} onClose={() => setViewingOrder(null)} onStatusChange={handleStatusChange} />
      )}
    </div>
  );
}
