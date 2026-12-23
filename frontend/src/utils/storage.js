import { DEFAULT_RATES, calculateOrderTotal } from './pricing';
import { saveFileBlob, getFileRecord, deleteFileBlob } from './fileStore';
import { generateId } from './pdfUtils';
import { resolveApiBaseUrl } from './apiConfig.js';
import { supabase, isSupabaseConfigured, STORAGE_BUCKET } from './supabaseClient.js';

const SHOP_KEY = 'printqr_shop_config_v1';
const ORDERS_KEY = 'printqr_orders_v1';
const TOKEN_SEQ_KEY = 'printqr_token_seq_v1';
const CHANNEL_NAME = 'printqr_live_sync';

export const RETENTION_MINUTES = 60;
export const RETENTION_MS = RETENTION_MINUTES * 60 * 1000;

export const ORDER_STATUS = {
  WAITING: 'WAITING',
  ACCEPTED: 'ACCEPTED',
  PRINTING: 'PRINTING',
  READY: 'READY',
  COMPLETED: 'COMPLETED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
};

export const DOC_STATUS = {
  UPLOADED: 'UPLOADED',
  AVAILABLE: 'AVAILABLE',
  EXPIRED: 'EXPIRED',
  DELETED: 'DELETED',
};

export const DEFAULT_SHOP = {
  shopId: 'SAI-101',
  shopName: 'Sai Digital Xerox & Prints',
  address: 'Near College Gate, Main Road, Pune',
  phone: '9822012345',
  isOpen: true,
  defaultVisibilityMinutes: RETENTION_MINUTES,
  serverUrl: '',
  rates: { ...DEFAULT_RATES },
};

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

export function normalizeOrderStatus(st) {
  const upper = String(st || 'WAITING').toUpperCase();
  if (upper === 'PENDING') return 'WAITING';
  if (ORDER_STATUS[upper]) return upper;
  return 'WAITING';
}

function rowToOrder(row) {
  if (!row) return null;
  return normalizeOrder({
    id: row.id,
    token: row.token,
    shopId: row.shop_id,
    shopName: row.shop_name,
    customerName: row.customer_name,
    customerPhone: row.customer_phone || '',
    overallNote: row.overall_note || '',
    items: Array.isArray(row.items) ? row.items : [],
    totalAmount: Number(row.total_amount) || 0,
    totalSheets: Number(row.total_sheets) || 0,
    totalPages: Number(row.total_pages) || 0,
    status: row.status,
    statusReason: row.status_reason || '',
    isPaid: Boolean(row.is_paid),
    visibilityMinutes: row.visibility_minutes || RETENTION_MINUTES,
    expiresAt: Number(row.expires_at),
    fileExpired: Boolean(row.file_expired),
    statusHistory: Array.isArray(row.status_history) ? row.status_history : [],
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    syncedViaSupabase: true,
  });
}

function normalizeOrder(ord) {
  const status = normalizeOrderStatus(ord.status);
  const now = Date.now();
  const expiresAt = ord.expiresAt || (ord.createdAt ? ord.createdAt + RETENTION_MS : now + RETENTION_MS);
  const isExpired = Boolean(ord.fileExpired) || now >= expiresAt;
  const items = (ord.items || []).map((doc) => {
    let docStatus = String(doc.docStatus || '').toUpperCase();
    if (!DOC_STATUS[docStatus]) {
      docStatus = isExpired ? 'EXPIRED' : 'AVAILABLE';
    }
    if ((doc.expiresAt && now >= doc.expiresAt && docStatus !== 'DELETED') || (isExpired && docStatus !== 'DELETED')) {
      docStatus = 'EXPIRED';
    }
    return { ...doc, docStatus, expiresAt: doc.expiresAt || expiresAt };
  });
  return {
    ...ord,
    status,
    statusReason: ord.statusReason || '',
    visibilityMinutes: RETENTION_MINUTES,
    expiresAt,
    fileExpired: isExpired,
    isPaid: Boolean(ord.isPaid),
    items,
  };
}

