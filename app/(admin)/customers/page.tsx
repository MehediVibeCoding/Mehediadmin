import { CustomersLoader } from '@/components/admin/pageLoaders';

// 🚀 পেজ-শেল সাথে সাথে খোলে; কাস্টমার তালিকা ক্লায়েন্ট থেকে /api/admin/customers-এ আসে (SWR)।
export const dynamic = 'force-dynamic';

export default function CustomersPage() {
  return <CustomersLoader />;
}
