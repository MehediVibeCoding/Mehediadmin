'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth-guard';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { isValidUuid } from '@/lib/security';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { fetchUddoogEarnings, fetchUddoogFinance, fetchUddoogOrderList, fetchUddoogSales, type UddoogFinanceData, type UddoogSales } from '@/lib/uddoog';
import {
  clearUddoogOrderLink,
  refreshUddoogOrderStatus,
  setManualUddoogOrderNo,
} from '@/lib/uddoogOrders';
import type { ActionResult } from '@/app/actions/uddoog';

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : 'অজানা ত্রুটি';
}

// ══════════ অর্ডার তালিকা ══════════
export interface UddoogOrderItemView {
  name: string;
  qty: number;
  linked: boolean;
}
export interface UddoogOrderRowView {
  orderId: string;
  orderNum: string;
  customerName: string;
  customerPhone: string;
  status: string;
  total: number;
  advance: number;
  createdAt: string | null;
  items: UddoogOrderItemView[];
  deliveryRef: string | null;
  link: {
    state: string;
    origin: string;
    orderNo: string | null;
    uddoogStatus: string | null;
    paymentStatus: string | null;
    error: string | null;
    attempts: number;
    sentAt: string | null;
    /** Uddoog-এ অর্ডারটা কত টাকার */
    total: number | null;
    /** Uddoog অনুযায়ী আপনার লাভ */
    earning: number | null;
  } | null;
}