export function loadShopConfig() {
  try {
    const raw = localStorage.getItem(SHOP_KEY);
    if (!raw) return { ...DEFAULT_SHOP, rates: { ...DEFAULT_RATES } };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SHOP,
      ...parsed,
      defaultVisibilityMinutes: RETENTION_MINUTES,
      rates: { ...DEFAULT_RATES, ...(parsed.rates || {}) },
    };
  } catch {
    return { ...DEFAULT_SHOP, rates: { ...DEFAULT_RATES } };
  }
}

export function saveShopConfig(config) {
  const clean = {
    ...DEFAULT_SHOP,
    ...config,
    shopId: String(config.shopId || DEFAULT_SHOP.shopId).trim().toUpperCase(),
    defaultVisibilityMinutes: RETENTION_MINUTES,
    serverUrl: String(config.serverUrl || '').trim().replace(/\/+$/, ''),
    rates: { ...DEFAULT_RATES, ...(config.rates || {}) },
  };
  localStorage.setItem(SHOP_KEY, JSON.stringify(clean));
  broadcast({ type: 'SHOP_UPDATED', shop: clean });

  // Sync shop profile/rates/open status to Supabase cloud
  if (isSupabaseConfigured && supabase) {
    supabase
      .from('shops')
      .update({
        shop_name: clean.shopName,
        address: clean.address || '',
        is_open: clean.isOpen !== false,
        rates: clean.rates,
      })
      .eq('shop_id', clean.shopId)
      .then(() => {})
      .catch(() => {});
  }

  return clean;
}

export async function fetchShopByCode(shopId) {
  if (!shopId || !isSupabaseConfigured || !supabase) return null;
  try {
    const { data: row, error } = await supabase
      .from('shops')
      .select('shop_id, shop_name, phone, address, is_open, rates')
      .eq('shop_id', String(shopId).trim().toUpperCase())
      .maybeSingle();
    if (error || !row) return null;
    return {
      shopId: row.shop_id,
      shopName: row.shop_name,
      phone: row.phone || '',
      address: row.address || '',
      isOpen: row.is_open !== false,
      defaultVisibilityMinutes: RETENTION_MINUTES,
      rates: { ...DEFAULT_RATES, ...(row.rates || {}) },
    };
  } catch {
    return null;
  }
}

export function loadOrders() {
  try {
    const raw = localStorage.getItem(ORDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(normalizeOrder) : [];
  } catch {
    return [];
  }
}

export function saveOrders(orders) {
  localStorage.setItem(ORDERS_KEY, JSON.stringify(orders));
}

function getNextToken() {
  const current = Number(localStorage.getItem(TOKEN_SEQ_KEY)) || 100;
  const next = current + 1;
  localStorage.setItem(TOKEN_SEQ_KEY, String(next));
  return `P-${next}`;
}

export function broadcast(payload) {
  try {
    channel?.postMessage(payload);
  } catch {
    // ignore
  }
}

export function subscribeSync(onEvent) {
  const handleMessage = (event) => {
    if (event?.data) onEvent(event.data);
  };
  const handleStorage = (event) => {
    if (event.key === ORDERS_KEY) {
      onEvent({ type: 'ORDERS_REPLACED', orders: loadOrders() });
    } else if (event.key === SHOP_KEY) {
      onEvent({ type: 'SHOP_UPDATED', shop: loadShopConfig() });
    }
  };
  channel?.addEventListener('message', handleMessage);
  window.addEventListener('storage', handleStorage);
  return () => {
    channel?.removeEventListener('message', handleMessage);
    window.removeEventListener('storage', handleStorage);
  };
}

/**
 * Subscribe to real-time updates from Supabase Postgres (works on ANY 4G/5G/Wi-Fi!)
 * with fallback to SSE on optional Node.js server.
 */
export function subscribeSupabaseOrders(shopId, handlers) {
  if (!isSupabaseConfigured || !supabase) return () => {};
  const channelName = `printqr_orders_${shopId || 'all'}_${Date.now()}`;
  const sub = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'print_orders',
        ...(shopId ? { filter: `shop_id=eq.${shopId}` } : {}),
      },
      (payload) => {
        if (payload.eventType === 'INSERT' && payload.new) {
          handlers.onOrderCreated?.(rowToOrder(payload.new));
        } else if (payload.eventType === 'UPDATE' && payload.new) {
          const ord = rowToOrder(payload.new);
          if (ord.fileExpired && !payload.old?.file_expired) {
            handlers.onDocExpired?.(ord);
          } else {
            handlers.onOrderUpdated?.(ord);
          }
        } else if (payload.eventType === 'DELETE' && payload.old?.id) {
          handlers.onOrderDeleted?.(payload.old.id);
        }
      }
    )
    .subscribe();

  return () => {
    try {
      supabase.removeChannel(sub);
    } catch { /* ignore */ }
  };
}

