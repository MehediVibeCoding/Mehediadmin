// Uddoog DropShop "Connect" এপিআই ক্লায়েন্ট।
// ⚠️ শুধু সার্ভার থেকে ডাকা হয় — API Key/Secret কখনো ব্রাউজারে বা ডাটাবেজে যায় না।
// প্রয়োজনীয় env vars (Vercel → Settings → Environment Variables):
//   UDDOOG_API_KEY, UDDOOG_API_SECRET
//   (ঐচ্ছিক) UDDOOG_API_BASE   — ডিফল্ট https://dropshop.com.bd/api/v1
//   (ঐচ্ছিক) UDDOOG_ASSET_BASE — ছবির path-এর আগে বসবে, ডিফল্ট https://dropshop.com.bd

export interface UddoogProduct {
  uddoogProductId: string; // এপিআইয়ের product_id (আমাদের লিংকের আসল চাবি)
  listingId: string; // এপিআইয়ের id (স্টোর লিস্টিং আইডি)
  sku: string | null;
  name: string;
  description: string; // কাঁচা (HTML থাকতে পারে)
  thumbnail: string | null;
  gallery: string[];
  stock: number | null;
  basePrice: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  sellingPrice: number | null;
  brand: string | null;
  status: string;
  updatedAt: string | null;
  raw: Record<string, unknown>;
}

export class UddoogError extends Error {
  status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'UddoogError';
    this.status = status;
  }
}

export function isUddoogConfigured(): boolean {
  return Boolean(process.env.UDDOOG_API_KEY && process.env.UDDOOG_API_SECRET);
}

function apiBase(): string {
  return (process.env.UDDOOG_API_BASE || 'https://dropshop.com.bd/api/v1').replace(/\/+$/, '');
}

/**
 * `uncertain` = অনুরোধ পাঠানোর পর উত্তর পাওয়া যায়নি/৫xx এসেছে — POST হলে অর্ডার Uddoog-এ তৈরি হয়ে থাকতে পারে,
 * তাই স্বয়ংক্রিয় পুনঃচেষ্টা করা যাবে না (ডাবল অর্ডারের ঝুঁকি)।
 */
export class UddoogRequestError extends UddoogError {
  uncertain: boolean;
  constructor(message: string, status: number | null, uncertain: boolean) {
    super(message, status);
    this.name = 'UddoogRequestError';
    this.uncertain = uncertain;
  }
}

async function uddoogRequest(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
  const key = process.env.UDDOOG_API_KEY;
  const secret = process.env.UDDOOG_API_SECRET;
  if (!key || !secret) {
    throw new UddoogRequestError('UDDOOG_API_KEY / UDDOOG_API_SECRET সেট করা নেই (Vercel → Environment Variables)', null, false);
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  let status = 0;
  let json: unknown = null;
  try {
    const headers: Record<string, string> = { 'X-API-Key': key, 'X-API-Secret': secret, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(apiBase() + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: ctrl.signal,
    });
    status = res.status;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
  } catch (e) {
    const aborted = e instanceof Error && e.name === 'AbortError';
    throw new UddoogRequestError(
      aborted ? 'Uddoog সাড়া দিচ্ছে না (টাইমআউট)' : 'Uddoog-এ সংযোগ করা যায়নি',
      null,
      method === 'POST' // পাঠানোর পর কী হলো জানা নেই
    );
  } finally {
    clearTimeout(timer);
  }

  const obj = json && typeof json === 'object' ? (json as Record<string, unknown>) : null;
  if (status < 200 || status >= 300 || !obj || obj.success === false) {
    const msg = obj && typeof obj.error === 'string' ? obj.error : `HTTP ${status}`;
    throw new UddoogRequestError(`Uddoog এপিআই ত্রুটি: ${msg}`, status || null, method === 'POST' && status >= 500);
  }
  return obj.data ?? obj;
}

async function uddoogGet(path: string): Promise<unknown> {
  return uddoogRequest('GET', path);
}

function toNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function toStr(v: unknown): string | null {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}

function toGallery(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (typeof item === 'string' && item.trim()) out.push(item.trim());
    else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      const s = toStr(o.url) || toStr(o.path) || toStr(o.src);
      if (s) out.push(s);
    }
  }
  return out;
}

