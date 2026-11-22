import { listBkashPage } from '@/app/actions/bkash';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

// ড্যাশবোর্ডের বিকাশ কার্ডের জন্য শুধু কাউন্ট + আজকের সারাংশ (১টা সারি) — বিকাশ পেজের একই অ্যাকশন, তাই সংখ্যা মেলে।
export async function GET() {
  return adminJson(() => listBkashPage({ page: 1, pageSize: 1, filter: 'all', search: '' }));
}
