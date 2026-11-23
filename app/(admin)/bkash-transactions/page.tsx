import { BkashLoader } from '@/components/admin/pageLoaders';

// 🚀 পেজ-শেল সাথে সাথে খোলে; লেনদেন তালিকা ক্লায়েন্ট থেকে /api/admin/bkash-এ আসে (SWR)।
export const dynamic = 'force-dynamic';

export default function BkashTransactionsPage() {
  return <BkashLoader />;
}