export function subscribeServerEvents(serverUrl, handlers) {
  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase === null || typeof EventSource === 'undefined') return () => {};
  const eventUrl = apiBase ? `${apiBase}/api/events` : '/api/events';

  let es;
  try {
    es = new EventSource(eventUrl);
    es.onerror = () => {
      try { es.close(); } catch { /* ignore */ }
    };
    es.addEventListener('order_created', (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data?.order) handlers.onOrderCreated?.(normalizeOrder(data.order));
      } catch { /* ignore */ }
    });
    es.addEventListener('order_updated', (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data?.order) handlers.onOrderUpdated?.(normalizeOrder(data.order));
      } catch { /* ignore */ }
    });
    es.addEventListener('doc_expired', (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data?.order) handlers.onDocExpired?.(normalizeOrder(data.order));
      } catch { /* ignore */ }
    });
    es.addEventListener('order_deleted', (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data?.orderId) handlers.onOrderDeleted?.(data.orderId);
      } catch { /* ignore */ }
    });
  } catch {
    return () => {};
  }

  return () => {
    try { es?.close(); } catch { /* ignore */ }
  };
}

export async function fetchSupabaseOrders(shopId) {
  if (!isSupabaseConfigured || !supabase || !shopId) return null;
  try {
    const { data, error } = await supabase
      .from('print_orders')
      .select('*')
      .eq('shop_id', String(shopId).toUpperCase())
      .order('created_at', { ascending: false });
    if (error || !Array.isArray(data)) return null;
    return data.map(rowToOrder);
  } catch {
    return null;
  }
}

export async function fetchServerOrders(serverUrl, authToken = '') {
  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase === null || !authToken) return null;
  try {
    const res = await fetch(`${apiBase}/api/orders`, {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data.orders) ? data.orders.map(normalizeOrder) : null;
  } catch {
    return null;
  }
}

