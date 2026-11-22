'use client';

import { SWRConfig } from 'swr';
import { adminFetch } from '@/lib/adminApi';

// সব অ্যাডমিন পেজের ক্লায়েন্ট-ডাটার সাধারণ নিয়ম (SWR):
//  - আগের ডাটা সাথে সাথে দেখায়, পেছনে নতুনটা এনে নীরবে বদলে দেয় → স্কেলেটন শুধু একদম প্রথমবার
//  - keepPreviousData: ফিল্টার/পেজ বদলালে নতুন ডাটা না আসা পর্যন্ত পুরনো তালিকা থাকে (ফাঁকা স্ক্রিন নয়)
//  - ফোকাসে নিজে রিভ্যালিডেট নেই: রিয়েলটাইম ও OrdersRealtimeProvider-এর ট্যাব-ফেরা লজিক সেটা সামলায়
export default function AdminSwrConfig({ children }: { children: React.ReactNode }) {
  return (
    <SWRConfig
      value={{
        fetcher: adminFetch,
        keepPreviousData: true,
        revalidateOnFocus: false,
        revalidateOnReconnect: true,
        dedupingInterval: 2000,
        errorRetryCount: 2,
        errorRetryInterval: 3000,
      }}
    >
      {children}
    </SWRConfig>
  );
}
