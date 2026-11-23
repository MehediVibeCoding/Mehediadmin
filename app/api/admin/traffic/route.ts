import type { NextRequest } from 'next/server';
import { getTrafficData } from '@/app/actions/traffic';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

// GET /api/admin/traffic?start=YYYY-MM-DD&end=YYYY-MM-DD&fresh=1
// (তারিখ না দিলে গত ৭ দিন; রেঞ্জ সার্ভারে sanitize হয়)
export async function GET(req: NextRequest) {
  return adminJson(() => {
    const sp = req.nextUrl.searchParams;
    const start = sp.get('start');
    const end = sp.get('end');
    return getTrafficData(start && end ? { start, end } : undefined, { fresh: sp.get('fresh') === '1' });
  });
}
