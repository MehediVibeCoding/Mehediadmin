'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth-guard';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { sanitizeInput, sanitizeInputArray } from '@/lib/security';
import { guessCategory, parseUddoogDescription, UDDOOG_DEFAULT_WARRANTY } from '@/lib/uddoogContent';
import { getCategories } from '@/app/actions/categories';
import { computeSitePrice } from '@/lib/uddoogPricing';
import {
  fetchUddoogProducts,
  isUddoogConfigured,
  resolveUddoogAssetUrl,
} from '@/lib/uddoog';
import {
  applyStockSyncCore,
  buildMatchSuggestions,
  effectiveStock,
  getStockBuffer,
  getUddoogSetting,
  logFailedRun,
  refreshCatalogCore,
  setUddoogSetting,
  type CatalogRefreshSummary,
  type MatchSuggestion,
  type StockSyncSummary,
} from '@/lib/uddoogSync';

const CATALOG = 'uddoog_catalog';
const LINKS = 'uddoog_product_links';
const SORT_ORDER_GAP = 1000;

export interface ActionResult<T = undefined> {
  ok: boolean;
  message?: string;
  data?: T;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : 'অজানা ত্রুটি';
}

// ══════════════ ওভারভিউ ══════════════
export interface UddoogOverview {
  configured: boolean;
  buffer: number;
  ordersEnabled: boolean;
  catalogTotal: number;
  catalogRemoved: number;
  linked: number;
  importable: number;
  localUnlinked: number;
  lastStockSync: { at: string; changed: number; linked: number } | null;
  lastRun: { kind: string; ok: boolean; at: string; summary: Record<string, unknown> } | null;
}

