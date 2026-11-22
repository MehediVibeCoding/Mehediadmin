import { NextResponse } from 'next/server';
import { UnauthorizedError } from '@/lib/auth-guard';

// /api/admin/* রুটগুলোর সাধারণ মোড়ক।
//
// কেন Server Action না, GET রুট? Next.js Server Action একই ক্লায়েন্ট থেকে একটার পর একটা (লাইনে দাঁড়িয়ে) চলে —
// ড্যাশবোর্ড খুললে পেন্ডিং-কাউন্ট, ক্যাটালগ-সিঙ্ক, GA4 ট্রাফিক সব একে অপরের পেছনে আটকে থাকত, আর আপনার
// ক্লিকও তাদের পেছনে। GET রুট সমান্তরালে চলে, আর SWR-এর ক্যাশের সাথে মেলে।
//
// প্রতিটা রুট যে অ্যাকশন ফাংশন ডাকে সেটা নিজেই requireAdmin() চালায় (প্লাস middleware) — তাই এখানে
// আলাদা করে অথ-চেক বাদ পড়ার সুযোগ নেই; অনুমতি না থাকলে UnauthorizedError → ৪০১।

export class BadRequestError extends Error {}

const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function adminJson<T>(fn: () => Promise<T>): Promise<NextResponse> {
  try {
    const data = await fn();
    return NextResponse.json(data, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
    }
    if (err instanceof BadRequestError) {
      return NextResponse.json({ error: err.message }, { status: 400, headers: NO_STORE });
    }
    console.error('[api/admin]', err);
    const message = err instanceof Error ? err.message : 'সার্ভার ত্রুটি';
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE });
  }
}
