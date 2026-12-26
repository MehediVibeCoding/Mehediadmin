'use client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="bn">
      <body className="flex min-h-dvh items-center justify-center bg-[#F4F8FE] p-4 font-sans text-[#1A1A1A]">
        <div className="w-full max-w-md rounded-[24px] border border-white/90 bg-white p-6 text-center shadow-[0_4px_18px_rgba(0,0,0,0.1)]">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-[#E63946]">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <h1 className="text-[18px] font-black text-[#1A1A1A]">সিস্টেমে সমস্যা দেখা দিয়েছে</h1>
          <p className="mt-2 text-[12.5px] font-medium leading-relaxed text-[#6B7280]">
            {error.message || 'অ্যাপ্লিকেশন রেন্ডার করতে সমস্যা হয়েছে।'}
          </p>
          <div className="mt-5">
            <button
              type="button"
              onClick={() => reset()}
              className="h-11 rounded-full bg-[#44A7FC] px-6 text-[13px] font-extrabold text-white transition-all active:scale-95"
            >
              আবার চেষ্টা করুন
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
