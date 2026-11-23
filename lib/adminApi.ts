// ক্লায়েন্ট-সাইড ফেচ হেল্পার + SWR কী-র তালিকা (/api/admin/* GET রুটের জন্য)।
// ব্রাউজার ছাড়া অন্য কোথাও ব্যবহার হয় না।

export const API = {
  orders: '/api/admin/orders',
  pendingCount: '/api/admin/pending-count',
  catalogSync: '/api/admin/catalog-sync',
  dashboard: '/api/admin/dashboard',
  dashboardTraffic: '/api/admin/dashboard-traffic',
  liveVisitors: '/api/admin/live-visitors',
  bkashSummary: '/api/admin/bkash-summary',
  revalidate: '/api/admin/revalidate',
  // পেজ-ডাটা (শেল আগে খোলে, ডাটা পরে এখান থেকে আসে)
  products: '/api/admin/products',
  productCounts: '/api/admin/product-counts',
  categories: '/api/admin/categories',
  customers: '/api/admin/customers',
  profit: '/api/admin/profit',
  bkash: '/api/admin/bkash',
  coupons: '/api/admin/coupons',
  traffic: '/api/admin/traffic',
  offers: '/api/admin/offers',
  reviewsQa: '/api/admin/reviews-qa',
  reviewGallery: '/api/admin/review-gallery',
  designCategories: '/api/admin/design-categories',
  guideTemplates: '/api/admin/guide-templates',
  heroCards: '/api/admin/hero-cards',
  homeShowcase: '/api/admin/home-showcase',
} as const;

export class AdminApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function goLogin(): void {
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
    window.location.assign('/login');
  }
}

async function parse<T>(res: Response): Promise<T> {
  // সেশন শেষ হলে middleware /login-এ রিডাইরেক্ট করে — তখন JSON না এসে HTML আসে
  const type = res.headers.get('content-type') || '';
  if (res.redirected || !type.includes('application/json')) {
    goLogin();
    throw new AdminApiError('সেশন শেষ হয়েছে — আবার লগইন করুন', 401);
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) {
    if (res.status === 401) goLogin();
    throw new AdminApiError(body?.error || `অনুরোধ ব্যর্থ (${res.status})`, res.status);
  }
  return body as T;
}

export async function adminFetch<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  return parse<T>(res);
}

export async function adminPost<T>(url: string, payload: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parse<T>(res);
}
