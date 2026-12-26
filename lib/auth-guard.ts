import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';

// অডিট §২.১ ফিক্স ────────────────────────────────────────────────
// middleware.ts আগে থেকেই admin email verify করে, কিন্তু এতদিন প্রতিটা
// 'use server' action পুরোপুরি সেই middleware-এর ওপর ভরসা করে
// createServiceRoleClient() (RLS bypass করা full-access client) সরাসরি
// কল করত — action file নিজে কোনো auth check করত না। middleware
// bypass হওয়ার মতো bug (Next.js-এ এই প্যাটার্নে আগে একাধিকবার CVE হয়েছে,
// যেমন CVE-2026-64642/44574) ঘটলে পুরো admin API খোলা থাকত।
//
// এখন থেকে প্রতিটা action নিজে থেকে requireAdmin() কল করবে — middleware
// কাজ না করলেও এটা independently আটকাবে। এই ফাংশন cookie-based
// createClient() ব্যবহার করে (service-role client না), তাই এটা RLS
// bypass করে না — শুধু বর্তমান session-এর user verify করে।
export class UnauthorizedError extends Error {
  constructor(message = 'অনুমতি নেই — এডমিন হিসেবে লগইন করা নেই।') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

// 🚀 স্পিড ফিক্স: আগে এখানে `auth.getUser()` (Supabase Auth-এ নেটওয়ার্ক কল) ডাকা হতো,
// আর middleware-এও একই কল — মানে প্রতিটা অ্যাকশনে দুইবার। এখন `getClaims()`:
// asymmetric JWT signing key চালু থাকলে JWT-র সিগনেচার/মেয়াদ লোকালি যাচাই হয়,
// নেটওয়ার্ক কল লাগে না। (symmetric সিক্রেটে থাকলে লাইব্রেরি নিজেই সার্ভারে যাচাই করে —
// আগের মতোই নিরাপদ।)
//
// ⚖️ ট্রেড-অফ: লোকাল যাচাইয়ে টোকেন মেয়াদ (ডিফল্ট ১ ঘণ্টা) শেষ হওয়ার আগে সার্ভার-সাইডে
// revoke/ban করা সেশন তাৎক্ষণিক বাতিল ধরা পড়ে না। একজন অ্যাডমিনের প্যানেলে এটা গ্রহণযোগ্য
// (Supabase নিজেই সার্ভার-সাইড যাচাইয়ের জন্য getClaims সুপারিশ করে); আরও কড়া চাইলে
// Supabase Dashboard-এ JWT expiry কমানো যায়।
//
// React cache(): একই রিকোয়েস্টে (পেজ + তার ভেতরের একাধিক অ্যাকশন) requireAdmin বহুবার কল হলেও
// যাচাই একবারই চলে।
export const requireAdmin = cache(async (): Promise<{ email: string }> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const email = typeof data?.claims?.email === 'string' ? data.claims.email.trim().toLowerCase() : '';
  const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();

  if (error || !email || !adminEmail || email !== adminEmail) {
    throw new UnauthorizedError();
  }

  return { email };
});
