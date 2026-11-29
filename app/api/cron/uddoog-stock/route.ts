import { timingSafeEqual } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { applyStockSyncCore, logFailedRun } from '@/lib/uddoogSync';

// স্বয়ংক্রিয় স্টক সিঙ্ক — Supabase pg_cron বা Vercel Cron এখানে POST/GET করবে।
// middleware এই পথ (api/cron/) এডমিন-লগইন থেকে ছাড় দেয়; তাই এখানে নিজেই Bearer সিক্রেট যাচাই হয়।
// CRON_SECRET সেট না থাকলে সব অনুরোধ প্রত্যাখ্যাত।
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = req.headers.get('authorization') || '';
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  try {
    const summary = await applyStockSyncCore();
    return NextResponse.json({ ok: true, changed: summary.changed, linked: summary.linked });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'অজানা ত্রুটি';
    await logFailedRun('stock', message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}
export async function POST(req: NextRequest) {
  return handle(req);
}
