// Uddoog ↔ Vangcur সিঙ্কের ডাটাবেজ-দিকের লজিক (ক্যাটালগ রিফ্রেশ, স্টক সিঙ্ক, মিলানোর পরামর্শ)।
// 'use server' নয় — তাই সার্ভার অ্যাকশন (app/actions/uddoog.ts) ও ক্রন রুট (app/api/cron/...)
// দুটোই এটা ডাকতে পারে। auth চেক ডাকনেওয়ালার দায়িত্ব।

import { after } from 'next/server';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { revalidateVangcurCatalog } from '@/lib/revalidateVangcurCatalog';
import { invalidateProductsData } from '@/lib/adminCache';
import { sendRestockSignal } from '@/lib/hubBridge';
import { fetchUddoogProducts, resolveUddoogAssetUrl, type UddoogProduct } from '@/lib/uddoog';

const CATALOG = 'uddoog_catalog';
const LINKS = 'uddoog_product_links';
const SETTINGS = 'uddoog_settings';
const RUNS = 'uddoog_sync_runs';

// ─────────── সেটিংস ───────────
export async function getUddoogSetting<T>(key: string, fallback: T): Promise<T> {
  const supabase = createServiceRoleClient();
  const { data } = await supabase.from(SETTINGS).select('value').eq('key', key).maybeSingle();
  if (!data || data.value === null || data.value === undefined) return fallback;
  return data.value as T;
}

export async function setUddoogSetting(key: string, value: unknown): Promise<void> {
  const supabase = createServiceRoleClient();
  // value কলাম NOT NULL: null মানে "সেটিংটা মুছে ফেলা" (getUddoogSetting তখন ফলব্যাক দেয়)
  if (value === null || value === undefined) {
    const { error: delError } = await supabase.from(SETTINGS).delete().eq('key', key);
    if (delError) throw new Error('সেটিং সেভ ব্যর্থ: ' + delError.message);
    return;
  }
  const { error } = await supabase
    .from(SETTINGS)
    .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw new Error('সেটিং সেভ ব্যর্থ: ' + error.message);
}

export async function getStockBuffer(): Promise<number> {
  const v = await getUddoogSetting<number>('stock_buffer', 2);
  return Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 2;
}

async function logRun(kind: 'catalog' | 'stock', ok: boolean, summary: Record<string, unknown>): Promise<void> {
  const supabase = createServiceRoleClient();
  await supabase.from(RUNS).insert({ kind, ok, summary });
  // ৩০ দিনের পুরনো লগ মুছে ফেলা (টেবিল ছোট রাখতে)
  if (Math.random() < 0.05) {
    const cutoff = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
    await supabase.from(RUNS).delete().lt('created_at', cutoff);
  }
}

export async function logFailedRun(kind: 'catalog' | 'stock', message: string): Promise<void> {
  try {
    await logRun(kind, false, { error: message });
  } catch {
    // লগ ব্যর্থ হলেও মূল ত্রুটি চাপা দেওয়া যাবে না
  }
}

// ─────────── স্টক হিসাব ───────────
export interface StockSource {
  stock: number | null;
  status: string | null;
  removed: boolean;
}

/**
 * সাইটে দেখানোর স্টক = Uddoog স্টক − সেফটি বাফার (০-এর নিচে নামে না)।
 * Uddoog-এ প্রোডাক্ট inactive বা তালিকা থেকে বাদ হলে ০। স্টক অজানা (null) হলে null — তখন কিছু ছোঁয়া হয় না।
 */
export function effectiveStock(src: StockSource, buffer: number): number | null {
  if (src.removed) return 0;
  if (src.status && src.status !== 'active') return 0;
  if (src.stock === null) return null;
  return Math.max(0, Math.floor(src.stock) - buffer);
}

// ─────────── ক্যাটালগ রিফ্রেশ ───────────
export interface CatalogRefreshSummary {
  fetched: number;
  added: number;
  removed: number;
  restored: number;
}

interface CatalogIdRow {
  uddoog_product_id: string;
  removed: boolean;
}

