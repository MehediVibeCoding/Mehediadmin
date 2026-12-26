'use client';

// ফাইলের পাথ: components/admin/CatalogSyncBanner.tsx
// অ্যাডমিনে সেভ করলে লাইভ সাইট আর সাথে সাথে বদলায় না — "পেন্ডিং পরিবর্তন: N" দেখায় আর
// "এখনই প্রকাশ করুন (ক্যাশ পার্জসহ)" বাটন দেয়। লাইভে পাঠানো ব্যর্থ হলে সতর্কবার্তা দেখায়।
// পেন্ডিং ০ ও সব ঠিক থাকলে কিছুই দেখায় না। কখন স্ট্যাটাস পড়ে: পেজ খুললে, ট্যাবে ফিরলে,
// এবং সেভের পর notifyCatalogSyncCheck() ডাকলে — কোনো টাইমার/পোলিং নেই।

import { useCallback, useEffect, useState } from 'react';
import useSWR from 'swr';
import { publishCatalog, type CatalogSyncStatus } from '@/app/actions/catalogSync';
import { API, adminFetch } from '@/lib/adminApi';
import { CATALOG_SYNC_CHECK_EVENT } from '@/lib/catalogSyncEvent';

// 🚀 আগে প্রতিটা পেজ-বদলে একটা Server Action চলত (লাইনে দাঁড়িয়ে — আপনার ক্লিকের নেভিগেশনও আটকে দিত)।
// এখন লেআউট একবারই মাউন্ট হয় আর এই চেক শুধু: প্রথম লোড, সেভের ইভেন্ট, ট্যাবে ফিরলে — পেজ বদলালে না।
// (GET রুট + SWR: সমান্তরালে, কোনো অ্যাকশনের পেছনে আটকায় না।)
export default function CatalogSyncBanner() {
  const { data: swrStatus, mutate } = useSWR<CatalogSyncStatus>(API.catalogSync, adminFetch, {
    shouldRetryOnError: false,
  });
  // "প্রকাশ করুন" বোতামের ফলাফল সাথে সাথে দেখাতে স্থানীয় মান; নইলে SWR-এর মান
  const [override, setOverride] = useState<CatalogSyncStatus | null>(null);
  const status = override ?? swrStatus ?? null;
  const [retrying, setRetrying] = useState(false);

  const check = useCallback(() => {
    setOverride(null);
    void mutate();
  }, [mutate]);

  useEffect(() => {
    // সেভ শেষ হওয়ার সাথে সাথে রেজাল্ট DB-তে লেখা হয়ে যায় (action-এর ভেতরেই await করা), তাই সরাসরি পড়া যায়
    // সেভের পেন্ডিং গণনা রেসপন্সের পরে (after()) বাড়ে, তাই একটু পরে আবার পড়ি
    let t: ReturnType<typeof setTimeout> | null = null;
    const onCheck = () => { check(); if (t) clearTimeout(t); t = setTimeout(check, 1500); };
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    window.addEventListener(CATALOG_SYNC_CHECK_EVENT, onCheck);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (t) clearTimeout(t);
      window.removeEventListener(CATALOG_SYNC_CHECK_EVENT, onCheck);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [check]);

  async function handlePublish() {
    setRetrying(true);
    try {
      setOverride(await publishCatalog());
    } catch {
      // ব্যর্থ হলে আগের সতর্কবার্তাই থাকবে
    } finally {
      setRetrying(false);
    }
  }

  if (!status) return null;
  const failed = !status.ok;
  if (!failed && status.pending <= 0) return null;

  return (
    <div
      role={failed ? 'alert' : 'status'}
      className={`mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[18px] border px-4 py-2.5 font-body shadow-sh1 transition-all ${
        failed
          ? 'border-red-200/80 bg-red-50/90 text-danger'
          : 'border-brand-light/35 bg-white text-ink'
      }`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <span
          className={`flex h-2.5 w-2.5 shrink-0 rounded-full ${
            failed ? 'bg-danger animate-pulse' : 'bg-brand-light'
          }`}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
        {failed ? (
          <>
            <p className="truncate text-[12.5px] font-black text-danger">লাইভ সাইটে পরিবর্তন পৌঁছায়নি</p>
            <p className="truncate text-[11px] font-semibold text-danger/80">
              সেভ সংরক্ষিত আছে। {status.message ? `(${status.message})` : 'পুনরায় প্রকাশ করার চেষ্টা করুন।'}
            </p>
          </>
        ) : (
          <p className="truncate text-[12.5px] font-extrabold text-ink">
            <span className="font-black text-brand-light">{status.pending}টি</span> পরিবর্তন জমা আছে — লাইভ সাইটে পাঠাতে প্রকাশ করুন
          </p>
        )}
        </div>
      </div>
      <button
        type="button"
        onClick={handlePublish}
        disabled={retrying}
        className={`flex h-9 shrink-0 items-center justify-center rounded-full px-4 font-body text-[12px] font-black text-white transition-all duration-brand active:scale-95 disabled:opacity-60 ${
          failed
            ? 'bg-danger hover:opacity-90'
            : 'bg-brand-light hover:bg-brand-light-hover shadow-[0_3px_10px_rgba(68,167,252,0.3)]'
        }`}
      >
        {retrying ? 'প্রকাশ হচ্ছে…' : failed ? 'আবার চেষ্টা করুন' : 'প্রকাশ করুন'}
      </button>
    </div>
  );
}
