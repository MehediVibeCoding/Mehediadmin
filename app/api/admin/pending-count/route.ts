import { getPendingOrdersCount } from '@/app/actions/orders';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(async () => ({ count: await getPendingOrdersCount() }));
}