function normalize(raw: Record<string, unknown>): UddoogProduct | null {
  const productId = toStr(raw.product_id) || toStr(raw.id);
  if (!productId) return null;
  return {
    uddoogProductId: productId,
    listingId: toStr(raw.id) || productId,
    sku: toStr(raw.sku),
    name: toStr(raw.name) || '',
    description: typeof raw.description === 'string' ? raw.description : '',
    thumbnail: toStr(raw.thumbnail),
    gallery: toGallery(raw.gallery),
    stock: toNum(raw.stock),
    basePrice: toNum(raw.base_price),
    minPrice: toNum(raw.min_price),
    maxPrice: toNum(raw.max_price),
    sellingPrice: toNum(raw.selling_price),
    brand: toStr(raw.brand),
    status: (toStr(raw.status) || 'active').toLowerCase(),
    updatedAt: toStr(raw.updated_at),
    raw,
  };
}

/** GET /connect/products — স্টোরের সব নির্বাচিত প্রোডাক্ট + স্টক */
export async function fetchUddoogProducts(): Promise<UddoogProduct[]> {
  const data = await uddoogGet('/connect/products');
  let list: unknown = data;
  if (!Array.isArray(list) && data && typeof data === 'object') {
    list = (data as Record<string, unknown>).products;
  }
  if (!Array.isArray(list)) {
    throw new UddoogError('Uddoog-এর রেসপন্সে প্রোডাক্টের তালিকা পাওয়া যায়নি (ফরম্যাট আলাদা)');
  }
  const out: UddoogProduct[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const p = normalize(item as Record<string, unknown>);
    if (p && !seen.has(p.uddoogProductId)) {
      seen.add(p.uddoogProductId);
      out.push(p);
    }
  }
  return out;
}

