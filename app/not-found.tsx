import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex min-h-[70dvh] items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-[28px] border border-white/90 bg-white p-6 text-center shadow-sh1 sm:p-8">
        <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-light/15 text-brand-light">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="h-7 w-7">
            <circle cx="12" cy="12" r="10" />
            <path d="M16 16s-1.5-2-4-2-4 2-4 2" />
            <line x1="9" y1="9" x2="9.01" y2="9" />
            <line x1="15" y1="9" x2="15.01" y2="9" />
          </svg>
        </div>
        <div className="font-body text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand-light">৪০৪</div>
        <h2 className="mt-1 font-body text-[20px] font-black text-ink">পেজটি পাওয়া যায়নি</h2>
        <p className="mt-1.5 font-body text-[12.5px] font-medium leading-relaxed text-muted">
          আপনি যে পেজটিতে যাওয়ার চেষ্টা করছেন তা হয়তো সরানো হয়েছে বা এর লিঙ্ক ভুল।
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex h-11 items-center justify-center rounded-full bg-brand-light px-6 font-body text-[13px] font-black text-white shadow-sh1 transition-all duration-brand hover:bg-brand-light-hover active:scale-95"
        >
          ড্যাশবোর্ডে ফিরুন
        </Link>
      </div>
    </div>
  );
}
