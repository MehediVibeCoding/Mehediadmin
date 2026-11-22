// ⚠️ 'use client' ফাইল থেকে সার্ভার কম্পোনেন্টে কোনো মান ইমপোর্ট করলে সেটা সংখ্যা না হয়ে
// রেফারেন্স অবজেক্ট হয়ে যায় (→ limit=NaN, তালিকা খালি)। তাই সীমা এখানে, সাধারণ ফাইলে।
export const PAGE_SIZE = 14; // legacy PG_SIZE

// প্রোডাক্ট পেজের জন্য আলাদা: ডিফল্ট ২০টি, চাইলে ১০০টি একসাথে (সিরিয়াল সাজানোর সুবিধার জন্য)
export const PRODUCT_PAGE_SIZE_OPTIONS = [20, 100] as const;
export const PRODUCT_PAGE_SIZE_DEFAULT = 20;
