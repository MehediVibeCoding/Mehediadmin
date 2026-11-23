import { getProfitData } from '@/app/actions/profit';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(() => getProfitData());
}
