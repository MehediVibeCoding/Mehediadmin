import type { NextRequest } from 'next/server';
import { refreshAdminCaches } from '@/app/actions/cache';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

// রিয়েলটাইম ইভেন্ট বা রিফ্রেশ বোতামের পর সার্ভারের ট্যাগ-ক্যাশ (ড্যাশবোর্ড, প্রফিট, কাস্টমার) মুছে ফেলে।
// POST { scope: 'orders' | 'all' } — refreshAdminCaches নিজেই requireAdmin() চালায়।
export async function POST(req: NextRequest) {
  return adminJson(async () => {
    const body = (await req.json().catch(() => ({}))) as { scope?: string };
    await refreshAdminCaches(body.scope === 'all' ? 'all' : 'orders');
    return { ok: true };
  });
}
