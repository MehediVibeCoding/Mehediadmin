'use client';

import { createContext, useContext, useMemo } from 'react';
import useSWR, { mutate } from 'swr';
import PageErrorBox from '@/components/common/PageErrorBox';

// পেজ-ডাটা লোডের সাধারণ মোড়ক (SWR):
//  - পেজের শেল সাথে সাথে খোলে; ডাটা আসার আগে শুধু স্কেলেটন (আগে দেখা পেজ হলে ক্যাশের ডাটা সাথে সাথে)
//  - ব্যর্থ হলে (আর ক্যাশে কিছু না থাকলে) PageErrorBox
//  - লেখার পর পেজের ক্লায়েন্ট `usePageRefresh().refresh()` ডাকলে এই ডাটা নীরবে নতুন করে আসে
//    (আগের router.refresh()-এর জায়গায় — সার্ভার-কম্পোনেন্ট রি-রেন্ডারের অপেক্ষা ছাড়াই)
const RefreshContext = createContext<(() => void) | null>(null);

/** router.refresh()-এর বদলি: এই পেজের ডাটা পেছনে নতুন করে আনে */
export function usePageRefresh(): { refresh: () => void } {
  const fn = useContext(RefreshContext);
  return useMemo(() => ({ refresh: fn ?? (() => {}) }), [fn]);
}

interface Props<T> {
  url: string;
  skeleton: React.ReactNode;
  errorTitle: string;
  errorHint?: React.ReactNode;
  children: (data: T) => React.ReactNode;
}

export default function SwrPage<T>({ url, skeleton, errorTitle, errorHint, children }: Props<T>) {
  const { data, error } = useSWR<T>(url);
  const refresh = useMemo(() => () => void mutate(url), [url]);

  if (data !== undefined) {
    return <RefreshContext.Provider value={refresh}>{children(data)}</RefreshContext.Provider>;
  }
  if (error) {
    return (
      <PageErrorBox
        title={errorTitle}
        message={error instanceof Error ? error.message : String(error)}
        hint={errorHint}
      />
    );
  }
  return <>{skeleton}</>;
}
