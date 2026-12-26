import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

// ⚠️ এটাই legacy admin.html-এর ADMIN_EMAIL client-side-exposure সমস্যার
// প্রকৃত সমাধান — এই check সার্ভারে হয়, request browser-এ পৌঁছানোর আগেই।
// ADMIN_EMAIL env var-এ কোনো NEXT_PUBLIC_ prefix নেই — browser কখনো এই
// মান দেখবে না।
//
// 🚀 স্পিড ফিক্স: আগে প্রতিটা রিকোয়েস্টে `auth.getUser()` ডাকা হতো — অর্থাৎ
// প্রতিবার Supabase Auth সার্ভারে একটা নেটওয়ার্ক কল (পেজ, RSC prefetch, Server
// Action — সবকিছুতে)। এখন `getClaims()`: প্রজেক্টে asymmetric JWT signing key
// চালু থাকলে JWT-র সিগনেচার ও মেয়াদ লোকালি (WebCrypto) যাচাই হয়, কোনো নেটওয়ার্ক
// কল ছাড়াই; টোকেন মেয়াদ শেষের কাছাকাছি হলে নিজে থেকে রিফ্রেশও করে (setAll চলে)।
// symmetric (পুরনো) সিক্রেটে থাকলে আগের মতোই সার্ভারে যাচাই — তাই এটা কখনো
// আগের চেয়ে ধীর বা কম নিরাপদ নয়।
export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
          // সেশন কুকি বসানো রেসপন্স যেন CDN/ব্রাউজারে ক্যাশ না হয় (লাইব্রেরির নির্দেশিত হেডার)
          Object.entries(headers ?? {}).forEach(([key, value]) => supabaseResponse.headers.set(key, value));
        },
      },
    }
  );

  const { data } = await supabase.auth.getClaims();
  const email = typeof data?.claims?.email === 'string' ? data.claims.email.trim().toLowerCase() : '';
  const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();

  const isLoginPage = request.nextUrl.pathname.startsWith('/login');
  const isApiRoute = request.nextUrl.pathname.startsWith('/api/');
  const isAdmin = !!email && !!adminEmail && email === adminEmail;

  if (!isAdmin && !isLoginPage) {
    if (isApiRoute) {
      return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: { 'Cache-Control': 'private, no-store' } });
    }
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }

  if (isAdmin && isLoginPage) {
    const url = request.nextUrl.clone();
    url.pathname = '/';
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
