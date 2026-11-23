import type { NextRequest } from 'next/server';
import { listBkashPage, type BkashFilter } from '@/app/actions/bkash';
import { adminJson, BadRequestError } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

// GET /api/admin/bkash?page=1&pageSize=14&filter=all|used|unused&search=…
export async function GET(req: NextRequest) {
  return adminJson(() => {
    const sp = req.nextUrl.searchParams;
    const filter = sp.get('filter') || 'all';
    if (!['all', 'used', 'unused'].includes(filter)) throw new BadRequestError('অবৈধ ফিল্টার');
    return listBkashPage({
      page: Number(sp.get('page')) || 1,
      pageSize: Number(sp.get('pageSize')) || 14,
      filter: filter as BkashFilter,
      search: sp.get('search') || '',
    });
  });
}
