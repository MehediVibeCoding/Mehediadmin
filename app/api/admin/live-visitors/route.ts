import { getLiveVisitors } from '@/app/actions/traffic';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(() => getLiveVisitors());
}
