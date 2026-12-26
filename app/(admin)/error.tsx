'use client';

import { useEffect } from 'react';
import PageErrorBox from '@/components/common/PageErrorBox';

export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[AdminError]', error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <div className="w-full max-w-lg space-y-4 text-center">
        <PageErrorBox
          title="অ্যাডমিন প্যানেলে সমস্যা হয়েছে"
          message={error.message || 'পেজটি প্রদর্শন করতে ব্যর্থ হয়েছে।'}
          hint="পেজ রিফ্রেশ করুন অথবা ইন্টারনেট সংযোগ পরীক্ষা করুন।"
        />
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex h-11 items-center justify-center rounded-full bg-brand-light px-6 font-body text-[13px] font-black text-white transition-all duration-brand hover:bg-brand-light-hover active:scale-95 shadow-sh1"
        >
          পুনরায় চেষ্টা করুন
        </button>
      </div>
    </div>
  );
}