export async function listUddoogOrders(): Promise<ActionResult<UddoogOrderRowView[]>> {
  await requireAdmin();
  try {
    const supabase = createServiceRoleClient();
    const [{ data: orders, error }, links, olinks, earnings] = await Promise.all([
      supabase
        .from('orders')
        .select('id, order_num, status, customer_name, customer_phone, items, total, advance_paid, created_at, delivery_ref')
        .order('created_at', { ascending: false })
        .limit(150),
      fetchAllRows<{ local_product_id: number }>(supabase, 'uddoog_product_links', 'local_product_id', 'created_at', true),
      fetchAllRows<{
        order_id: string; state: string; origin: string; uddoog_order_no: string | null; uddoog_status: string | null;
        uddoog_payment_status: string | null; error: string | null; attempts: number; sent_at: string | null;
        response: { total?: unknown } | null;
      }>(supabase, 'uddoog_order_links', 'order_id, state, origin, uddoog_order_no, uddoog_status, uddoog_payment_status, error, attempts, sent_at, response', 'created_at', true),
      // আয় আনা না গেলেও অর্ডারের তালিকা দেখাবে
      fetchUddoogEarnings().catch(() => [] as Record<string, unknown>[]),
    ]);
    const earningByNo = new Map(earnings.map((e) => [String(e.order_no ?? e.id ?? ''), Number(e.earning)]));
    const num = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
    if (error) return { ok: false, message: error.message };
    const linkedIds = new Set(links.map((l) => Number(l.local_product_id)));
    const olinkMap = new Map(olinks.map((l) => [l.order_id, l]));

    const rows: UddoogOrderRowView[] = [];
    for (const o of orders || []) {
      const rawItems = Array.isArray(o.items) ? (o.items as Record<string, unknown>[]) : [];
      const items: UddoogOrderItemView[] = rawItems.map((it) => ({
        name: String(it.name ?? ''),
        qty: Math.floor(Number(it.qty ?? it.quantity ?? 1)) || 1,
        linked: linkedIds.has(Number(it.id)),
      }));
      const ol = olinkMap.get(o.id as string);
      if (!items.some((i) => i.linked) && !ol) continue;
      rows.push({
        orderId: o.id as string,
        orderNum: String(o.order_num ?? ''),
        customerName: String(o.customer_name ?? ''),
        customerPhone: String(o.customer_phone ?? ''),
        status: String(o.status ?? ''),
        total: Number(o.total) || 0,
        advance: Number(o.advance_paid) || 0,
        createdAt: (o.created_at as string) ?? null,
        items,
        deliveryRef: (o.delivery_ref as string) ?? null,
        link: ol
          ? {
              state: ol.state,
              origin: ol.origin,
              orderNo: ol.uddoog_order_no,
              uddoogStatus: ol.uddoog_status,
              paymentStatus: ol.uddoog_payment_status,
              error: ol.error,
              attempts: Number(ol.attempts) || 0,
              sentAt: ol.sent_at,
              total: num(ol.response?.total),
              earning: num(earningByNo.get(ol.uddoog_order_no ?? '')),
            }
          : null,
      });
    }
    return { ok: true, data: rows };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

// ══════════ রিফ্রেশ / হাতে জোড়া ══════════
export async function refreshUddoogOrder(orderId: string): Promise<ActionResult> {
  await requireAdmin();
  if (!isValidUuid(orderId)) return { ok: false, message: 'অর্ডার আইডি সঠিক নয়' };
  const r = await refreshUddoogOrderStatus(orderId);
  return r.ok ? { ok: true } : { ok: false, message: r.message };
}

export async function refreshAllUddoogOrders(): Promise<ActionResult<{ updated: number; failed: number }>> {
  await requireAdmin();
  try {
    const supabase = createServiceRoleClient();
    const { data } = await supabase
      .from('uddoog_order_links')
      .select('order_id')
      .eq('state', 'sent')
      .not('uddoog_order_no', 'is', null)
      .order('updated_at', { ascending: true })
      .limit(40);
    let updated = 0;
    let failed = 0;
    for (const row of data || []) {
      const r = await refreshUddoogOrderStatus(row.order_id as string);
      if (r.ok) updated++;
      else failed++;
    }
    return { ok: true, data: { updated, failed } };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

export async function saveManualUddoogOrderNo(orderId: string, orderNo: string): Promise<ActionResult> {
  await requireAdmin();
  if (!isValidUuid(orderId)) return { ok: false, message: 'অর্ডার আইডি সঠিক নয়' };
  const r = await setManualUddoogOrderNo(orderId, orderNo);
  if (r.ok) {
    // জোড়া দেওয়ার সাথে সাথে স্ট্যাটাস ও দাম আনা (না পারলেও জোড়া থাকবে)
    await refreshUddoogOrderStatus(orderId).catch(() => null);
    revalidatePath('/uddoog');
  }
  return r.ok ? { ok: true } : { ok: false, message: r.message };
}

export async function removeUddoogOrderLink(orderId: string): Promise<ActionResult> {
  await requireAdmin();
  if (!isValidUuid(orderId)) return { ok: false, message: 'অর্ডার আইডি সঠিক নয়' };
  const r = await clearUddoogOrderLink(orderId);
  if (r.ok) revalidatePath('/uddoog');
  return r.ok ? { ok: true } : { ok: false, message: r.message };
}

export interface RemoteUddoogOrder {
  orderNo: string;
  customer: string;
  total: number | null;
  status: string;
  createdAt: string | null;
  /** আগেই কোনো অর্ডারের সাথে জোড়া */
  used: boolean;
}

export async function listRemoteUddoogOrders(): Promise<ActionResult<RemoteUddoogOrder[]>> {
  await requireAdmin();
  try {
    const supabase = createServiceRoleClient();
    const [list, { data: ol }] = await Promise.all([
      fetchUddoogOrderList(),
      supabase.from('uddoog_order_links').select('uddoog_order_no').not('uddoog_order_no', 'is', null),
    ]);
    const used = new Set((ol || []).map((x) => String(x.uddoog_order_no)));
    return {
      ok: true,
      data: list.map((o) => {
        const c = (o.customer && typeof o.customer === 'object' ? o.customer : {}) as Record<string, unknown>;
        const orderNo = String(o.order_no ?? o.id ?? '');
        return {
          orderNo,
          customer: [c.name, c.mobile].filter(Boolean).join(' · '),
          total: Number.isFinite(Number(o.total)) ? Number(o.total) : null,
          status: String(o.status ?? ''),
          createdAt: typeof o.created_at === 'string' ? o.created_at : null,
          used: used.has(orderNo),
        };
      }).filter((o) => o.orderNo),
    };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

// ══════════ ফাইন্যান্স (শুধু পড়া, কিছু সেভ হয় না) ══════════
export interface FinanceView extends UddoogFinanceData {
  /** Uddoog ORD- নম্বর → আপনার VC- অর্ডার নম্বর */
  vcByOrderNo: Record<string, string>;
  /** বিক্রির সারাংশ; আনা না গেলে null */
  sales: UddoogSales | null;
}

export async function getUddoogFinance(range: { from?: string; to?: string }): Promise<ActionResult<FinanceView>> {
  await requireAdmin();
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const from = range.from && re.test(range.from) ? range.from : undefined;
  const to = range.to && re.test(range.to) ? range.to : undefined;
  try {
    const [data, sales] = await Promise.all([fetchUddoogFinance({ from, to }), fetchUddoogSales({ from, to }).catch(() => null)]);
    const supabase = createServiceRoleClient();
    const { data: ol } = await supabase.from('uddoog_order_links').select('order_id, uddoog_order_no').not('uddoog_order_no', 'is', null);
    const vcByOrderNo: Record<string, string> = {};
    if (ol && ol.length) {
      const { data: ords } = await supabase.from('orders').select('id, order_num').in('id', ol.map((x) => x.order_id as string));
      const numById = new Map((ords || []).map((o) => [o.id as string, String(o.order_num ?? '')]));
      for (const l of ol) {
        const n = numById.get(l.order_id as string);
        if (n && l.uddoog_order_no) vcByOrderNo[String(l.uddoog_order_no)] = n;
      }
    }
    return { ok: true, data: { ...data, vcByOrderNo, sales } };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}