export async function refreshCatalogCore(preFetched?: UddoogProduct[]): Promise<CatalogRefreshSummary> {
  const products = preFetched ?? (await fetchUddoogProducts());
  const supabase = createServiceRoleClient();

  const existing = await fetchAllRows<CatalogIdRow>(supabase, CATALOG, 'uddoog_product_id, removed', 'uddoog_product_id', true);
  const existingMap = new Map(existing.map((r) => [r.uddoog_product_id, r.removed]));
  const activeBefore = existing.filter((r) => !r.removed).length;

  // 🛡️ নিরাপত্তা: ভুল/খালি রেসপন্সে পুরো ক্যাটালগ "বাদ" বা স্টক ০ হয়ে যেন না যায়
  if (products.length === 0 && activeBefore > 0) {
    throw new Error('Uddoog খালি তালিকা পাঠিয়েছে — নিরাপত্তার জন্য সিঙ্ক বাতিল করা হলো');
  }
  const fetchedIds = new Set(products.map((p) => p.uddoogProductId));
  const missing = existing.filter((r) => !r.removed && !fetchedIds.has(r.uddoog_product_id));
  if (activeBefore >= 10 && missing.length > activeBefore * 0.5) {
    throw new Error(
      `Uddoog-এর তালিকা থেকে একসাথে ${missing.length}টা প্রোডাক্ট উধাও দেখাচ্ছে — সন্দেহজনক, তাই সিঙ্ক বাতিল করা হলো`
    );
  }

  const nowIso = new Date().toISOString();
  const rows = products.map((p) => ({
    uddoog_product_id: p.uddoogProductId,
    listing_id: p.listingId,
    sku: p.sku,
    name: p.name,
    description: p.description,
    thumbnail: p.thumbnail,
    gallery: p.gallery,
    stock: p.stock !== null ? Math.floor(p.stock) : null,
    base_price: p.basePrice,
    min_price: p.minPrice,
    max_price: p.maxPrice,
    selling_price: p.sellingPrice,
    brand: p.brand,
    status: p.status,
    uddoog_updated_at: p.updatedAt,
    raw: p.raw,
    removed: false,
    last_seen_at: nowIso,
  }));

  for (let i = 0; i < rows.length; i += 100) {
    const { error } = await supabase.from(CATALOG).upsert(rows.slice(i, i + 100), { onConflict: 'uddoog_product_id' });
    if (error) throw new Error('ক্যাটালগ সেভ ব্যর্থ: ' + error.message);
  }

  if (missing.length) {
    const { error } = await supabase
      .from(CATALOG)
      .update({ removed: true })
      .in('uddoog_product_id', missing.map((m) => m.uddoog_product_id));
    if (error) throw new Error('ক্যাটালগ আপডেট ব্যর্থ: ' + error.message);
  }

  let added = 0;
  let restored = 0;
  for (const p of products) {
    if (!existingMap.has(p.uddoogProductId)) added++;
    else if (existingMap.get(p.uddoogProductId) === true) restored++;
  }
  const summary: CatalogRefreshSummary = { fetched: products.length, added, removed: missing.length, restored };
  await logRun('catalog', true, { ...summary });
  return summary;
}

// ─────────── স্টক সিঙ্ক ───────────
export interface StockSyncSummary {
  catalog: CatalogRefreshSummary;
  linked: number;
  changed: number;
  unchanged: number;
  skippedUnknown: number;
  skippedConflict: number;
  buffer: number;
}

interface LinkRow {
  local_product_id: number;
  uddoog_product_id: string;
  stock_sync: boolean;
  last_uddoog_stock: number | null;
}
interface CatalogStockRow {
  uddoog_product_id: string;
  stock: number | null;
  status: string | null;
  removed: boolean;
}
interface LocalStockRow {
  id: number;
  stock: number | null;
}

