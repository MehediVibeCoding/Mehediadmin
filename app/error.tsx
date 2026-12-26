'use client';

import { useEffect } from 'react';
import PageErrorBox from '@/components/common/PageErrorBox';

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[RootError]', error);
  }, [error]);

  return (
    <div className="flex min-h-[70dvh] items-center justify-center p-4">
      <div className="w-full max-w-md space-y-4 text-center">
        <PageErrorBox
          title="একটি সমস্যা দেখা দিয়েছে"
          message={error.message || 'অপ্রত্যাশিত কোনো ত্রুটি ঘটেছে।'}
          hint="নেটওয়ার্ক সংযোগ যাচাই করে আবার চেষ্টা করুন।"
        />
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex h-11 items-center justify-center rounded-full bg-brand-light px-6 font-body text-[13px] font-black text-white transition-all duration-brand hover:bg-brand-light-hover active:scale-95 shadow-sh1"
        >
          আবার চেষ্টা করুন
        </button>
      </div>
    </div>
  );
}
