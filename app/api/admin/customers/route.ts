import type { NextRequest } from 'next/server';
import { getCustomersPage } from '@/app/actions/customers';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

// GET /api/admin/customers?page=1&pageSize=14&search=…
export async function GET(req: NextRequest) {
  return adminJson(() => {
    const sp = req.nextUrl.searchParams;
    return getCustomersPage({
      search: sp.get('search') || '',
      page: Number(sp.get('page')) || 1,
      pageSize: Number(sp.get('pageSize')) || 14,
    });
  });
}
