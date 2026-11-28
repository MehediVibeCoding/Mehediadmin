import { type NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';

export async function middleware(request: NextRequest) {
  return updateSession(request);
}

// api/cron/ — স্বয়ংক্রিয় স্টক সিঙ্কের পথ; এডমিন-লগইন থেকে ছাড় পায়, কিন্তু রুট নিজেই CRON_SECRET (Bearer) যাচাই করে।
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|_vercel|favicon.ico|api/cron/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