/** Uddoog-এর ছবির path থেকে পূর্ণ https URL (শুধু https গ্রহণযোগ্য) */
export function resolveUddoogAssetUrl(p: string | null | undefined): string | null {
  const s = (p || '').trim();
  if (!s) return null;
  if (/^https:\/\//i.test(s)) return s;
  if (/^http:\/\//i.test(s)) return 'https://' + s.slice(7);
  if (s.startsWith('//')) return 'https:' + s;
  const base = (process.env.UDDOOG_ASSET_BASE || 'https://dropshop.com.bd').replace(/\/+$/, '');
  return base + (s.startsWith('/') ? s : '/' + s);
}

/** HTML বিবরণ → সাধারণ টেক্সট (লাইন-ব্রেক রেখে) */
export function htmlToText(html: string): string {
  return html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ─────────── অর্ডার ───────────
export interface UddoogOrderPayload {
  customer: { name: string; mobile: string; email?: string; address?: string; city?: string };
  items: { product_id: string; quantity: number; price?: number }[];
  payment_status?: 'due' | 'paid';
  payment_method?: string;
  external_ref?: string;
  status?: string;
  note?: string;
  discount?: number;
}

export interface UddoogOrderInfo {
  id: string;
  orderNo: string;
  status: string | null;
  paymentStatus: string | null;
  total: number | null;
  paid: number | null;
  due: number | null;
  raw: Record<string, unknown>;
}

function normalizeOrder(data: unknown): UddoogOrderInfo | null {
  let o: unknown = data;
  if (o && typeof o === 'object' && !('order_no' in (o as object)) && 'order' in (o as object)) {
    o = (o as Record<string, unknown>).order;
  }
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  const id = toStr(r.id);
  const orderNo = toStr(r.order_no);
  if (!id && !orderNo) return null;
  return {
    id: id || orderNo || '',
    orderNo: orderNo || id || '',
    status: toStr(r.status),
    paymentStatus: toStr(r.payment_status),
    total: toNum(r.total),
    paid: toNum(r.paid),
    due: toNum(r.due),
    raw: r,
  };
}

/** POST /connect/orders — স্বয়ংক্রিয়ভাবে পুনরায় চেষ্টা করা হয় না (ডাবল অর্ডার এড়াতে) */
export async function createUddoogOrder(payload: UddoogOrderPayload): Promise<UddoogOrderInfo> {
  const data = await uddoogRequest('POST', '/connect/orders', payload);
  const info = normalizeOrder(data);
  if (!info) throw new UddoogRequestError('অর্ডার তৈরি হয়েছে কিনা নিশ্চিত নয় — Uddoog-এর উত্তরে অর্ডার নম্বর নেই', null, true);
  return info;
}

/** GET /connect/orders/:id — id বা order_no */
export async function fetchUddoogOrder(idOrNo: string): Promise<UddoogOrderInfo> {
  const data = await uddoogRequest('GET', `/connect/orders/${encodeURIComponent(idOrNo)}`);
  const info = normalizeOrder(data);
  if (!info) throw new UddoogError('অর্ডারের তথ্য পাওয়া যায়নি');
  return info;
}

// ─────────── ফাইন্যান্স (শুধু পড়া) ───────────
function qs(params: Record<string, string | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : '';
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asList(v: unknown, key: string): Record<string, unknown>[] {
  const arr = Array.isArray(v) ? v : asRecord(v)[key];
  return Array.isArray(arr) ? arr.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [];
}

export interface UddoogFinanceData {
  summary: Record<string, number | null>;
  payouts: Record<string, unknown>[];
  earnings: Record<string, unknown>[];
}

/** GET /connect/orders — সাম্প্রতিক অর্ডার (হাতে জোড়া দেওয়ার তালিকার জন্য) */
export async function fetchUddoogOrderList(): Promise<Record<string, unknown>[]> {
  return asList(await uddoogGet('/connect/orders'), 'orders');
}

/** GET /connect/finances/earnings — অর্ডার ধরে আয় */
export async function fetchUddoogEarnings(): Promise<Record<string, unknown>[]> {
  return asList(await uddoogGet('/connect/finances/earnings'), 'earnings');
}

export interface UddoogSales {
  totals: Record<string, number>;
  byStatus: { label: string; count: number }[];
  byPayment: { label: string; count: number }[];
  topProducts: { name: string; quantity: number; revenue: number }[];
}

/** GET /connect/sales — বিক্রির সারাংশ */
export async function fetchUddoogSales(range: { from?: string; to?: string }): Promise<UddoogSales> {
  const data = asRecord(await uddoogGet('/connect/sales' + qs({ from: range.from, to: range.to })));
  const totals: Record<string, number> = {};
  for (const [k, v] of Object.entries(data)) {
    const n = toNum(v);
    if (n !== null) totals[k] = n;
  }
  const group = (key: string, field: string) =>
    asList(data[key], key).map((r) => ({ label: String(r[field] ?? ''), count: toNum(r.count) ?? 0 }));
  return {
    totals,
    byStatus: group('by_status', 'status'),
    byPayment: group('by_payment_status', 'payment_status'),
    topProducts: asList(data.top_products, 'top_products').map((r) => ({ name: String(r.name ?? ''), quantity: toNum(r.quantity) ?? 0, revenue: toNum(r.revenue) ?? 0 })),
  };
}

export async function fetchUddoogFinance(range: { from?: string; to?: string }): Promise<UddoogFinanceData> {
  const rq = qs({ from: range.from, to: range.to });
  const [summaryRaw, payoutsRaw, earningsRaw] = await Promise.all([
    uddoogGet('/connect/finances/summary' + rq),
    uddoogGet('/connect/finances/payouts' + rq),
    uddoogGet('/connect/finances/earnings' + rq),
  ]);
  const summary: Record<string, number | null> = {};
  for (const [k, v] of Object.entries(asRecord(summaryRaw))) {
    const n = toNum(v);
    if (n !== null) summary[k] = n;
  }
  return {
    summary,
    payouts: asList(payoutsRaw, 'payouts'),
    earnings: asList(earningsRaw, 'earnings'),
  };
}