export async function applyStockSyncCore(): Promise<StockSyncSummary> {
  const products = await fetchUddoogProducts();
  const catalog = await refreshCatalogCore(products);
  const buffer = await getStockBuffer();
  const supabase = createServiceRoleClient();

  const [links, catRows, localRows] = await Promise.all([
    fetchAllRows<LinkRow>(supabase, LINKS, 'local_product_id, uddoog_product_id, stock_sync, last_uddoog_stock', 'created_at', true),
    fetchAllRows<CatalogStockRow>(supabase, CATALOG, 'uddoog_product_id, stock, status, removed', 'uddoog_product_id', true),
    fetchAllRows<LocalStockRow>(supabase, 'custom_products', 'id, stock', 'id', true),
  ]);
  const catMap = new Map(catRows.map((c) => [c.uddoog_product_id, c]));
  const localMap = new Map(localRows.map((l) => [Number(l.id), l.stock === null ? 0 : Number(l.stock)]));

  let changed = 0;
  let unchanged = 0;
  let skippedUnknown = 0;
  let skippedConflict = 0;
  const changes: { id: number; before: number; after: number }[] = [];
  const linkUpdates: { id: number; uddoogStock: number | null; siteStock: number }[] = [];
  const stockLogs: { product_id: number; change_qty: number; reason: string; changed_by: string }[] = [];

  const active = links.filter((l) => l.stock_sync);
  for (const link of active) {
    const cat = catMap.get(link.uddoog_product_id);
    const current = localMap.get(Number(link.local_product_id));
    if (!cat || current === undefined) continue;
    const target = effectiveStock(cat, buffer);
    if (target === null) {
      skippedUnknown++;
      continue;
    }
    if (target === current) {
      unchanged++;
      if (link.last_uddoog_stock !== cat.stock) {
        linkUpdates.push({ id: Number(link.local_product_id), uddoogStock: cat.stock, siteStock: current });
      }
      continue;
    }
    // অপটিমিস্টিক লক: মাঝখানে কোনো অর্ডারে স্টক বদলে গেলে এই রানে ছাড় — পরের রানে ঠিক হবে
    const { data: updated, error } = await supabase
      .from('custom_products')
      .update({ stock: target })
      .eq('id', link.local_product_id)
      .eq('stock', current)
      .select('id');
    if (error) throw new Error('স্টক আপডেট ব্যর্থ: ' + error.message);
    if (!updated || updated.length === 0) {
      skippedConflict++;
      continue;
    }
    stockLogs.push({ product_id: link.local_product_id, change_qty: target - current, reason: 'uddoog_sync', changed_by: 'uddoog-sync' });
    changed++;
    changes.push({ id: Number(link.local_product_id), before: current, after: target });
    linkUpdates.push({ id: Number(link.local_product_id), uddoogStock: cat.stock, siteStock: target });
  }

  for (let i = 0; i < stockLogs.length; i += 100) {
    await supabase.from('stock_logs').insert(stockLogs.slice(i, i + 100));
  }

  const nowIso = new Date().toISOString();
  for (let i = 0; i < linkUpdates.length; i += 10) {
    await Promise.all(
      linkUpdates.slice(i, i + 10).map((u) =>
        supabase
          .from(LINKS)
          .update({ last_uddoog_stock: u.uddoogStock, last_site_stock: u.siteStock, last_synced_at: nowIso })
          .eq('local_product_id', u.id)
      )
    );
  }

  if (changes.length) {
    invalidateProductsData();
    after(async () => {
      if (changes.length > 30) {
        await revalidateVangcurCatalog();
      } else {
        await revalidateVangcurCatalog(changes.map((c) => ({ productId: c.id, changeType: 'stock' as const })));
      }
      await Promise.allSettled(
        changes.filter((c) => c.before <= 0 && c.after > 0).map((c) => sendRestockSignal(c.id, c.after))
      );
    });
  }

  const summary: StockSyncSummary = {
    catalog,
    linked: active.length,
    changed,
    unchanged,
    skippedUnknown,
    skippedConflict,
    buffer,
  };
  await logRun('stock', true, { ...summary });
  await setUddoogSetting('last_stock_sync', { at: nowIso, changed, linked: active.length });
  return summary;
}

