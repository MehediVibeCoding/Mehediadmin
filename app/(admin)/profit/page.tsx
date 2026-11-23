import { ProfitLoader } from '@/components/admin/pageLoaders';

// পেজ-শেল সাথে সাথে খোলে; ডাটা ক্লায়েন্ট থেকে /api/admin/profit-এ আসে (SWR)।
export const dynamic = 'force-dynamic';

export default function ProfitPage() {
  return <ProfitLoader />;
}
