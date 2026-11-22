'use client';

import { createContext, useContext, useMemo } from 'react';
import useSWR from 'swr';
import type { DashboardTraffic } from '@/app/actions/dashboardTraffic';
import type { LiveData } from '@/lib/analytics/types';
import { API, adminFetch } from '@/lib/adminApi';

// ভিজিটর ডাটা একবার এনে ড্যাশবোর্ডের সব কার্ডে ভাগ করে দেয় (স্ট্যাট টাইল + ইনসাইট কার্ড)।
// - প্রথম লোড: পেজ খোলার সাথে সাথে, ড্যাশবোর্ডের নিজের ডাটার সমান্তরালে (GET রুট) — GA4 ধীর হলেও কিছু আটকায় না।
//   (আগে এটা Server Action ছিল, যা অন্য অ্যাকশনের পেছনে লাইনে দাঁড়াত।)
// - লাইভ সংখ্যা: GA4 সংযুক্ত থাকলে প্রতি ৬০ সেকেন্ডে, শুধু ট্যাব দৃশ্যমান থাকলে (SWR refreshWhenHidden=false)।

export interface LiveCounts {
  ok: boolean;
  last30: number;
  last5: number;
}

interface TrafficState {
  status: 'loading' | 'ready' | 'error';
  data: DashboardTraffic | null;
  live: LiveCounts | null;
}

const TrafficContext = createContext<TrafficState>({ status: 'loading', data: null, live: null });

const LIVE_REFRESH_MS = 60_000;

export function TrafficProvider({ children }: { children: React.ReactNode }) {
  const { data, error } = useSWR<DashboardTraffic>(API.dashboardTraffic, adminFetch, {
    revalidateOnReconnect: false,
    shouldRetryOnError: false,
  });

  // GA4 না থাকলে (source != 'ga4') লাইভ পোলিং বন্ধ — null কী মানে ফেচ হয় না
  const { data: liveRaw } = useSWR<LiveData>(data?.source === 'ga4' ? API.liveVisitors : null, adminFetch, {
    refreshInterval: LIVE_REFRESH_MS,
    refreshWhenHidden: false,
    shouldRetryOnError: false,
  });

  const state = useMemo<TrafficState>(
    () => ({
      status: data ? 'ready' : error ? 'error' : 'loading',
      data: data ?? null,
      live: liveRaw ? { ok: liveRaw.ok, last30: liveRaw.last30, last5: liveRaw.last5 } : null,
    }),
    [data, error, liveRaw]
  );

  return <TrafficContext.Provider value={state}>{children}</TrafficContext.Provider>;
}

export function useDashboardTraffic(): TrafficState {
  return useContext(TrafficContext);
}
