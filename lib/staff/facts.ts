// প্রোডাক্টের সত্য তথ্য: দাম, স্টক, ছবি সব ডাটাবেজ থেকে আসে, AI বানায় না।
import { createServiceRoleClient } from '@/lib/supabase/server';

export interface ProductFacts {
  id: number;
  name: string;
  nameBn: string;
  price: number;
  old: number;
  cat: string;
  stock: number;
  warranty: string;
  brand: string;
  features: string[];
  specs: Record<string, string>;
  desc: string;
  images: string[];
  unitProfit: number | null;
  link: string;
}

const COLUMNS = 'id, name, name_bn, price, old, cat, stock, warranty, brand, features, specs, desc_text, imgs';

const SITE = () => (process.env.VANGCUR_SITE_URL?.trim() || 'https://vangcur.com').replace(/\/+$/, '');

export const siteUrl = SITE;

const slugify = (t: string) =>
  t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'product';

export function productLink(id: number, name: string): string {
  return `${SITE()}/product/${slugify(name)}-${id}`;
}

type Row = Record<string, unknown>;

export function toFacts(r: Row, profit: Map<number, number>): ProductFacts {
  const id = Number(r.id);
  const name = String(r.name || '');
  const imgs = Array.isArray(r.imgs) ? (r.imgs as unknown[]).filter((u): u is string => typeof u === 'string' && u.startsWith('http')) : [];
  const specsRaw = r.specs && typeof r.specs === 'object' && !Array.isArray(r.specs) ? (r.specs as Record<string, unknown>) : {};
  const specs: Record<string, string> = {};
  for (const [k, v] of Object.entries(specsRaw)) if (typeof v === 'string' || typeof v === 'number') specs[k.slice(0, 60)] = String(v).slice(0, 160);
  return {
    id,
    name,
    nameBn: String(r.name_bn || name),
    price: Number(r.price) || 0,
    old: Number(r.old) || 0,
    cat: String(r.cat || ''),
    stock: Number(r.stock) || 0,
    warranty: String(r.warranty || ''),
    brand: String(r.brand || ''),
    features: Array.isArray(r.features) ? (r.features as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 8) : [],
    specs,
    desc: String(r.desc_text || '').slice(0, 900),
    images: imgs,
    unitProfit: profit.has(id) ? profit.get(id)! : null,
    link: productLink(id, name),
  };
}

async function profitMap(): Promise<Map<number, number>> {
  const { data } = await createServiceRoleClient().from('product_costs').select('product_id, unit_profit').limit(5000);
  const m = new Map<number, number>();
  for (const r of data || []) m.set(Number(r.product_id), Number(r.unit_profit));
  return m;
}

export async function getProductFacts(id: number): Promise<ProductFacts | null> {
  const db = createServiceRoleClient();
  const [{ data }, profit] = await Promise.all([db.from('custom_products').select(COLUMNS).eq('id', id).maybeSingle(), profitMap()]);
  return data ? toFacts(data as Row, profit) : null;
}

/** লাইভ ও স্টকে আছে এমন প্রোডাক্ট থেকে বেছে নেয়: লাভ বেশি, কম প্রচারিত, স্টকে আছে এমনটা আগে */
export async function pickProduct(opts: { category?: string; avoidIds?: number[] } = {}): Promise<ProductFacts | null> {
  const db = createServiceRoleClient();
  let q = db.from('custom_products').select(COLUMNS).eq('is_hidden', false).gt('stock', 0).gt('price', 0).limit(600);
  if (opts.category) q = q.eq('cat', opts.category);
  const [{ data }, profit, recent] = await Promise.all([
    q,
    profitMap(),
    db.from('ai_staff_posts').select('product_id').not('product_id', 'is', null).gte('created_at', new Date(Date.now() - 14 * 86_400_000).toISOString()).limit(500),
  ]);
  const used = new Map<number, number>();
  for (const r of recent.data || []) used.set(Number(r.product_id), (used.get(Number(r.product_id)) || 0) + 1);
  const avoid = new Set(opts.avoidIds || []);
  let best: { row: Row; score: number } | null = null;
  for (const r of (data || []) as Row[]) {
    const id = Number(r.id);
    const imgs = Array.isArray(r.imgs) ? (r.imgs as unknown[]).filter((u) => typeof u === 'string') : [];
    if (!imgs.length || avoid.has(id)) continue;
    const p = profit.get(id) ?? 0;
    const score = 2 + Math.min(Math.max(p, 0), 600) / 120 + Math.random() * 2.2 - 3.2 * (used.get(id) || 0);
    if (!best || score > best.score) best = { row: r, score };
  }
  return best ? toFacts(best.row, profit) : null;
}

export async function listCategoriesWithCounts(): Promise<{ cat: string; n: number }[]> {
  const { data } = await createServiceRoleClient().from('custom_products').select('cat').eq('is_hidden', false).gt('stock', 0).limit(3000);
  const m = new Map<string, number>();
  for (const r of data || []) m.set(String(r.cat || 'অন্যান্য'), (m.get(String(r.cat || 'অন্যান্য')) || 0) + 1);
  return Array.from(m, ([cat, n]) => ({ cat, n })).sort((a, b) => b.n - a.n).slice(0, 20);
}

export function factsForPrompt(p: ProductFacts): string {
  const lines = [
    `নাম: ${p.nameBn}${p.name && p.name !== p.nameBn ? ` (${p.name})` : ''}`,
    `দাম: ${p.price} টাকা${p.old > p.price ? `, আগের দাম ${p.old} টাকা` : ''}`,
    `ক্যাটাগরি: ${p.cat}`,
    p.brand ? `ব্র্যান্ড: ${p.brand}` : '',
    p.warranty ? `ওয়ারেন্টি: ${p.warranty}` : 'ওয়ারেন্টি: তথ্য নেই (উল্লেখ করা যাবে না)',
    p.features.length ? `ফিচার: ${p.features.join(' | ')}` : '',
    Object.keys(p.specs).length ? `স্পেক: ${Object.entries(p.specs).slice(0, 12).map(([k, v]) => `${k}: ${v}`).join('; ')}` : '',
    p.desc ? `বিবরণ: ${p.desc}` : '',
  ];
  return lines.filter(Boolean).join('\n');
}
