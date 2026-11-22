import { getCatalogSyncStatus } from '@/app/actions/catalogSync';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(() => getCatalogSyncStatus());
}
