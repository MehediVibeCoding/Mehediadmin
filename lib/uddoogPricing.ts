// ইমপোর্টের সময় সাইটের দাম কীভাবে ঠিক হবে — এক জায়গায় রাখা নিয়ম (সার্ভার ও প্রিভিউ দুটোই এটা ব্যবহার করে)।
//
// নিয়ম:
//  ১) Uddoog-এর base_price (আপনার কেনা দাম) পাওয়া গেলে: সাইটের দাম = base_price + মুনাফা (ডিফল্ট ৳২০০)।
//     দামটা Uddoog-এর [min_price, max_price]-এর বাইরে গেলে সীমার ভেতরে টেনে আনা হয় (নইলে পরে অর্ডার পাঠালে Uddoog নেবে না)।
//     লাভ (unit_profit) = সাইটের দাম − base_price।
//  ২) base_price না থাকলে কিন্তু selling_price থাকলে: selling_price-ই বসে, আলাদা মুনাফা যোগ হয় না; লাভ অজানা তাই ০।
//  ৩) কিছুই না থাকলে min_price; সেটাও না থাকলে null (ইমপোর্ট হবে না)।

export interface PriceInput {
  basePrice: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  sellingPrice: number | null;
  profit: number;
}

export type PriceMode = 'base_plus_profit' | 'selling_price' | 'min_price';

export interface PriceResult {
  price: number;
  unitProfit: number;
  mode: PriceMode;
  clamped: boolean;
}

function pos(n: number | null): number | null {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
}

export function computeSitePrice(input: PriceInput): PriceResult | null {
  const base = pos(input.basePrice);
  const min = pos(input.minPrice);
  const max = pos(input.maxPrice);
  const selling = pos(input.sellingPrice);
  const profit = Number.isFinite(input.profit) && input.profit >= 0 ? input.profit : 200;

  if (base !== null) {
    let p = base + profit;
    let clamped = false;
    if (max !== null && p > max) {
      p = max;
      clamped = true;
    }
    if (min !== null && p < min) {
      p = min;
      clamped = true;
    }
    const price = Math.round(p);
    return { price, unitProfit: Math.max(0, price - base), mode: 'base_plus_profit', clamped };
  }
  if (selling !== null) return { price: Math.round(selling), unitProfit: 0, mode: 'selling_price', clamped: false };
  if (min !== null) return { price: Math.round(min), unitProfit: 0, mode: 'min_price', clamped: false };
  return null;
}
