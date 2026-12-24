import { DEFAULT_RATES, calculateOrderTotal } from './pricing';
import { saveFileBlob, getFileRecord, deleteFileBlob } from './fileStore';
import { generateId } from './pdfUtils';
import { resolveApiBaseUrl } from './apiConfig.js';

const SHOP_KEY = 'printqr_shop_config_v1';
const ORDERS_KEY = 'printqr_orders_v1';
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
  return ORDER_STATUS[upper] ? upper : 'WAITING';
}

function normalizeOrder(ord) {
  const status = normalizeOrderStatus(ord.status);
  const now = Date.now();
  const expiresAt = ord.expiresAt || (ord.createdAt ? ord.createdAt + RETENTION_MS : now + RETENTION_MS);
  const isExpired = Boolean(ord.fileExpired) || now >= expiresAt;
  const items = (ord.items || []).map((doc) => {
    let docStatus = String(doc.docStatus || '').toUpperCase();
    if (!DOC_STATUS[docStatus]) docStatus = isExpired ? 'EXPIRED' : 'AVAILABLE';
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

export function saveShopConfig(config, authToken = '') {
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

  // Sync updated shop info/rates through authenticated Node.js backend ONLY
  const apiBase = resolveApiBaseUrl(clean.serverUrl);
  if (apiBase !== null && authToken) {
    fetch(`${apiBase}/api/shops/me`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        shopName: clean.shopName,
        address: clean.address,
        isOpen: clean.isOpen,
        rates: clean.rates,
      }),
    }).catch(() => {});
  }

  return clean;
}

