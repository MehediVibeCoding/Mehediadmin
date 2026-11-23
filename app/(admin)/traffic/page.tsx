import { TrafficLoader } from '@/components/admin/pageLoaders';

// 🚀 পেজ-শেল সাথে সাথে খোলে; GA4/Cloudflare ডাটা ক্লায়েন্ট থেকে /api/admin/traffic-এ আসে (SWR) —
// আগে সার্ভারে GA4 শেষ না হওয়া পর্যন্ত পুরো পেজ আটকে থাকত।
export const dynamic = 'force-dynamic';

export default function TrafficPage() {
  return <TrafficLoader />;
}