// ─────────── মিলানোর পরামর্শ (নাম মেলে না এমন পুরনো প্রোডাক্টের জন্য) ───────────
export interface MatchCandidate {
  uddoogProductId: string;
  name: string;
  thumbnail: string | null;
  sellingPrice: number | null;
  stock: number | null;
  score: number;
}
export interface MatchSuggestion {
  local: { id: number; name: string; price: number; img: string | null };
  candidates: MatchCandidate[];
}

const STOP = new Set(['the', 'for', 'and', 'with', 'new', 'pro', 'of', 'in', 'to', 'a', 'pcs', 'pc']);

function tokenWeights(name: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of name.toLowerCase().split(/[^a-z0-9]+/)) {
    if (t.length < 2 || STOP.has(t)) continue;
    m.set(t, /\d/.test(t) ? 2 : 1);
  }
  return m;
}

function diceScore(a: Map<string, number>, b: Map<string, number>): number {
  let inter = 0;
  let sumA = 0;
  let sumB = 0;
  a.forEach((w) => (sumA += w));
  b.forEach((w) => (sumB += w));
  a.forEach((w, t) => {
    if (b.has(t)) inter += w;
  });
  if (sumA + sumB === 0) return 0;
  return (2 * inter) / (sumA + sumB);
}

interface MatchLocalRow {
  id: number;
  name: string;
  price: number;
  imgs: unknown;
}
interface MatchCatalogRow {
  uddoog_product_id: string;
  name: string;
  thumbnail: string | null;
  selling_price: number | null;
  stock: number | null;
  removed: boolean;
}

export async function buildMatchSuggestions(): Promise<MatchSuggestion[]> {
  const supabase = createServiceRoleClient();
  const [links, locals, cats] = await Promise.all([
    fetchAllRows<{ local_product_id: number; uddoog_product_id: string }>(supabase, LINKS, 'local_product_id, uddoog_product_id', 'created_at', true),
    fetchAllRows<MatchLocalRow>(supabase, 'custom_products', 'id, name, price, imgs', 'id', true),
    fetchAllRows<MatchCatalogRow>(supabase, CATALOG, 'uddoog_product_id, name, thumbnail, selling_price, stock, removed', 'uddoog_product_id', true),
  ]);
  const linkedLocal = new Set(links.map((l) => Number(l.local_product_id)));
  const linkedUddoog = new Set(links.map((l) => l.uddoog_product_id));
  const pool = cats
    .filter((c) => !c.removed && !linkedUddoog.has(c.uddoog_product_id))
    .map((c) => ({ c, tokens: tokenWeights(c.name) }));

  const out: MatchSuggestion[] = [];
  for (const l of locals) {
    if (linkedLocal.has(Number(l.id))) continue;
    const lt = tokenWeights(l.name);
    const price = Number(l.price) || 0;
    const scored: MatchCandidate[] = [];
    for (const { c, tokens } of pool) {
      let score = diceScore(lt, tokens);
      const sp = Number(c.selling_price) || 0;
      if (price > 0 && sp > 0 && Math.abs(sp - price) / price <= 0.2) score += 0.1;
      if (score >= 0.2) {
        scored.push({
          uddoogProductId: c.uddoog_product_id,
          name: c.name,
          thumbnail: resolveUddoogAssetUrl(c.thumbnail),
          sellingPrice: c.selling_price === null ? null : Number(c.selling_price),
          stock: c.stock,
          score: Math.round(score * 100) / 100,
        });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    const imgs = Array.isArray(l.imgs) ? (l.imgs as unknown[]) : [];
    const first = typeof imgs[0] === 'string' && (imgs[0] as string).startsWith('http') ? (imgs[0] as string) : null;
    out.push({
      local: { id: Number(l.id), name: String(l.name ?? ''), price, img: first },
      candidates: scored.slice(0, 3),
    });
  }
  // যাদের ভালো মিল আছে তারা আগে
  out.sort((a, b) => (b.candidates[0]?.score ?? 0) - (a.candidates[0]?.score ?? 0));
  return out;
}
