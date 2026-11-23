import { getCategoryCounts } from '@/app/actions/products';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(() => getCategoryCounts());
}
