import { listGuideTemplates } from '@/app/actions/guideTemplates';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(() => listGuideTemplates());
}
