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

async function uddoogGet(path: string): Promise<unknown> {
  const key = process.env.UDDOOG_API_KEY;
  const secret = process.env.UDDOOG_API_SECRET;
  if (!key || !secret) {
    throw new UddoogError('UDDOOG_API_KEY / UDDOOG_API_SECRET সেট করা নেই (Vercel → Environment Variables)');
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  let status = 0;
  let json: unknown = null;
  try {
    const res = await fetch(apiBase() + path, {
      method: 'GET',
      headers: { 'X-API-Key': key, 'X-API-Secret': secret, Accept: 'application/json' },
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
    throw new UddoogError(aborted ? 'Uddoog সাড়া দিচ্ছে না (টাইমআউট)' : 'Uddoog-এ সংযোগ করা যায়নি');
  } finally {
    clearTimeout(timer);
  }

  const obj = json && typeof json === 'object' ? (json as Record<string, unknown>) : null;
  if (status < 200 || status >= 300 || !obj || obj.success === false) {
    const msg = obj && typeof obj.error === 'string' ? obj.error : `HTTP ${status}`;
    throw new UddoogError(`Uddoog এপিআই ত্রুটি: ${msg}`, status || null);
  }
  return obj.data ?? obj;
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