export async function submitOrder({
  shop,
  customerName,
  customerPhone,
  overallNote,
  draftItems,
  onProgress,
}) {
  if (shop.isOpen === false) {
    throw new Error('This shop is currently closed and not accepting orders.');
  }

  const token = getNextToken();
  const orderId = generateId('ord');
  const rates = shop.rates || DEFAULT_RATES;
  const calc = calculateOrderTotal(draftItems, rates);
  const now = Date.now();
  const expiresAt = now + RETENTION_MS;
  const totalBytesAll = draftItems.reduce((sum, it) => sum + (it.file?.size || it.size || 0), 0);
  let completedBytesAll = 0;

  const uploadedDocs = [];
  for (let i = 0; i < draftItems.length; i++) {
    const item = draftItems[i];
    const fileId = item.fileId || generateId('file');
    const breakdown = calc.breakdown[i];
    const ext = (item.name.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    const storagePath = `${shop.shopId}/${orderId}/${fileId}.${ext}`;

    if (item.file) {
      await saveFileBlob(fileId, item.file);
    }

    let docStatus = DOC_STATUS.AVAILABLE;
    let uploadedViaSupabase = false;

    // 1. Upload directly to Supabase Storage (private bucket, works from ANY 4G/5G network!)
    if (isSupabaseConfigured && supabase && item.file) {
      onProgress?.({
        fileName: item.name,
        fileIndex: i + 1,
        totalFiles: draftItems.length,
        loaded: completedBytesAll,
        total: Math.max(1, totalBytesAll),
        percent: Math.min(95, Math.round(((completedBytesAll + item.file.size * 0.2) / Math.max(1, totalBytesAll)) * 100)),
      });

      const { error: upErr } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, item.file, {
          contentType: item.type || 'application/octet-stream',
          upsert: true,
        });

      if (!upErr) {
        uploadedViaSupabase = true;
        docStatus = DOC_STATUS.AVAILABLE;
        completedBytesAll += item.file.size || 0;
        onProgress?.({
          fileName: item.name,
          fileIndex: i + 1,
          totalFiles: draftItems.length,
          loaded: completedBytesAll,
          total: Math.max(1, totalBytesAll),
          percent: Math.min(100, Math.round((completedBytesAll / Math.max(1, totalBytesAll)) * 100)),
        });
      } else {
        console.warn('Supabase storage upload warning:', upErr.message);
      }
    }

    uploadedDocs.push({
      id: item.id,
      fileId,
      storagePath: uploadedViaSupabase ? storagePath : '',
      name: item.name,
      type: item.type,
      size: item.size,
      totalPages: Number(item.totalPages) || 1,
      selectedPages: breakdown.selectedPages,
      sheetsPerCopy: breakdown.sheetsPerCopy,
      totalSheets: breakdown.totalSheets,
      colorMode: item.colorMode,
      sides: item.sides,
      paperSize: item.paperSize,
      copies: Number(item.copies) || 1,
      pageRangeMode: item.pageRangeMode,
      pageRange: item.pageRange || '',
      binding: item.binding,
      orientation: item.orientation,
      note: item.note || '',
      price: breakdown.total,
      docStatus,
      expiresAt,
      deletedAt: null,
      uploadedViaSupabase,
    });
  }

  let order = {
    id: orderId,
    token,
    shopId: shop.shopId,
    shopName: shop.shopName,
    customerName: customerName.trim(),
    customerPhone: (customerPhone || '').trim(),
    overallNote: (overallNote || '').trim(),
    items: uploadedDocs,
    totalAmount: calc.total,
    totalSheets: calc.totalSheets,
    totalPages: calc.totalPages,
    status: ORDER_STATUS.WAITING,
    statusReason: '',
    isPaid: false,
    visibilityMinutes: RETENTION_MINUTES,
    expiresAt,
    fileExpired: false,
    createdAt: now,
    updatedAt: now,
    statusHistory: [{ status: ORDER_STATUS.WAITING, at: now, note: 'Order submitted' }],
  };

  // Save order record to Supabase Postgres
  if (isSupabaseConfigured && supabase) {
    const { error: insErr } = await supabase.from('print_orders').insert({
      id: order.id,
      token: order.token,
      shop_id: order.shopId,
      shop_name: order.shopName,
      customer_name: order.customerName,
      customer_phone: order.customerPhone,
      overall_note: order.overallNote,
      items: order.items,
      total_amount: order.totalAmount,
      total_sheets: order.totalSheets,
      total_pages: order.totalPages,
      status: order.status,
      status_reason: '',
      is_paid: false,
      visibility_minutes: RETENTION_MINUTES,
      expires_at: expiresAt,
      file_expired: false,
      status_history: order.statusHistory,
      created_at: now,
      updated_at: now,
    });
    if (!insErr) {
      order.syncedViaSupabase = true;
    } else {
      console.warn('Supabase order insert warning:', insErr.message);
    }
  }

  const orders = [order, ...loadOrders()];
  saveOrders(orders);
  broadcast({ type: 'ORDER_CREATED', order });
  return order;
}