export async function fetchShopByCode(shopId, serverUrl = '') {
  const apiBase = resolveApiBaseUrl(serverUrl);
  if (!shopId || apiBase === null) return null;
  try {
    const res = await fetch(`${apiBase}/api/shops/${encodeURIComponent(shopId)}`, { cache: 'no-store' });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) return null;
    const data = await res.json();
    return data?.ok ? data.shop : null;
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

export function broadcast(payload) {
  try {
    channel?.postMessage(payload);
  } catch { /* ignore */ }
}

export function subscribeSync(onEvent) {
  const handleMessage = (event) => {
    if (event?.data) onEvent(event.data);
  };
  const handleStorage = (event) => {
    if (event.key === ORDERS_KEY) onEvent({ type: 'ORDERS_REPLACED', orders: loadOrders() });
    else if (event.key === SHOP_KEY) onEvent({ type: 'SHOP_UPDATED', shop: loadShopConfig() });
  };
  channel?.addEventListener('message', handleMessage);
  window.addEventListener('storage', handleStorage);
  return () => {
    channel?.removeEventListener('message', handleMessage);
    window.removeEventListener('storage', handleStorage);
  };
}

export function subscribeServerEvents(serverUrl, shopId, handlers) {
  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase === null || typeof EventSource === 'undefined') return () => {};
  const qs = shopId ? `?shopId=${encodeURIComponent(shopId)}` : '';
  const eventUrl = apiBase ? `${apiBase}/api/events${qs}` : `/api/events${qs}`;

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

function uploadFileWithProgress(url, file, headers, onProgress, method = 'POST') {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    xhr.timeout = 0; // Supports any file size on slow mobile data
    for (const [k, v] of Object.entries(headers || {})) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) onProgress(evt.loaded, evt.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try { resolve(JSON.parse(xhr.responseText || '{}')); } catch { resolve({}); }
      } else {
        reject(new Error(`Upload failed (HTTP ${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error('Network error while uploading file'));
    xhr.onabort = () => reject(new Error('Upload cancelled'));
    xhr.send(file);
  });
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

  const orderId = generateId('ord');
  const rates = shop.rates || DEFAULT_RATES;
  const calc = calculateOrderTotal(draftItems, rates);
  const apiBase = resolveApiBaseUrl(shop.serverUrl);
  const now = Date.now();
  const expiresAt = now + RETENTION_MS;
  const totalBytesAll = draftItems.reduce((sum, it) => sum + (it.file?.size || it.size || 0), 0);
  let completedBytesAll = 0;

  const uploadedDocs = [];
  for (let i = 0; i < draftItems.length; i++) {
    const item = draftItems[i];
    const fileId = item.fileId || generateId('file');
    const breakdown = calc.breakdown[i];

    if (item.file) await saveFileBlob(fileId, item.file);

    let storagePath = '';
    let docStatus = DOC_STATUS.AVAILABLE;
    let docExpiresAt = expiresAt;
    let uploadedViaServer = false;

    if (apiBase !== null && item.file) {
      let usedSignedUpload = false;
      const emitProgress = (loaded, total) => {
        onProgress?.({
          fileName: item.name,
          fileIndex: i + 1,
          totalFiles: draftItems.length,
          loaded: completedBytesAll + loaded,
          total: Math.max(1, totalBytesAll || total),
          percent: Math.min(100, Math.round(((completedBytesAll + loaded) / Math.max(1, totalBytesAll || total)) * 100)),
        });
      };

      // 1. Try direct-to-Supabase signed upload URL first (bypasses Vercel 4.5MB limit — supports ANY file size!)
      try {
        const signRes = await fetch(`${apiBase}/api/files/upload-url`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileId, fileName: item.name, shopId: shop.shopId }),
        });
        if (signRes.ok) {
          const signData = await signRes.json();
          if (signData?.signedUrl) {
            await uploadFileWithProgress(
              signData.signedUrl,
              item.file,
              { 'Content-Type': item.type || 'application/octet-stream', 'x-upsert': 'true' },
              emitProgress,
              'PUT'
            );
            storagePath = signData.storagePath || '';
            docStatus = DOC_STATUS.UPLOADED;
            if (signData.expiresAt) docExpiresAt = signData.expiresAt;
            usedSignedUpload = true;
            uploadedViaServer = true;
          }
        }
      } catch (err) {
        console.warn('Signed upload URL fallback to streaming POST:', err?.message);
      }

      // 2. Fallback: streaming POST directly to Node.js backend
      if (!usedSignedUpload) {
        const targetUrl = `${apiBase}/api/files?id=${encodeURIComponent(fileId)}&name=${encodeURIComponent(item.name)}&shopId=${encodeURIComponent(shop.shopId)}`;
        const data = await uploadFileWithProgress(
          targetUrl,
          item.file,
          {
            'Content-Type': item.type || 'application/octet-stream',
            'X-File-Name': encodeURIComponent(item.name),
            'X-File-Id': fileId,
            'X-Shop-Id': shop.shopId,
          },
          emitProgress,
          'POST'
        );
        storagePath = data.storagePath || '';
        docStatus = data.docStatus || DOC_STATUS.UPLOADED;
        if (data.expiresAt) docExpiresAt = data.expiresAt;
        uploadedViaServer = true;
      }

      completedBytesAll += item.file.size || item.size || 0;
    }

    uploadedDocs.push({
      id: item.id,
      fileId,
      storagePath,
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
      expiresAt: docExpiresAt,
      deletedAt: null,
      uploadedViaServer,
    });
  }

  let order = {
    id: orderId,
    token: `P-${Math.floor(100 + Math.random() * 900)}`,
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

  if (apiBase !== null) {
    const res = await fetch(`${apiBase}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(order),
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) {
      throw new Error('Could not submit order to server.');
    }
    order = normalizeOrder(await res.json());
  }

  const orders = [order, ...loadOrders()];
  saveOrders(orders);
  broadcast({ type: 'ORDER_CREATED', order });
  return order;
}

export async function updateOrderStatus(orderId, patch, { serverUrl = '', authToken = '' } = {}) {
  const apiBase = resolveApiBaseUrl(serverUrl);
  let serverUpdated = null;

  if (apiBase !== null) {
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`${apiBase}/api/orders/${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(patch),
      });
      if (res.ok) serverUpdated = normalizeOrder(await res.json());
    } catch { /* fall through */ }
  }

  const orders = loadOrders().map((ord) => {
    if (ord.id !== orderId) return ord;
    if (serverUpdated) return serverUpdated;
    const now = Date.now();
    const nextHistory = Array.isArray(ord.statusHistory) ? [...ord.statusHistory] : [];
    if (patch.status && patch.status !== ord.status) {
      nextHistory.push({ status: patch.status, at: now, note: patch.statusReason || '' });
    }
    return normalizeOrder({ ...ord, ...patch, statusHistory: nextHistory, updatedAt: now });
  });
  saveOrders(orders);
  broadcast({ type: 'ORDER_UPDATED', order: orders.find((o) => o.id === orderId) });
  return orders;
}

export async function deleteOrderDocuments(orderId, { serverUrl = '', authToken = '' } = {}) {
  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase !== null && authToken) {
    try {
      await fetch(`${apiBase}/api/orders/${encodeURIComponent(orderId)}/documents`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
    } catch { /* ignore */ }
  }

  const now = Date.now();
  const orders = [];
  for (const ord of loadOrders()) {
    if (ord.id === orderId) {
      for (const doc of ord.items || []) if (doc.fileId) await deleteFileBlob(doc.fileId);
      orders.push({
        ...ord,
        fileExpired: true,
        updatedAt: now,
        items: (ord.items || []).map((d) => ({ ...d, docStatus: DOC_STATUS.DELETED, deletedAt: now })),
      });
    } else {
      orders.push(ord);
    }
  }
  saveOrders(orders);
  broadcast({ type: 'ORDERS_REPLACED', orders });
  return orders;
}

export async function deleteOrderById(orderId, { serverUrl = '', authToken = '' } = {}) {
  const target = loadOrders().find((o) => o.id === orderId);
  if (target) for (const doc of target.items || []) if (doc.fileId) await deleteFileBlob(doc.fileId);

  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase !== null && authToken) {
    try {
      await fetch(`${apiBase}/api/orders/${encodeURIComponent(orderId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
    } catch { /* ignore */ }
  }

  const next = loadOrders().filter((o) => o.id !== orderId);
  saveOrders(next);
  broadcast({ type: 'ORDER_DELETED', orderId });
  return next;
}

export async function fetchServerOrders(serverUrl, authToken = '') {
  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase === null || !authToken) return null;
  try {
    const res = await fetch(`${apiBase}/api/orders`, {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) return null;
    const data = await res.json();
    return Array.isArray(data.orders) ? data.orders.map(normalizeOrder) : null;
  } catch {
    return null;
  }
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
 * Fetches a short-lived signed download URL (<= 120s TTL) ONLY through the authenticated backend.
 */
export async function resolveDocumentUrl(docItem, { serverUrl = '', authToken = '', download = false } = {}) {
  const now = Date.now();
  if (
    docItem.docStatus === DOC_STATUS.EXPIRED ||
    docItem.docStatus === DOC_STATUS.DELETED ||
    (docItem.expiresAt && now >= docItem.expiresAt)
  ) {
    return { expired: true, error: 'Expired – Document Automatically Deleted' };
  }

  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase !== null && authToken) {
    try {
      const qs = download ? '?download=1' : '';
      const res = await fetch(`${apiBase}/api/files/${encodeURIComponent(docItem.fileId)}/signed-url${qs}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.status === 410) return { expired: true, error: 'Expired – Document Automatically Deleted' };
      if (res.ok) {
        const data = await res.json();
        return { url: data.url, isObjectUrl: false, name: docItem.name, type: docItem.type };
      }
    } catch { /* fall through to temp local blob */ }
  }

  const local = await getFileRecord(docItem.fileId);
  if (local?.blob) {
    return { url: URL.createObjectURL(local.blob), isObjectUrl: true, name: local.name || docItem.name, type: local.type || docItem.type };
  }
  return null;
}

export async function purgeExpiredLocalFiles() {
  const now = Date.now();
  const current = loadOrders();
  let changed = false;
  const updated = [];

  for (const ord of current) {
    let anyExpired = false;
    const nextItems = [];
    for (const doc of ord.items || []) {
      const exp = doc.expiresAt || ord.expiresAt;
      if (exp && now >= exp && doc.docStatus !== DOC_STATUS.EXPIRED && doc.docStatus !== DOC_STATUS.DELETED) {
        changed = true;
        anyExpired = true;
        if (doc.fileId) await deleteFileBlob(doc.fileId);
        nextItems.push({ ...doc, docStatus: DOC_STATUS.EXPIRED, expiredAt: now });
      } else {
        nextItems.push(doc);
      }
    }
    if (anyExpired || (ord.expiresAt && now >= ord.expiresAt && !ord.fileExpired)) {
      changed = true;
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
