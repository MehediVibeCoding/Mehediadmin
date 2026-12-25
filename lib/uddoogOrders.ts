// অর্ডার → Uddoog পাঠানো, স্ট্যাটাস মেলানো, ম্যানুয়াল রেফারেন্স।
// 'use server' নয় — সার্ভার অ্যাকশন ও orders.ts-এর কনফার্ম-হুক দুটোই ডাকতে পারে। auth চেক ডাকনেওয়ালার দায়িত্ব।
//
// 🛡️ মূল নিয়ম:
//  • সুইচ (orders_enabled) বন্ধ থাকলে কিছুই Uddoog-এ যায় না।
//  • একটা অর্ডারের জন্য সর্বোচ্চ একবারই পাঠানো হয় (uddoog_order_links.order_id প্রাইমারি কী = লক)।
//  • উত্তর না পেলে (টাইমআউট/৫xx) অর্ডার "অনিশ্চিত" — নিজে নিজে আবার পাঠানো হয় না, আপনি Uddoog প্যানেলে দেখে নম্বর বসাবেন।
//  • শুধু Uddoog-জোড়া আইটেম যায়; আপনার নিজের আইটেম যায় না।

import { createServiceRoleClient } from '@/lib/supabase/server';
import { getUddoogSetting } from '@/lib/uddoogSync';
import {
  createUddoogOrder,
  fetchUddoogOrder,
  UddoogRequestError,
  type UddoogOrderPayload,
} from '@/lib/uddoog';

const LINKS = 'uddoog_product_links';
const CATALOG = 'uddoog_catalog';
const OLINKS = 'uddoog_order_links';

export async function isUddoogOrdersEnabled(): Promise<boolean> {
  return (await getUddoogSetting<boolean>('orders_enabled', false)) === true;
}

interface OrderRow {
  id: string;
  order_num: string | null;
  status: string | null;
  customer_name: string;
  customer_phone: string;
  customer_district: string | null;
  customer_address: string | null;
  customer_email: string | null;
  items: unknown;
  total: number | null;
  advance_paid: number | null;
  delivery_ref: string | null;
}

interface RawItem {
  id: number;
  qty: number;
  price: number;
  name: string;
}

function parseItems(v: unknown): RawItem[] {
  if (!Array.isArray(v)) return [];
  const out: RawItem[] = [];
  for (const it of v) {
    if (!it || typeof it !== 'object') continue;
    const r = it as Record<string, unknown>;
    const id = Number(r.id);
    const qty = Math.floor(Number(r.qty ?? r.quantity ?? 1));
    if (!Number.isFinite(id) || !(qty > 0)) continue;
    out.push({ id, qty, price: Number(r.price) || 0, name: String(r.name ?? '') });
  }
  return out;
}

export interface PreparedOrder {
  payload: UddoogOrderPayload;
  sentItems: { name: string; qty: number }[];
  skippedItems: { name: string; qty: number }[];
}

/** অর্ডার থেকে Uddoog পেলোড বানায়। সমস্যা থাকলে বাংলা বার্তাসহ error ছুঁড়ে। */
export async function prepareUddoogPayload(order: OrderRow): Promise<PreparedOrder> {
  const supabase = createServiceRoleClient();
  const items = parseItems(order.items);
  if (!items.length) throw new Error('অর্ডারে কোনো আইটেম নেই');

  const ids = items.map((i) => i.id);
  const { data: links, error: lerr } = await supabase
    .from(LINKS)
    .select('local_product_id, uddoog_product_id')
    .in('local_product_id', ids);
  if (lerr) throw new Error('লিংক পড়া ব্যর্থ: ' + lerr.message);
  const linkMap = new Map<number, string>((links || []).map((l) => [Number(l.local_product_id), String(l.uddoog_product_id)]));

  const uddoogIds = Array.from(new Set(linkMap.values()));
  const { data: cats } = uddoogIds.length
    ? await supabase.from(CATALOG).select('uddoog_product_id, min_price, max_price, name, status, removed').in('uddoog_product_id', uddoogIds)
    : { data: [] as Record<string, unknown>[] };
  const catMap = new Map<string, Record<string, unknown>>((cats || []).map((c) => [String(c.uddoog_product_id), c]));

  const sent: { product_id: string; quantity: number; price?: number }[] = [];
  const sentItems: { name: string; qty: number }[] = [];
  const skippedItems: { name: string; qty: number }[] = [];
  for (const it of items) {
    const uid = linkMap.get(it.id);
    if (!uid) {
      skippedItems.push({ name: it.name, qty: it.qty });
      continue;
    }
    const cat = catMap.get(uid);
    if (cat && (cat.removed === true || (typeof cat.status === 'string' && cat.status !== 'active'))) {
      throw new Error(`"${it.name}" এখন Uddoog-এ বিক্রির জন্য সক্রিয় নেই`);
    }
    const min = cat && cat.min_price !== null && cat.min_price !== undefined ? Number(cat.min_price) : null;
    const max = cat && cat.max_price !== null && cat.max_price !== undefined ? Number(cat.max_price) : null;
    const price: number | undefined = it.price > 0 ? it.price : undefined;
    if (price !== undefined && ((min !== null && min > 0 && price < min) || (max !== null && max > 0 && price > max))) {
      throw new Error(`"${it.name}"-এর দাম ৳${price}, কিন্তু Uddoog-এ অনুমোদিত সীমা ৳${min ?? '?'}–৳${max ?? '?'} — আগে দাম ঠিক করুন`);
    }
    sent.push({ product_id: uid, quantity: it.qty, price });
    sentItems.push({ name: it.name, qty: it.qty });
  }
  if (!sent.length) throw new Error('এই অর্ডারে Uddoog-জোড়া কোনো আইটেম নেই');

  const advance = Number(order.advance_paid) || 0;
  const total = Number(order.total) || 0;
  const noteParts = [`Vangcur অর্ডার ${order.order_num ?? order.id}`];
  if (advance > 0) noteParts.push(`কাস্টমার অ্যাডভান্স ৳${advance} আগেই দিয়েছে (বাকি ৳${Math.max(0, total - advance)} COD)`);
  if (skippedItems.length) noteParts.push('মিশ্র অর্ডার — শুধু Uddoog আইটেম পাঠানো হয়েছে');

  const statusValue = await getUddoogSetting<string | null>('order_status_value', null);

  const payload: UddoogOrderPayload = {
    customer: {
      name: order.customer_name,
      mobile: order.customer_phone,
      ...(order.customer_email ? { email: order.customer_email } : {}),
      ...(order.customer_address ? { address: order.customer_address } : {}),
      ...(order.customer_district ? { city: order.customer_district } : {}),
    },
    items: sent,
    payment_status: 'due',
    external_ref: order.order_num ?? order.id,
    note: noteParts.join(' | ').slice(0, 500),
    ...(statusValue ? { status: statusValue } : {}),
  };
  return { payload, sentItems, skippedItems };
}