export async function getUddoogOverview(): Promise<UddoogOverview> {
  await requireAdmin();
  const supabase = createServiceRoleClient();
  const [cats, links, locals, buffer, ordersEnabled, lastStockSync, runRes] = await Promise.all([
    fetchAllRows<{ uddoog_product_id: string; removed: boolean }>(supabase, CATALOG, 'uddoog_product_id, removed', 'uddoog_product_id', true),
    fetchAllRows<{ local_product_id: number; uddoog_product_id: string }>(supabase, LINKS, 'local_product_id, uddoog_product_id', 'created_at', true),
    fetchAllRows<{ id: number }>(supabase, 'custom_products', 'id', 'id', true),
    getStockBuffer(),
    getUddoogSetting<boolean>('orders_enabled', false),
    getUddoogSetting<{ at: string; changed: number; linked: number } | null>('last_stock_sync', null),
    supabase.from('uddoog_sync_runs').select('kind, ok, summary, created_at').order('created_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const linkedUddoog = new Set(links.map((l) => l.uddoog_product_id));
  const importable = cats.filter((c) => !c.removed && !linkedUddoog.has(c.uddoog_product_id)).length;
  const run = runRes.data as { kind: string; ok: boolean; summary: Record<string, unknown>; created_at: string } | null;
  return {
    configured: isUddoogConfigured(),
    buffer,
    ordersEnabled: ordersEnabled === true,
    catalogTotal: cats.length,
    catalogRemoved: cats.filter((c) => c.removed).length,
    linked: links.length,
    importable,
    localUnlinked: Math.max(0, locals.length - links.length),
    lastStockSync,
    lastRun: run ? { kind: run.kind, ok: run.ok, at: run.created_at, summary: run.summary } : null,
  };
}

// ══════════════ সংযোগ পরীক্ষা (কিছুই সেভ করে না) ══════════════
export interface ConnectionReport {
  total: number;
  statusCounts: Record<string, number>;
  stockKnown: number;
  stockNull: number;
  stockZero: number;
  stockMin: number | null;
  stockMax: number | null;
  distinctStockValues: number;
  topStockValues: { value: number; count: number }[];
  fieldNames: string[];
  sample: Record<string, unknown> | null;
}

export async function uddoogTestConnection(): Promise<ActionResult<ConnectionReport>> {
  await requireAdmin();
  try {
    const products = await fetchUddoogProducts();
    const statusCounts: Record<string, number> = {};
    const freq = new Map<number, number>();
    let stockNull = 0;
    let stockZero = 0;
    let min: number | null = null;
    let max: number | null = null;
    for (const p of products) {
      statusCounts[p.status] = (statusCounts[p.status] || 0) + 1;
      if (p.stock === null) {
        stockNull++;
        continue;
      }
      if (p.stock === 0) stockZero++;
      freq.set(p.stock, (freq.get(p.stock) || 0) + 1);
      min = min === null ? p.stock : Math.min(min, p.stock);
      max = max === null ? p.stock : Math.max(max, p.stock);
    }
    const top = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([value, count]) => ({ value, count }));
    let sample: Record<string, unknown> | null = null;
    if (products[0]) {
      sample = { ...products[0].raw };
      if (typeof sample.description === 'string' && sample.description.length > 160) {
        sample.description = (sample.description as string).slice(0, 160) + '…';
      }
    }
    return {
      ok: true,
      data: {
        total: products.length,
        statusCounts,
        stockKnown: products.length - stockNull,
        stockNull,
        stockZero,
        stockMin: min,
        stockMax: max,
        distinctStockValues: freq.size,
        topStockValues: top,
        fieldNames: products[0] ? Object.keys(products[0].raw) : [],
        sample,
      },
    };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

// ══════════════ ক্যাটালগ রিফ্রেশ / স্টক সিঙ্ক ══════════════
export async function refreshUddoogCatalog(): Promise<ActionResult<CatalogRefreshSummary>> {
  await requireAdmin();
  try {
    const data = await refreshCatalogCore();
    revalidatePath('/uddoog');
    return { ok: true, data };
  } catch (e) {
    await logFailedRun('catalog', errMsg(e));
    return { ok: false, message: errMsg(e) };
  }
}

export async function runUddoogStockSync(): Promise<ActionResult<StockSyncSummary>> {
  await requireAdmin();
  try {
    const data = await applyStockSyncCore();
    revalidatePath('/uddoog');
    return { ok: true, data };
  } catch (e) {
    await logFailedRun('stock', errMsg(e));
    return { ok: false, message: errMsg(e) };
  }
}

export async function saveUddoogStockBuffer(value: number): Promise<ActionResult> {
  await requireAdmin();
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 0 || n > 50) return { ok: false, message: 'বাফার ০ থেকে ৫০-এর মধ্যে দিন' };
  try {
    await setUddoogSetting('stock_buffer', n);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

// ══════════════ মেলান ══════════════
const DISMISSED_KEY = 'match_dismissed';

export async function getUddoogMatchSuggestions(): Promise<ActionResult<(MatchSuggestion & { dismissed: boolean })[]>> {
  await requireAdmin();
  try {
    const [list, dismissed] = await Promise.all([buildMatchSuggestions(), getUddoogSetting<number[]>(DISMISSED_KEY, [])]);
    const out = new Set(dismissed.map(Number));
    return { ok: true, data: list.map((s) => ({ ...s, dismissed: out.has(s.local.id) })) };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

export interface CatalogHit {
  uddoogProductId: string;
  name: string;
  thumbnail: string | null;
  sellingPrice: number | null;
  stock: number | null;
}

export async function searchUddoogCatalog(query: string): Promise<ActionResult<CatalogHit[]>> {
  await requireAdmin();
  const q = String(query || '').trim().toLowerCase().slice(0, 60);
  if (q.length < 2) return { ok: true, data: [] };
  try {
    const supabase = createServiceRoleClient();
    const [cats, links] = await Promise.all([
      fetchAllRows<{ uddoog_product_id: string; name: string; thumbnail: string | null; selling_price: number | null; stock: number | null; removed: boolean }>(
        supabase, CATALOG, 'uddoog_product_id, name, thumbnail, selling_price, stock, removed', 'uddoog_product_id', true),
      fetchAllRows<{ uddoog_product_id: string }>(supabase, LINKS, 'uddoog_product_id', 'created_at', true),
    ]);
    const linked = new Set(links.map((l) => l.uddoog_product_id));
    const words = q.split(/\s+/).filter(Boolean);
    const hits = cats
      .filter((c) => !c.removed && !linked.has(c.uddoog_product_id))
      .filter((c) => {
        const n = (c.name || '').toLowerCase();
        return words.every((w) => n.includes(w));
      })
      .slice(0, 8)
      .map((c) => ({
        uddoogProductId: c.uddoog_product_id,
        name: c.name,
        thumbnail: resolveUddoogAssetUrl(c.thumbnail),
        sellingPrice: c.selling_price === null ? null : Number(c.selling_price),
        stock: c.stock,
      }));
    return { ok: true, data: hits };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

/** জোড়ার তালিকা থেকে সরানো বা ফিরিয়ে আনা। প্রোডাক্ট নিজে মোছে না। */
export async function setUddoogMatchDismissed(localId: number, dismissed: boolean): Promise<ActionResult> {
  await requireAdmin();
  if (!Number.isInteger(localId) || localId <= 0) return { ok: false, message: 'ভুল ইনপুট' };
  try {
    const list = new Set((await getUddoogSetting<number[]>(DISMISSED_KEY, [])).map(Number));
    if (dismissed) list.add(localId);
    else list.delete(localId);
    await setUddoogSetting(DISMISSED_KEY, Array.from(list));
    return { ok: true };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

export async function linkLocalToUddoog(localId: number, uddoogProductId: string): Promise<ActionResult> {
  await requireAdmin();
  if (!Number.isInteger(localId) || localId <= 0 || !uddoogProductId) return { ok: false, message: 'ভুল ইনপুট' };
  try {
    const supabase = createServiceRoleClient();
    const [{ data: local }, { data: cat }] = await Promise.all([
      supabase.from('custom_products').select('id').eq('id', localId).maybeSingle(),
      supabase.from(CATALOG).select('uddoog_product_id').eq('uddoog_product_id', uddoogProductId).maybeSingle(),
    ]);
    if (!local) return { ok: false, message: 'আপনার প্রোডাক্ট খুঁজে পাওয়া যায়নি' };
    if (!cat) return { ok: false, message: 'Uddoog প্রোডাক্ট খুঁজে পাওয়া যায়নি' };
    const { error } = await supabase.from(LINKS).insert({
      local_product_id: localId,
      uddoog_product_id: uddoogProductId,
      origin: 'matched',
    });
    if (error) {
      return { ok: false, message: /duplicate|unique/i.test(error.message) ? 'এই প্রোডাক্ট আগেই জোড়া আছে' : error.message };
    }
    revalidatePath('/uddoog');
    return { ok: true };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

export async function unlinkLocalFromUddoog(localId: number): Promise<ActionResult> {
  await requireAdmin();
  if (!Number.isInteger(localId) || localId <= 0) return { ok: false, message: 'ভুল ইনপুট' };
  const supabase = createServiceRoleClient();
  const { error } = await supabase.from(LINKS).delete().eq('local_product_id', localId);
  if (error) return { ok: false, message: error.message };
  revalidatePath('/uddoog');
  return { ok: true };
}

export async function setUddoogStockSync(localId: number, enabled: boolean): Promise<ActionResult> {
  await requireAdmin();
  if (!Number.isInteger(localId) || localId <= 0) return { ok: false, message: 'ভুল ইনপুট' };
  const supabase = createServiceRoleClient();
  const { error } = await supabase.from(LINKS).update({ stock_sync: enabled === true }).eq('local_product_id', localId);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

// ══════════════ জোড়া প্রোডাক্টের তালিকা ══════════════
export interface LinkedRow {
  localId: number;
  localName: string;
  localStock: number;
  uddoogName: string;
  uddoogStock: number | null;
  shouldShow: number | null;
  status: string;
  removed: boolean;
  stockSync: boolean;
  origin: string;
}

export async function listUddoogLinked(): Promise<ActionResult<LinkedRow[]>> {
  await requireAdmin();
  try {
    const supabase = createServiceRoleClient();
    const buffer = await getStockBuffer();
    const [links, cats, locals] = await Promise.all([
      fetchAllRows<{ local_product_id: number; uddoog_product_id: string; stock_sync: boolean; origin: string }>(
        supabase, LINKS, 'local_product_id, uddoog_product_id, stock_sync, origin', 'created_at', true),
      fetchAllRows<{ uddoog_product_id: string; name: string; stock: number | null; status: string | null; removed: boolean }>(
        supabase, CATALOG, 'uddoog_product_id, name, stock, status, removed', 'uddoog_product_id', true),
      fetchAllRows<{ id: number; name: string; stock: number | null }>(supabase, 'custom_products', 'id, name, stock', 'id', true),
    ]);
    const catMap = new Map(cats.map((c) => [c.uddoog_product_id, c]));
    const localMap = new Map(locals.map((l) => [Number(l.id), l]));
    const rows: LinkedRow[] = [];
    for (const l of links) {
      const c = catMap.get(l.uddoog_product_id);
      const loc = localMap.get(Number(l.local_product_id));
      if (!c || !loc) continue;
      rows.push({
        localId: Number(l.local_product_id),
        localName: String(loc.name ?? ''),
        localStock: loc.stock === null ? 0 : Number(loc.stock),
        uddoogName: c.name,
        uddoogStock: c.stock,
        shouldShow: effectiveStock(c, buffer),
        status: c.status || '',
        removed: c.removed,
        stockSync: l.stock_sync,
        origin: l.origin,
      });
    }
    return { ok: true, data: rows };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

// ══════════════ ইমপোর্ট ══════════════
export interface ImportableRow {
  uddoogProductId: string;
  name: string;
  thumbnail: string | null;
  sellingPrice: number | null;
  basePrice: number | null;
  stock: number | null;
  brand: string | null;
  status: string;
  /** ইমপোর্টে সাইটে যে দাম বসবে (নিয়ম: lib/uddoogPricing.ts) */
  sitePrice: number | null;
  /** ইমপোর্টে যে লাভ বসবে */
  unitProfit: number | null;
  priceMode: string | null;
}

export async function listUddoogImportable(params: { search?: string; page?: number; pageSize?: number }): Promise<ActionResult<{ rows: ImportableRow[]; total: number; allIds: string[]; profit: number }>> {
  await requireAdmin();
  try {
    const supabase = createServiceRoleClient();
    const [cats, links, profitSetting] = await Promise.all([
      fetchAllRows<{ uddoog_product_id: string; name: string; thumbnail: string | null; selling_price: number | null; base_price: number | null; min_price: number | null; max_price: number | null; stock: number | null; brand: string | null; status: string | null; removed: boolean }>(
        supabase, CATALOG, 'uddoog_product_id, name, thumbnail, selling_price, base_price, min_price, max_price, stock, brand, status, removed', 'uddoog_product_id', true),
      fetchAllRows<{ uddoog_product_id: string }>(supabase, LINKS, 'uddoog_product_id', 'created_at', true),
      getUddoogSetting<number>('import_profit', 200),
    ]);
    const profit = Number.isFinite(Number(profitSetting)) && Number(profitSetting) >= 0 ? Number(profitSetting) : 200;
    const linked = new Set(links.map((l) => l.uddoog_product_id));
    const q = String(params.search || '').trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    const filtered = cats.filter((c) => {
      if (c.removed || linked.has(c.uddoog_product_id)) return false;
      if (!words.length) return true;
      const n = (c.name || '').toLowerCase();
      return words.every((w) => n.includes(w));
    });
    const pageSize = Math.min(Math.max(1, Math.floor(Number(params.pageSize)) || 30), 100);
    const page = Math.max(1, Math.floor(Number(params.page)) || 1);
    const slice = filtered.slice((page - 1) * pageSize, page * pageSize);
    return {
      ok: true,
      data: {
        total: filtered.length,
        allIds: filtered.map((c) => c.uddoog_product_id),
        profit,
        rows: slice.map((c) => {
          const pr = computeSitePrice({
            basePrice: c.base_price === null ? null : Number(c.base_price),
            minPrice: c.min_price === null ? null : Number(c.min_price),
            maxPrice: c.max_price === null ? null : Number(c.max_price),
            sellingPrice: c.selling_price === null ? null : Number(c.selling_price),
            profit,
          });
          return {
            uddoogProductId: c.uddoog_product_id,
            name: c.name,
            thumbnail: resolveUddoogAssetUrl(c.thumbnail),
            sellingPrice: c.selling_price === null ? null : Number(c.selling_price),
            basePrice: c.base_price === null ? null : Number(c.base_price),
            stock: c.stock,
            brand: c.brand,
            status: c.status || '',
            sitePrice: pr ? pr.price : null,
            unitProfit: pr ? pr.unitProfit : null,
            priceMode: pr ? pr.mode : null,
          };
        }),
      },
    };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

export interface QueueResult { queued: number; skipped: { name: string; reason: string }[] }

/**
 * Uddoog তালিকা থেকে বাছাই → সরাসরি AI লেখার লাইনে। প্রোডাক্টের সারি লুকানো অবস্থায় তৈরি হয়:
 * অনুমোদন দিয়ে প্রকাশ না করা পর্যন্ত সাইট, সার্চ, সাইটম্যাপ বা মূল প্রোডাক্ট তালিকায় আসে না।
 * ছবি এখানে আনা হয় না (লেখার সময় আসে), তাই বাছাই সাথে সাথে শেষ হয়।
 */
export async function queueUddoogProducts(uddoogIds: string[], categoryId: string): Promise<ActionResult<QueueResult>> {
  await requireAdmin();
  const ids = Array.from(new Set((uddoogIds || []).filter((x) => typeof x === 'string' && x))).slice(0, 25);
  if (!ids.length) return { ok: false, message: 'কিছু বাছাই করা হয়নি' };
  try {
    const supabase = createServiceRoleClient();
    const categories = await getCategories();
    const autoCat = categoryId === 'auto';
    const defaultCat = categories.find((c) => c.id !== 'all')?.id || 'rgb';
    if (!autoCat && !categories.find((c) => c.id === categoryId)) return { ok: false, message: 'ক্যাটাগরি বাছাই করুন' };

    const [{ data: cats, error: catErr }, { data: links }, profitSetting, buffer, { data: maxRow }] = await Promise.all([
      supabase.from(CATALOG).select('*').in('uddoog_product_id', ids),
      supabase.from(LINKS).select('uddoog_product_id').in('uddoog_product_id', ids),
      getUddoogSetting<number>('import_profit', 200),
      getStockBuffer(),
      supabase.from('custom_products').select('sort_order').order('sort_order', { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (catErr) return { ok: false, message: catErr.message };
    const linked = new Set((links || []).map((l) => l.uddoog_product_id as string));
    let sort = Number(maxRow?.sort_order) || 0;
    const out: QueueResult = { queued: 0, skipped: [] };

    for (const id of ids) {
      const cat = (cats || []).find((c) => c.uddoog_product_id === id);
      const name = sanitizeInput(String(cat?.name || '')).trim();
      const skip = (reason: string) => out.skipped.push({ name: name || id, reason });
      if (!cat || cat.removed || !name) { skip('Uddoog তালিকায় নেই'); continue; }
      if (linked.has(id)) { skip('আগেই নেওয়া হয়েছে'); continue; }
      const category = autoCat ? (guessCategory(name, categories.map((c) => c.id)) || defaultCat) : categoryId;
      const escaped = name.toLowerCase().replace(/[%_]/g, (m) => '\\' + m);
      const { data: dup } = await supabase.from('custom_products').select('id').ilike('name', escaped).limit(1);
      if (dup && dup.length) { skip('একই নামের প্রোডাক্ট আছে, "জোড়া" অংশে জুড়ে দিন'); continue; }
      const price = computeSitePrice({
        basePrice: cat.base_price === null ? null : Number(cat.base_price),
        minPrice: cat.min_price === null ? null : Number(cat.min_price),
        maxPrice: cat.max_price === null ? null : Number(cat.max_price),
        sellingPrice: cat.selling_price === null ? null : Number(cat.selling_price),
        profit: Number(profitSetting),
      });
      if (!price) { skip('Uddoog-এ দাম নেই'); continue; }

      const stock = effectiveStock({ stock: cat.stock, status: cat.status, removed: false }, buffer) ?? 0;
      const content = parseUddoogDescription(String(cat.description || ''));
      sort += SORT_ORDER_GAP;
      const { data: created, error } = await supabase
        .from('custom_products')
        .insert([{
          is_hidden: true,
          name,
          name_bn: '',
          price: price.price,
          old: price.price,
          cat: category,
          cats: [category],
          stock,
          warranty: UDDOOG_DEFAULT_WARRANTY,
          imgs: ['📦'],
          img_alts: [],
          specs: Object.fromEntries(Object.entries(content.specs).map(([k, v]) => [sanitizeInput(k), sanitizeInput(v)])),
          desc_text: sanitizeInput(content.desc),
          features: sanitizeInputArray(content.features),
          quick_specs_text: sanitizeInput(content.quickSpecs) || null,
          packaging_content: sanitizeInput(content.packaging) || null,
          badge: '',
          rating: 4.5,
          faqs: [],
          power_info: null,
          info_boxes: [],
          brand: cat.brand ? sanitizeInput(String(cat.brand)) : null,
          sort_order: sort,
        }])
        .select('id')
        .single();
      if (error || !created) { skip(error?.message || 'সেভ ব্যর্থ'); continue; }

      await supabase.from('product_costs').upsert({ product_id: created.id, unit_profit: price.unitProfit }, { onConflict: 'product_id' });
      const { error: linkErr } = await supabase.from(LINKS).insert({
        local_product_id: created.id,
        uddoog_product_id: id,
        origin: 'imported',
        last_uddoog_stock: cat.stock,
        last_site_stock: stock,
        last_synced_at: new Date().toISOString(),
      });
      const { error: jobErr } = linkErr
        ? { error: linkErr }
        : await supabase.from('uddoog_ai_jobs').upsert({ product_id: created.id, status: 'queued' }, { onConflict: 'product_id' });
      if (jobErr) {
        await supabase.from(LINKS).delete().eq('local_product_id', created.id);
        await supabase.from('custom_products').delete().eq('id', created.id);
        skip('লাইনে নেওয়া যায়নি: ' + jobErr.message);
        continue;
      }
      out.queued++;
    }
    revalidatePath('/uddoog');
    return { ok: true, data: out };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

export async function getUddoogCategoryOptions(): Promise<{ id: string; name: string }[]> {
  await requireAdmin();
  const cats = await getCategories();
  return cats.map((c) => ({ id: c.id, name: c.name }));
}
