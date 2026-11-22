import OrdersPageClient from './OrdersPageClient';

// 🚀 আগে এখানে সার্ভারে listOrdersPage() শেষ না হওয়া পর্যন্ত পুরো পেজ স্কেলেটনে আটকে থাকত
// (অথ + ৮টা কুয়েরি + ডায়মন্ড + রিস্ক — সব একটার পর একটা)। এখন পেজের শেল সাথে সাথে খোলে আর
// তালিকা ক্লায়েন্ট থেকে /api/admin/orders-এ আসে (SWR: আগের ডাটা সাথে সাথে + পেছনে নতুন)।
export const dynamic = 'force-dynamic';

export default function OrdersPage() {
  return <OrdersPageClient />;
}