export type PushOutcome =
  | { kind: 'sent'; orderNo: string }
  | { kind: 'already'; orderNo: string | null; state: string }
  | { kind: 'disabled' }
  | { kind: 'skipped'; reason: string }
  | { kind: 'failed'; message: string }
  | { kind: 'uncertain'; message: string };

export async function pushOrderToUddoog(orderId: string): Promise<PushOutcome> {
  if (!(await isUddoogOrdersEnabled())) return { kind: 'disabled' };
  const supabase = createServiceRoleClient();

  const { data: order, error } = await supabase
    .from('orders')
    .select('id, order_num, status, customer_name, customer_phone, customer_district, customer_address, customer_email, items, total, advance_paid, delivery_ref')
    .eq('id', orderId)
    .maybeSingle();
  if (error || !order) return { kind: 'failed', message: 'অর্ডার পাওয়া যায়নি' };
  const o = order as OrderRow;
  if (o.status !== 'confirmed') return { kind: 'skipped', reason: 'অর্ডার কনফার্মড নয়' };

  let prepared: PreparedOrder;
  try {
    prepared = await prepareUddoogPayload(o);
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'প্রস্তুতি ব্যর্থ';
    // কোনো Uddoog আইটেম না থাকলে এটা ত্রুটি নয়, শুধু "প্রযোজ্য নয়"
    if (msg.includes('Uddoog-জোড়া কোনো আইটেম নেই')) return { kind: 'skipped', reason: msg };
    return { kind: 'failed', message: msg };
  }

  // 🔒 লক: একই অর্ডারের জন্য একটাই সারি (প্রাইমারি কী)। আগে থেকে থাকলে শুধু 'failed' অবস্থা থেকে আবার চেষ্টা চলবে।
  const nowIso = new Date().toISOString();
  const ins = await supabase
    .from(OLINKS)
    .insert({ order_id: orderId, state: 'pushing', origin: 'api', attempts: 1, payload: prepared.payload, updated_at: nowIso })
    .select('order_id');
  if (ins.error) {
    const { data: existing } = await supabase.from(OLINKS).select('state, uddoog_order_no, attempts').eq('order_id', orderId).maybeSingle();
    if (!existing) return { kind: 'failed', message: 'লক নেওয়া যায়নি: ' + ins.error.message };
    if (existing.state !== 'failed') {
      return { kind: 'already', orderNo: existing.uddoog_order_no ?? null, state: String(existing.state) };
    }
    const re = await supabase
      .from(OLINKS)
      .update({ state: 'pushing', attempts: Number(existing.attempts || 0) + 1, payload: prepared.payload, error: null, updated_at: nowIso })
      .eq('order_id', orderId)
      .eq('state', 'failed')
      .select('order_id');
    if (re.error || !re.data || re.data.length === 0) return { kind: 'already', orderNo: null, state: 'pushing' };
  }

  try {
    const info = await createUddoogOrder(prepared.payload);
    await supabase
      .from(OLINKS)
      .update({
        state: 'sent',
        uddoog_order_id: info.id,
        uddoog_order_no: info.orderNo,
        uddoog_status: info.status,
        uddoog_payment_status: info.paymentStatus,
        response: info.raw,
        error: null,
        sent_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('order_id', orderId);
    // ইনভয়েসে দেখানোর রেফারেন্স — আগে থেকে হাতে বসানো থাকলে বদলাই না
    if (!o.delivery_ref) await supabase.from('orders').update({ delivery_ref: info.orderNo }).eq('id', orderId);
    return { kind: 'sent', orderNo: info.orderNo };
  } catch (e) {
    const uncertain = e instanceof UddoogRequestError ? e.uncertain : false;
    const msg = e instanceof Error ? e.message : 'অজানা ত্রুটি';
    await supabase
      .from(OLINKS)
      .update({ state: uncertain ? 'uncertain' : 'failed', error: msg, updated_at: new Date().toISOString() })
      .eq('order_id', orderId);
    return uncertain ? { kind: 'uncertain', message: msg } : { kind: 'failed', message: msg };
  }
}

/** Uddoog থেকে অর্ডারের বর্তমান স্ট্যাটাস এনে সেভ করে */
export async function refreshUddoogOrderStatus(orderId: string): Promise<{ ok: boolean; message?: string }> {
  const supabase = createServiceRoleClient();
  const { data: link } = await supabase.from(OLINKS).select('state, uddoog_order_id, uddoog_order_no').eq('order_id', orderId).maybeSingle();
  if (!link || link.state !== 'sent') return { ok: false, message: 'অর্ডারটা Uddoog-এ পাঠানো/জোড়া নেই' };
  const key = link.uddoog_order_no || link.uddoog_order_id;
  if (!key) return { ok: false, message: 'Uddoog অর্ডার নম্বর নেই' };
  try {
    const info = await fetchUddoogOrder(String(key));
    await supabase
      .from(OLINKS)
      .update({
        uddoog_status: info.status,
        uddoog_payment_status: info.paymentStatus,
        response: info.raw,
        last_polled_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('order_id', orderId);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'অজানা ত্রুটি' };
  }
}

/** Uddoog প্যানেলে হাতে বসানো অর্ডারের নম্বর এখানে জুড়ে রাখা (অথবা অনিশ্চিত অর্ডার ঠিক করা) */
export async function setManualUddoogOrderNo(orderId: string, orderNo: string): Promise<{ ok: boolean; message?: string }> {
  const no = String(orderNo || '').trim().slice(0, 60);
  if (!/^[A-Za-z0-9._\-]{4,60}$/.test(no)) return { ok: false, message: 'অর্ডার নম্বর সঠিক নয় (যেমন ORD-261001-163532)' };
  const supabase = createServiceRoleClient();
  const { data: dup } = await supabase.from(OLINKS).select('order_id').eq('uddoog_order_no', no).neq('order_id', orderId).limit(1);
  if (dup && dup.length) return { ok: false, message: 'এই Uddoog নম্বর অন্য অর্ডারের সাথে আগেই জোড়া' };
  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from(OLINKS)
    .upsert(
      { order_id: orderId, state: 'sent', origin: 'manual', uddoog_order_no: no, error: null, sent_at: nowIso, updated_at: nowIso },
      { onConflict: 'order_id' }
    );
  if (error) return { ok: false, message: error.message };
  // শুধু অ্যাডমিনের হিসাব রাখার জোড়া: অর্ডার বা ইনভয়েসে কিছু বদলায় না
  return { ok: true };
}

/** জোড়া খুলে দেওয়া (ভুল নম্বর বা ভুলে পাঠানো লিংক সরাতে) — Uddoog-এ থাকা অর্ডার বাতিল করে না */
export async function clearUddoogOrderLink(orderId: string): Promise<{ ok: boolean; message?: string }> {
  const supabase = createServiceRoleClient();
  const { data: link } = await supabase.from(OLINKS).select('uddoog_order_no').eq('order_id', orderId).maybeSingle();
  const { error } = await supabase.from(OLINKS).delete().eq('order_id', orderId);
  if (error) return { ok: false, message: error.message };
  // আগের নিয়মে বসা Uddoog নম্বরই শুধু সরে; নিজে লেখা ডেলিভারি রেফারেন্স থাকে
  if (link?.uddoog_order_no) await supabase.from('orders').update({ delivery_ref: null }).eq('id', orderId).eq('delivery_ref', link.uddoog_order_no);
  return { ok: true };
}

/** কনফার্ম-হুক: orders.ts থেকে ডাকা হয়। কখনো ত্রুটি ছুঁড়ে না, কনফার্ম আটকায় না। */
export async function autoPushConfirmedOrder(orderId: string): Promise<void> {
  try {
    await pushOrderToUddoog(orderId);
  } catch (e) {
    console.warn('[uddoog] অটো-পুশ ব্যর্থ:', e instanceof Error ? e.message : e);
  }
}
