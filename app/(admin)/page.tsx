import DashboardClient from './DashboardClient';

// 🚀 আগে এখানে সার্ভারে getDashboardData() শেষ না হওয়া পর্যন্ত পুরো ড্যাশবোর্ড স্কেলেটনে আটকে থাকত
// (লগইনের পরের "অনেক সময় লাগা"র প্রধান কারণ)। এখন শেল তাৎক্ষণিক, ডাটা ক্লায়েন্ট থেকে SWR দিয়ে আসে।
export const dynamic = 'force-dynamic';

export default function DashboardPage() {
  return <DashboardClient />;
}