export async function updateOrderStatus(orderId, patch, { serverUrl = '', authToken = '' } = {}) {
  const now = Date.now();
  const current = loadOrders().find((o) => o.id === orderId);
  const nextHistory = Array.isArray(current?.statusHistory) ? [...current.statusHistory] : [];
  if (patch.status && patch.status !== current?.status) {
    nextHistory.push({ status: patch.status, at: now, note: patch.statusReason || '' });
  }

  if (isSupabaseConfigured && supabase) {
    const dbPatch = { updated_at: now };
    if (patch.status) {
      dbPatch.status = patch.status;
      dbPatch.status_history = nextHistory;
    }
    if (typeof patch.statusReason === 'string') dbPatch.status_reason = patch.statusReason.trim();
    if (typeof patch.isPaid === 'boolean') dbPatch.is_paid = patch.isPaid;

    await supabase.from('print_orders').update(dbPatch).eq('id', orderId).then(() => {}).catch(() => {});
  } else {
    const cleanUrl = serverUrl ? serverUrl.trim().replace(/\/+$/, '') : '';
    if (cleanUrl) {
      const headers = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      await fetch(`${cleanUrl}/api/orders/${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(patch),
      }).catch(() => {});
    }
  }

  const orders = loadOrders().map((ord) =>
    ord.id === orderId
      ? normalizeOrder({ ...ord, ...patch, statusHistory: nextHistory, updatedAt: now })
      : ord
  );
  saveOrders(orders);
  const updated = orders.find((o) => o.id === orderId);
  broadcast({ type: 'ORDER_UPDATED', order: updated });
  return orders;
}

export async function deleteOrderDocuments(orderId) {
  const now = Date.now();
  const target = loadOrders().find((o) => o.id === orderId);
  const pathsToRemove = [];

  if (target) {
    for (const doc of target.items || []) {
      if (doc.fileId) await deleteFileBlob(doc.fileId);
      if (doc.storagePath) pathsToRemove.push(doc.storagePath);
    }
  }

  if (isSupabaseConfigured && supabase) {
    if (pathsToRemove.length > 0) {
      await supabase.storage.from(STORAGE_BUCKET).remove(pathsToRemove).catch(() => {});
    }
    if (target) {
      const updatedItems = (target.items || []).map((d) => ({
        ...d,
        docStatus: DOC_STATUS.DELETED,
        deletedAt: now,
      }));
      await supabase
        .from('print_orders')
        .update({ file_expired: true, items: updatedItems, updated_at: now })
        .eq('id', orderId)
        .catch(() => {});
    }
  }

  const orders = loadOrders().map((ord) =>
    ord.id === orderId
      ? {
          ...ord,
          fileExpired: true,
          updatedAt: now,
          items: (ord.items || []).map((d) => ({ ...d, docStatus: DOC_STATUS.DELETED, deletedAt: now })),
        }
      : ord
  );
  saveOrders(orders);
  broadcast({ type: 'ORDERS_REPLACED', orders });
  return orders;
}

export async function deleteOrderById(orderId) {
  const target = loadOrders().find((o) => o.id === orderId);
  const pathsToRemove = [];
  if (target) {
    for (const doc of target.items || []) {
      if (doc.fileId) await deleteFileBlob(doc.fileId);
      if (doc.storagePath) pathsToRemove.push(doc.storagePath);
    }
  }

  if (isSupabaseConfigured && supabase) {
    if (pathsToRemove.length > 0) {
      await supabase.storage.from(STORAGE_BUCKET).remove(pathsToRemove).catch(() => {});
    }
    await supabase.from('print_orders').delete().eq('id', orderId).catch(() => {});
  }

  const next = loadOrders().filter((o) => o.id !== orderId);
  saveOrders(next);
  broadcast({ type: 'ORDER_DELETED', orderId });
  return next;
}

export async function testServerConnection(serverUrl) {
  const cleanUrl = serverUrl ? serverUrl.trim().replace(/\/+$/, '') : '';
  if (!cleanUrl) return { ok: false, error: 'Please enter a server URL' };
  try {
    const res = await fetch(`${cleanUrl}/api/health`, { cache: 'no-store' });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.message || 'Unreachable' };
  }
}

/**
 * Generates a short-lived signed download URL (120s TTL) from private Supabase Storage
 * and strictly blocks expired/deleted documents!
 */
export async function resolveDocumentUrl(docItem, { download = false } = {}) {
  const now = Date.now();
  if (
    docItem.docStatus === DOC_STATUS.EXPIRED ||
    docItem.docStatus === DOC_STATUS.DELETED ||
    (docItem.expiresAt && now >= docItem.expiresAt)
  ) {
    return { expired: true, error: 'Expired – Document Automatically Deleted' };
  }

  // 1. Short-lived signed URL from private Supabase Storage (max 2 minutes, never past 1-hour expiry)
  if (isSupabaseConfigured && supabase && docItem.storagePath) {
    const remainingSec = docItem.expiresAt
      ? Math.max(1, Math.min(120, Math.floor((docItem.expiresAt - now) / 1000)))
      : 120;
    const { data, error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .createSignedUrl(docItem.storagePath, remainingSec, download ? { download: docItem.name } : undefined);
    if (!error && data?.signedUrl) {
      return {
        url: data.signedUrl,
        isObjectUrl: false,
        name: docItem.name,
        type: docItem.type,
      };
    }
  }

  // 2. Fallback to temporary local IndexedDB blob (also auto-deleted at 60 min)
  const local = await getFileRecord(docItem.fileId);
  if (local?.blob) {
    return {
      url: URL.createObjectURL(local.blob),
      isObjectUrl: true,
      name: local.name || docItem.name,
      type: local.type || docItem.type,
    };
  }
  return null;
}

/**
 * Removes expired document blobs from Supabase Storage AND local IndexedDB
 * while PRESERVING order history, token numbers, totals, and payment status!
 */
export async function purgeExpiredLocalFiles() {
  const now = Date.now();
  const current = loadOrders();
  let changed = false;
  const updated = [];

  for (const ord of current) {
    let anyExpired = false;
    const nextItems = [];
    const pathsToDelete = [];

    for (const doc of ord.items || []) {
      const exp = doc.expiresAt || ord.expiresAt;
      if (exp && now >= exp && doc.docStatus !== DOC_STATUS.EXPIRED && doc.docStatus !== DOC_STATUS.DELETED) {
        changed = true;
        anyExpired = true;
        if (doc.fileId) await deleteFileBlob(doc.fileId);
        if (doc.storagePath) pathsToDelete.push(doc.storagePath);
        nextItems.push({ ...doc, docStatus: DOC_STATUS.EXPIRED, expiredAt: now });
      } else {
        nextItems.push(doc);
      }
    }

    if (anyExpired || (ord.expiresAt && now >= ord.expiresAt && !ord.fileExpired)) {
      changed = true;
      if (isSupabaseConfigured && supabase) {
        if (pathsToDelete.length > 0) {
          await supabase.storage.from(STORAGE_BUCKET).remove(pathsToDelete).catch(() => {});
        }
        await supabase
          .from('print_orders')
          .update({ file_expired: true, items: nextItems, updated_at: now })
          .eq('id', ord.id)
          .catch(() => {});
      }
      updated.push({ ...ord, fileExpired: true, items: nextItems, updatedAt: now });
    } else {
      updated.push(ord);
    }
  }

  if (changed) {
    saveOrders(updated);
    broadcast({ type: 'ORDERS_REPLACED', orders: updated });
  }
  return { changed, orders: updated };
}
