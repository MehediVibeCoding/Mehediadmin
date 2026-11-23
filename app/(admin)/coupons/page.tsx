import { CouponsLoader } from '@/components/admin/pageLoaders';

// পেজ-শেল সাথে সাথে খোলে; ডাটা ক্লায়েন্ট থেকে /api/admin/coupons-এ আসে (SWR)।
export const dynamic = 'force-dynamic';

export default function CouponsPage() {
  return <CouponsLoader />;
}
