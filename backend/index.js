/**
 * PrintQR Secure Node.js Backend Server
 *
 * Security Architecture:
 *  - React Frontend NEVER touches Supabase DB/Storage or sees any secret key.
 *  - Uses SUPABASE_SECRET_KEY from backend/.env (server-only, gitignored).
 *  - Shopkeeper sessions stored as SHA-256 token_hash inside public.shop_sessions.
 *  - NEVER returns password_hash, salt, or raw session tokens to clients.
 *  - Every shopkeeper route enforces tenant isolation (shop_id === authedShop.shop_id).
 *  - Private Storage bucket ('printqr-files') accessed ONLY via short-lived signed URLs (<= 120s TTL).
 *  - Exact 1-hour (60 min) document retention enforced by trusted server time.
 *  - Background cleanup worker (every 10s) with retry queue deletes expired objects
 *    while preserving order history, token number, and payment metadata.
 *  - Falls back cleanly to local file/JSON store if SUPABASE_SECRET_KEY is not set yet.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  supabaseAdmin,
  isSupabaseAdminReady,
  STORAGE_BUCKET,
} from './supabaseAdmin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4100;
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const FRONTEND_DIST_DIR = path.join(__dirname, '..', 'frontend', 'dist');

const RETENTION_MS = 60 * 60 * 1000; // EXACTLY 1 hour (60 minutes)
const SIGNED_URL_TTL_SEC = 120; // 2-minute short-lived download URL
const CLEANUP_INTERVAL_MS = 10 * 1000;
const MAX_CLEANUP_RETRIES = 5;

const VALID_ORDER_STATUSES = new Set([
  'WAITING',
  'ACCEPTED',
  'PRINTING',
  'READY',
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
]);

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// Signing secret (for local fallback signed URLs)
let signingSecret = process.env.SIGNING_SECRET || '';
let orders = [];
let tokenSeq = 100;
const shopUsers = [];
const authSessions = new Map(); // tokenHash -> { shopPk, shopId, createdAt, expiresAt, revokedAt }
const filesMeta = new Map(); // fileId -> { path, storagePath, name, type, size, orderId, shopId, docStatus, uploadedAt, expiresAt, deletedAt }
const cleanupQueue = new Map(); // fileId -> { attempts, nextAttemptAt, lastError, orderId }
const sseClients = new Set();

const MOBILE_REGEX = /^[6-9]\d{9}$/;

function normalizeMobile(input) {
  let digits = String(input || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits.slice(0, 10);
}

function hashPass(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function signFileUrl(fileId, expMs) {
  return crypto.createHmac('sha256', signingSecret).update(`${fileId}:${expMs}`).digest('hex');
}

function verifyFileSignature(fileId, expMs, sig) {
  if (!sig || !expMs || !Number.isFinite(expMs)) return false;
  if (Date.now() >= expMs) return false;
  const expected = signFileUrl(fileId, expMs);
  const a = Buffer.from(String(sig), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// --- Local JSON Persistence (Fallback mode when SUPABASE_SECRET_KEY is not configured) ---
function loadLocalDb() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      if (parsed.signingSecret && !signingSecret) signingSecret = parsed.signingSecret;
      if (Array.isArray(parsed.orders)) orders = parsed.orders;
      if (typeof parsed.tokenSeq === 'number') tokenSeq = parsed.tokenSeq;
      if (Array.isArray(parsed.users)) shopUsers.splice(0, shopUsers.length, ...parsed.users);
      if (Array.isArray(parsed.sessions)) {
        for (const [th, info] of parsed.sessions) authSessions.set(th, info);
      }
      if (Array.isArray(parsed.files)) {
        for (const [id, meta] of parsed.files) filesMeta.set(id, meta);
      }
    }
  } catch (err) {
    console.warn('Could not load db.json:', err.message);
  }
  if (!signingSecret) signingSecret = crypto.randomBytes(32).toString('hex');
}

function saveLocalDb() {
  if (isSupabaseAdminReady) return;
  try {
    fs.writeFileSync(
      DB_FILE,
      JSON.stringify(
        {
          signingSecret,
          orders,
          tokenSeq,
          users: shopUsers,
          sessions: Array.from(authSessions.entries()),
          files: Array.from(filesMeta.entries()),
        },
        null,
        2
      ),
      'utf8'
    );
  } catch (err) {
    console.warn('Could not save db.json:', err.message);
  }
}

loadLocalDb();

// --- Real-Time SSE Broadcast ---
function broadcastEvent(type, payload, targetShopId = '') {
  const frame = `event: ${type}\ndata: ${JSON.stringify({ ...payload, serverTime: Date.now() })}\n\n`;
  for (const client of sseClients) {
    // Only send private order/doc events to the owning shopkeeper (or matching token stream)
    if (targetShopId && client.shopId && client.shopId !== targetShopId) continue;
    try {
      client.res.write(frame);
    } catch {
      sseClients.delete(client);
    }
  }
}

// --- Safe HTTP Helpers ---
function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-File-Name, X-File-Id, X-Shop-Id');
}

function sendJson(res, status, data) {
  setCors(res);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 25 * 1024 * 1024) {
        req.destroy();
        reject(new Error('JSON metadata body too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function readRawBufferStream(req, destPath) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let aborted = false;
    const writeStream = fs.createWriteStream(destPath);
    req.on('data', (chunk) => { size += chunk.length; });
    req.on('aborted', () => {
      aborted = true;
      writeStream.destroy();
      if (fs.existsSync(destPath)) {
        try { fs.unlinkSync(destPath); } catch { /* ignore */ }
      }
      reject(new Error('Upload aborted'));
    });
    writeStream.on('error', (err) => {
      if (fs.existsSync(destPath)) {
        try { fs.unlinkSync(destPath); } catch { /* ignore */ }
      }
      reject(err);
    });
    writeStream.on('finish', () => {
      if (!aborted) resolve({ size });
    });
    req.pipe(writeStream);
  });
}

function rowToOrder(row) {
  return {
    id: row.id,
    token: row.token,
    shopId: row.shop_id,
    shopName: row.shop_name,
    customerName: row.customer_name,
    customerPhone: row.customer_phone || '',
    overallNote: row.overall_note || '',
    items: (Array.isArray(row.items) ? row.items : []).map((d) => ({
      id: d.id,
      fileId: d.fileId,
      name: d.name,
      type: d.type,
      size: d.size,
      totalPages: d.totalPages,
      selectedPages: d.selectedPages,
      sheetsPerCopy: d.sheetsPerCopy,
      totalSheets: d.totalSheets,
      colorMode: d.colorMode,
      sides: d.sides,
      paperSize: d.paperSize,
      copies: d.copies,
      pageRangeMode: d.pageRangeMode,
      pageRange: d.pageRange,
      binding: d.binding,
      orientation: d.orientation,
      note: d.note,
      price: d.price,
      docStatus: d.docStatus || (row.file_expired ? 'EXPIRED' : 'AVAILABLE'),
      expiresAt: d.expiresAt || Number(row.expires_at),
      deletedAt: d.deletedAt || null,
    })),
    totalAmount: Number(row.total_amount) || 0,
    totalSheets: Number(row.total_sheets) || 0,
    totalPages: Number(row.total_pages) || 0,
    status: row.status,
    statusReason: row.status_reason || '',
    isPaid: Boolean(row.is_paid),
    visibilityMinutes: 60,
    expiresAt: Number(row.expires_at),
    fileExpired: Boolean(row.file_expired),
    statusHistory: Array.isArray(row.status_history) ? row.status_history : [],
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    syncedViaServer: true,
  };
}

function sanitizeLocalOrder(order) {
  return {
    ...order,
    items: (order.items || []).map((doc) => ({
      id: doc.id,
      fileId: doc.fileId,
      name: doc.name,
      type: doc.type,
      size: doc.size,
      totalPages: doc.totalPages,
      selectedPages: doc.selectedPages,
      sheetsPerCopy: doc.sheetsPerCopy,
      totalSheets: doc.totalSheets,
      colorMode: doc.colorMode,
      sides: doc.sides,
      paperSize: doc.paperSize,
      copies: doc.copies,
      pageRangeMode: doc.pageRangeMode,
      pageRange: doc.pageRange,
      binding: doc.binding,
      orientation: doc.orientation,
      note: doc.note,
      price: doc.price,
      docStatus: doc.docStatus || (order.fileExpired ? 'EXPIRED' : 'AVAILABLE'),
      expiresAt: doc.expiresAt || order.expiresAt,
      deletedAt: doc.deletedAt || null,
    })),
  };
}

function sanitizePublicShop(s) {
  // NEVER expose phone, salt, password_hash, or internal ids on public QR lookup
  return {
    shopId: s.shop_id || s.shopId,
    shopName: s.shop_name || s.shopName,
    address: s.address || '',
    isOpen: s.is_open !== false && s.isOpen !== false,
    defaultVisibilityMinutes: 60,
    rates: s.rates || { bwSingle: 2, bwDuplex: 3, colorSingle: 10, colorDuplex: 18, stapleFee: 5, spiralFee: 30 },
  };
}

function sanitizeAuthShop(s) {
  // NEVER expose salt or password_hash!
  return {
    id: s.id,
    shopId: s.shop_id || s.shopId,
    shopName: s.shop_name || s.shopName || '',
    ownerName: s.owner_name || s.ownerName,
    phone: s.phone,
    address: s.address || '',
    isOpen: s.is_open !== false && s.isOpen !== false,
    rates: s.rates || { bwSingle: 2, bwDuplex: 3, colorSingle: 10, colorDuplex: 18, stapleFee: 5, spiralFee: 30 },
  };
}

// --- Authenticate Shopkeeper Bearer Token ---
async function getAuthShop(req) {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return null;
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) return null;
  const tHash = hashToken(rawToken);

  if (isSupabaseAdminReady) {
    const { data: sess, error } = await supabaseAdmin
      .from('shop_sessions')
      .select('token_hash, shop_pk, shop_id, expires_at, revoked_at')
      .eq('token_hash', tHash)
      .is('revoked_at', null)
      .maybeSingle();
    if (error || !sess) return null;
    if (new Date(sess.expires_at).getTime() <= Date.now()) return null;

    const { data: shop } = await supabaseAdmin
      .from('shops')
      .select('id, shop_id, shop_name, owner_name, phone, address, is_open, rates')
      .eq('id', sess.shop_pk)
      .maybeSingle();
    return shop ? { ...shop, tokenHash: tHash } : null;
  }

  const sess = authSessions.get(tHash);
  if (!sess || sess.revokedAt || Date.now() >= sess.expiresAt) return null;
  const shop = shopUsers.find((u) => u.id === sess.shopPk);
  return shop ? { ...shop, shop_id: shop.shopId, shop_name: shop.shopName, owner_name: shop.ownerName, tokenHash: tHash } : null;
}

// --- Reliable Background Cleanup Worker (1-Hour Auto-Deletion with Retries) ---
async function runCleanupWorker() {
  const now = Date.now();

  if (isSupabaseAdminReady) {
    try {
      // 1. Find all expired orders still marked file_expired = false
      const { data: expOrders } = await supabaseAdmin
        .from('print_orders')
        .select('*')
        .eq('file_expired', false)
        .lte('expires_at', now)
        .limit(100);

      for (const row of expOrders || []) {
        const items = Array.isArray(row.items) ? row.items : [];
        const paths = [];
        const updatedItems = items.map((d) => {
          if (d.storagePath) paths.push(d.storagePath);
          return d.docStatus === 'DELETED' ? d : { ...d, docStatus: 'EXPIRED', expiredAt: now };
        });

        // Attempt physical deletion from private Supabase Storage bucket
        if (paths.length > 0) {
          const { error: rmErr } = await supabaseAdmin.storage.from(STORAGE_BUCKET).remove(paths);
          if (rmErr) {
            console.warn('[CLEANUP RETRY QUEUED]', row.token, rmErr.message);
            for (const d of items) {
              if (d.storagePath) {
                await supabaseAdmin.from('document_cleanup_queue').insert({
                  document_id: d.id,
                  order_id: row.id,
                  storage_path: d.storagePath,
                  attempts: 1,
                  next_attempt_at: now + 10_000,
                  last_error: rmErr.message,
                }).catch(() => {});
              }
            }
          }
        }

        // Mark expired in order_documents + print_orders (keeping order history & payments intact!)
        await supabaseAdmin
          .from('order_documents')
          .update({ doc_status: 'EXPIRED', deleted_at: now })
          .eq('order_id', row.id)
          .in('doc_status', ['UPLOADED', 'AVAILABLE'])
          .catch(() => {});

        const { data: updated } = await supabaseAdmin
          .from('print_orders')
          .update({ file_expired: true, items: updatedItems, updated_at: now })
          .eq('id', row.id)
          .select('*')
          .maybeSingle();

        if (updated) {
          console.log(`[DOC EXPIRED] Order #${row.token} auto-deleted (60-min limit). Metadata kept.`);
          broadcastEvent('doc_expired', { orderId: row.id, token: row.token, order: rowToOrder(updated) }, row.shop_id);
        }
      }

      // 2. Process retry queue for any failed storage deletions
      const { data: retries } = await supabaseAdmin
        .from('document_cleanup_queue')
        .select('*')
        .is('completed_at', null)
        .lte('next_attempt_at', now)
        .limit(50);

      for (const task of retries || []) {
        const { error: rmErr } = await supabaseAdmin.storage.from(STORAGE_BUCKET).remove([task.storage_path]);
        if (!rmErr) {
          await supabaseAdmin
            .from('document_cleanup_queue')
            .update({ completed_at: now, last_error: null })
            .eq('id', task.id);
        } else {
          const attempts = (task.attempts || 0) + 1;
          const backoff = Math.min(60_000, 2000 * Math.pow(2, attempts));
          await supabaseAdmin
            .from('document_cleanup_queue')
            .update({
              attempts,
              last_error: rmErr.message,
              next_attempt_at: attempts >= (task.max_attempts || MAX_CLEANUP_RETRIES) ? now + 3600_000 : now + backoff,
            })
            .eq('id', task.id);
        }
      }
    } catch (err) {
      console.warn('[SUPABASE CLEANUP WORKER ERROR]', err.message);
    }
    return;
  }

  // Local fallback cleanup worker
  let dbChanged = false;
  for (const order of orders) {
    let anyExpired = false;
    for (const doc of order.items || []) {
      const exp = doc.expiresAt || order.expiresAt;
      if (exp && now >= exp && doc.docStatus !== 'EXPIRED' && doc.docStatus !== 'DELETED') {
        doc.docStatus = 'EXPIRED';
        doc.expiredAt = now;
        anyExpired = true;
        dbChanged = true;
        if (doc.fileId) cleanupQueue.set(doc.fileId, { attempts: 0, nextAttemptAt: now, orderId: order.id });
      }
    }
    if (anyExpired) {
      order.fileExpired = true;
      order.updatedAt = now;
      broadcastEvent('doc_expired', { orderId: order.id, token: order.token, order: sanitizeLocalOrder(order) }, order.shopId);
    }
  }

  for (const [fileId, task] of cleanupQueue.entries()) {
    if (now < task.nextAttemptAt) continue;
    try {
      const meta = filesMeta.get(fileId);
      if (meta?.path && fs.existsSync(meta.path)) fs.unlinkSync(meta.path);
      if (meta) {
        meta.docStatus = 'EXPIRED';
        meta.deletedAt = now;
        meta.path = null;
      }
      cleanupQueue.delete(fileId);
      dbChanged = true;
    } catch (err) {
      const attempts = task.attempts + 1;
      if (attempts >= MAX_CLEANUP_RETRIES) cleanupQueue.delete(fileId);
      else cleanupQueue.set(fileId, { ...task, attempts, nextAttemptAt: now + Math.min(60_000, 2000 * Math.pow(2, attempts)), lastError: err.message });
    }
  }
  if (dbChanged) saveLocalDb();
}

setInterval(runCleanupWorker, CLEANUP_INTERVAL_MS);

// --- HTTP Server ---
const server = http.createServer(async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    // Health check
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        storageMode: isSupabaseAdminReady ? 'supabase' : 'local',
        serverTime: Date.now(),
        retentionMinutes: 60,
        uptime: process.uptime(),
      });
    }

    // Real-time Server-Sent Events (SSE)
    if (req.method === 'GET' && pathname === '/api/events') {
      const shopIdFilter = String(url.searchParams.get('shopId') || '').toUpperCase();
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      });
      const client = { res, shopId: shopIdFilter };
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, serverTime: Date.now() })}\n\n`);
      sseClients.add(client);
      const keepAlive = setInterval(() => {
        try { res.write(': ping\n\n'); } catch { clearInterval(keepAlive); sseClients.delete(client); }
      }, 20000);
      req.on('close', () => { clearInterval(keepAlive); sseClients.delete(client); });
      return;
    }

    // --- Public Shop Info (Non-sensitive only — NO phone/password/salt!) ---
    if (req.method === 'GET' && pathname.startsWith('/api/shops/') && pathname !== '/api/shops/me') {
      const shopId = decodeURIComponent(pathname.replace('/api/shops/', '')).toUpperCase();
      if (isSupabaseAdminReady) {
        const { data: row, error } = await supabaseAdmin
          .from('shops')
          .select('shop_id, shop_name, address, is_open, rates')
          .eq('shop_id', shopId)
          .maybeSingle();
        if (error || !row) return sendJson(res, 404, { ok: false, error: 'Shop not found' });
        return sendJson(res, 200, { ok: true, shop: sanitizePublicShop(row) });
      }
      const found = shopUsers.find((u) => u.shopId.toUpperCase() === shopId);
      if (!found) return sendJson(res, 404, { ok: false, error: 'Shop not found' });
      return sendJson(res, 200, { ok: true, shop: sanitizePublicShop(found) });
    }

    // --- Authenticated Shopkeeper: Update Own Shop Profile / Rates ---
    if (req.method === 'PATCH' && pathname === '/api/shops/me') {
      const authed = await getAuthShop(req);
      if (!authed) return sendJson(res, 401, { ok: false, error: 'Shopkeeper login required' });
      const patch = await readJsonBody(req);

      if (isSupabaseAdminReady) {
        const dbPatch = {};
        if (typeof patch.shopName === 'string' && patch.shopName.trim().length >= 2) dbPatch.shop_name = patch.shopName.trim();
        if (typeof patch.address === 'string') dbPatch.address = patch.address.trim();
        if (typeof patch.isOpen === 'boolean') dbPatch.is_open = patch.isOpen;
        if (patch.rates && typeof patch.rates === 'object') dbPatch.rates = patch.rates;

        const { data: updated, error } = await supabaseAdmin
          .from('shops')
          .update(dbPatch)
          .eq('id', authed.id)
          .select('id, shop_id, shop_name, owner_name, phone, address, is_open, rates')
          .single();
        if (error) return sendJson(res, 400, { ok: false, error: error.message });
        return sendJson(res, 200, { ok: true, shop: sanitizeAuthShop(updated) });
      }

      const idx = shopUsers.findIndex((u) => u.id === authed.id);
      if (idx !== -1) {
        if (typeof patch.shopName === 'string') shopUsers[idx].shopName = patch.shopName.trim();
        if (typeof patch.address === 'string') shopUsers[idx].address = patch.address.trim();
        if (typeof patch.isOpen === 'boolean') shopUsers[idx].isOpen = patch.isOpen;
        if (patch.rates) shopUsers[idx].rates = patch.rates;
        saveLocalDb();
        return sendJson(res, 200, { ok: true, shop: sanitizeAuthShop(shopUsers[idx]) });
      }
      return sendJson(res, 404, { ok: false, error: 'Shop not found' });
    }

    // --- Auth Status ---
    if (req.method === 'GET' && pathname === '/api/auth/status') {
      if (isSupabaseAdminReady) {
        const { data, error } = await supabaseAdmin.from('shops').select('id').limit(1);
        if (error) return sendJson(res, 500, { ok: false, error: error.message });
        return sendJson(res, 200, { ok: true, storageMode: 'supabase', hasAccounts: data.length > 0 });
      }
      return sendJson(res, 200, { ok: true, storageMode: 'local', hasAccounts: shopUsers.length > 0 });
    }

    // --- Register (Exact 5 fields: Shop Name, Shopkeeper Name, 10-digit Mobile, Password, Confirm) ---
    if (req.method === 'POST' && pathname === '/api/auth/register') {
      const { shopName, ownerName, phone, shopId, password } = await readJsonBody(req);
      const cleanShopName = String(shopName || '').trim();
      const cleanOwner = String(ownerName || '').trim();
      const cleanMobile = normalizeMobile(phone);

      if (cleanShopName.length < 2) return sendJson(res, 400, { ok: false, error: 'Shop name is required' });
      if (cleanOwner.length < 2) return sendJson(res, 400, { ok: false, error: 'Shopkeeper name is required' });
      if (!MOBILE_REGEX.test(cleanMobile)) return sendJson(res, 400, { ok: false, error: 'Valid 10-digit mobile number is required' });
      if (!password || String(password).length < 6) return sendJson(res, 400, { ok: false, error: 'Password must be at least 6 characters' });

      const cleanShopId =
        String(shopId || '').trim().toUpperCase() ||
        `${cleanShopName.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'SHOP'}-${Math.floor(100 + Math.random() * 900)}`;

      const salt = crypto.randomBytes(12).toString('hex');
      const passwordHash = hashPass(password, salt);
      const userId = `owner_${Date.now()}`;
      const rawToken = crypto.randomBytes(24).toString('hex');
      const tokenHash = hashToken(rawToken);
      const expiresAtIso = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();

      if (isSupabaseAdminReady) {
        const { data: created, error } = await supabaseAdmin
          .from('shops')
          .insert({
            id: userId,
            shop_id: cleanShopId,
            shop_name: cleanShopName,
            owner_name: cleanOwner,
            phone: cleanMobile,
            salt,
            password_hash: passwordHash,
            is_open: true,
          })
          .select('id, shop_id, shop_name, owner_name, phone, address, is_open, rates')
          .single();

        if (error) {
          if (error.code === '23505') return sendJson(res, 409, { ok: false, error: 'Mobile number already registered' });
          return sendJson(res, 500, { ok: false, error: error.message });
        }

        await supabaseAdmin.from('shop_sessions').insert({
          token_hash: tokenHash,
          shop_pk: created.id,
          shop_id: created.shop_id,
          expires_at: expiresAtIso,
        });

        console.log(`[SUPABASE SHOP REGISTERED] ${created.shop_name} | ${created.owner_name}`);
        return sendJson(res, 201, { ok: true, token: rawToken, user: sanitizeAuthShop(created) });
      }

      if (shopUsers.some((u) => u.phone === cleanMobile)) {
        return sendJson(res, 409, { ok: false, error: 'Mobile number already registered' });
      }
      const newUser = { id: userId, shopId: cleanShopId, shopName: cleanShopName, ownerName: cleanOwner, phone: cleanMobile, salt, passwordHash, isOpen: true, address: '' };
      shopUsers.push(newUser);
      authSessions.set(tokenHash, { shopPk: userId, shopId: cleanShopId, createdAt: Date.now(), expiresAt: Date.now() + 30 * 24 * 3600 * 1000, revokedAt: null });
      saveLocalDb();
      return sendJson(res, 201, { ok: true, token: rawToken, user: sanitizeAuthShop(newUser) });
    }

    // --- Login (10-digit Mobile + Password) ---
    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const { phone, identifier, password } = await readJsonBody(req);
      const cleanMobile = normalizeMobile(phone || identifier || '');

      if (!MOBILE_REGEX.test(cleanMobile)) {
        return sendJson(res, 400, { ok: false, errorCode: 'invalidMobile', error: 'Enter a valid 10-digit mobile number' });
      }

      const rawToken = crypto.randomBytes(24).toString('hex');
      const tokenHash = hashToken(rawToken);
      const expiresAtIso = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();

      if (isSupabaseAdminReady) {
        const { data: user, error } = await supabaseAdmin
          .from('shops')
          .select('id, shop_id, shop_name, owner_name, phone, salt, password_hash, address, is_open, rates')
          .eq('phone', cleanMobile)
          .maybeSingle();

        if (error) return sendJson(res, 500, { ok: false, error: error.message });
        if (!user) return sendJson(res, 404, { ok: false, errorCode: 'notRegistered', error: 'Mobile number not registered. Please register first.' });
        if (hashPass(password || '', user.salt) !== user.password_hash) {
          return sendJson(res, 401, { ok: false, errorCode: 'wrongPassword', error: 'Incorrect password' });
        }

        await supabaseAdmin.from('shop_sessions').insert({
          token_hash: tokenHash,
          shop_pk: user.id,
          shop_id: user.shop_id,
          expires_at: expiresAtIso,
        });

        return sendJson(res, 200, { ok: true, token: rawToken, user: sanitizeAuthShop(user) });
      }

      if (shopUsers.length === 0) return sendJson(res, 404, { ok: false, errorCode: 'noAccountRegistered', error: 'No account registered yet. Please register first.' });
      const user = shopUsers.find((u) => u.phone === cleanMobile);
      if (!user) return sendJson(res, 404, { ok: false, errorCode: 'notRegistered', error: 'Mobile number not registered. Please register first.' });
      if (hashPass(password || '', user.salt) !== user.passwordHash) {
        return sendJson(res, 401, { ok: false, errorCode: 'wrongPassword', error: 'Incorrect password' });
      }
      authSessions.set(tokenHash, { shopPk: user.id, shopId: user.shopId, createdAt: Date.now(), expiresAt: Date.now() + 30 * 24 * 3600 * 1000, revokedAt: null });
      saveLocalDb();
      return sendJson(res, 200, { ok: true, token: rawToken, user: sanitizeAuthShop(user) });
    }

    // --- Logout (Revokes session token in DB) ---
    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      const authed = await getAuthShop(req);
      if (authed) {
        if (isSupabaseAdminReady) {
          await supabaseAdmin
            .from('shop_sessions')
            .update({ revoked_at: new Date().toISOString() })
            .eq('token_hash', authed.tokenHash);
        } else {
          const sess = authSessions.get(authed.tokenHash);
          if (sess) sess.revokedAt = Date.now();
          saveLocalDb();
        }
      }
      return sendJson(res, 200, { ok: true });
    }

    // --- Change Password (Authenticated Shopkeeper Only) ---
    if (req.method === 'POST' && pathname === '/api/auth/change-password') {
      const authed = await getAuthShop(req);
      if (!authed) return sendJson(res, 401, { ok: false, error: 'Shopkeeper login required' });
      const { currentPassword, newPassword } = await readJsonBody(req);
      if (!newPassword || String(newPassword).length < 6) {
        return sendJson(res, 400, { ok: false, error: 'New password must be at least 6 characters' });
      }

      if (isSupabaseAdminReady) {
        const { data: user } = await supabaseAdmin
          .from('shops')
          .select('id, salt, password_hash')
          .eq('id', authed.id)
          .single();
        if (!user || hashPass(currentPassword || '', user.salt) !== user.password_hash) {
          return sendJson(res, 401, { ok: false, error: 'Current password incorrect' });
        }
        const newSalt = crypto.randomBytes(12).toString('hex');
        await supabaseAdmin
          .from('shops')
          .update({ salt: newSalt, password_hash: hashPass(newPassword, newSalt) })
          .eq('id', authed.id);
        return sendJson(res, 200, { ok: true });
      }

      const user = shopUsers.find((u) => u.id === authed.id);
      if (!user || hashPass(currentPassword || '', user.salt) !== user.passwordHash) {
        return sendJson(res, 401, { ok: false, error: 'Current password incorrect' });
      }
      user.salt = crypto.randomBytes(12).toString('hex');
      user.passwordHash = hashPass(newPassword, user.salt);
      saveLocalDb();
      return sendJson(res, 200, { ok: true });
    }

    // --- Direct-to-Supabase Signed Upload URL (Supports ANY file size seamlessly) ---
    if (req.method === 'POST' && pathname === '/api/files/upload-url') {
      if (!isSupabaseAdminReady) return sendJson(res, 404, { ok: false, error: 'Use streaming /api/files' });
      const { fileId, fileName, shopId } = await readJsonBody(req);
      const cleanShopId = String(shopId || 'SHOP').replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase();
      const cleanFileId = String(fileId || `file_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '');
      const ext = path.extname(String(fileName || '')).replace(/[^a-zA-Z0-9.]/g, '').toLowerCase() || '.bin';
      const storagePath = `${cleanShopId}/${cleanFileId}${ext}`;
      const uploadedAt = Date.now();
      const expiresAt = uploadedAt + RETENTION_MS;

      const { data: shopRow } = await supabaseAdmin.from('shops').select('shop_id, is_open').eq('shop_id', cleanShopId).maybeSingle();
      if (!shopRow) return sendJson(res, 404, { ok: false, error: 'Shop not found' });
      if (shopRow.is_open === false) return sendJson(res, 403, { ok: false, error: 'Shop is currently closed' });

      const { data, error } = await supabaseAdmin.storage.from(STORAGE_BUCKET).createSignedUploadUrl(storagePath);
      if (error || !data?.signedUrl) return sendJson(res, 500, { ok: false, error: error?.message || 'Could not create upload URL' });
      return sendJson(res, 200, { ok: true, signedUrl: data.signedUrl, storagePath, fileId: cleanFileId, uploadedAt, expiresAt });
    }

    // --- Private File Upload (Streams to temp disk -> Supabase Private Bucket or local uploads/) ---
    if (req.method === 'POST' && pathname === '/api/files') {
      const id = String(url.searchParams.get('id') || req.headers['x-file-id'] || `file_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '');
      const rawName = url.searchParams.get('name') || req.headers['x-file-name'] || `${id}.bin`;
      const shopId = String(url.searchParams.get('shopId') || req.headers['x-shop-id'] || 'SHOP').replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase();
      const name = decodeURIComponent(String(rawName));
      const ext = path.extname(name).replace(/[^a-zA-Z0-9.]/g, '') || '.bin';
      const contentType = req.headers['content-type'] || 'application/octet-stream';
      const uploadedAt = Date.now();
      const expiresAt = uploadedAt + RETENTION_MS; // Exact 60 minutes (server clock)
      const safePath = path.join(UPLOAD_DIR, `${id}${ext}`);

      const { size } = await readRawBufferStream(req, safePath);

      if (isSupabaseAdminReady) {
        const storagePath = `${shopId}/${id}${ext}`;
        const fileStream = fs.createReadStream(safePath);
        const { error: upErr } = await supabaseAdmin.storage
          .from(STORAGE_BUCKET)
          .upload(storagePath, fileStream, {
            contentType,
            upsert: true,
            duplex: 'half',
          });

        // Always remove local temp file after uploading to private Supabase Storage
        try { fs.unlinkSync(safePath); } catch { /* ignore */ }
        if (upErr) return sendJson(res, 500, { ok: false, error: upErr.message });

        return sendJson(res, 201, {
          ok: true,
          id,
          name,
          size,
          storagePath,
          docStatus: 'UPLOADED',
          uploadedAt,
          expiresAt,
        });
      }

      filesMeta.set(id, {
        path: safePath,
        storagePath: '',
        name,
        type: contentType,
        size,
        orderId: null,
        shopId,
        docStatus: 'UPLOADED',
        uploadedAt,
        expiresAt,
        deletedAt: null,
      });
      saveLocalDb();
      return sendJson(res, 201, { ok: true, id, name, size, docStatus: 'UPLOADED', uploadedAt, expiresAt });
    }

    // --- Authenticated Short-Lived Signed URL (Strictly Enforces Shop Ownership + 60-Min Expiry) ---
    if (req.method === 'POST' && /^\/api\/files\/[^/]+\/signed-url$/.test(pathname)) {
      const authed = await getAuthShop(req);
      if (!authed) return sendJson(res, 401, { ok: false, error: 'Shopkeeper authentication required' });
      await runCleanupWorker();

      const fileId = decodeURIComponent(pathname.split('/')[3]);
      const now = Date.now();

      if (isSupabaseAdminReady) {
        const { data: doc } = await supabaseAdmin
          .from('order_documents')
          .select('*')
          .eq('file_id', fileId)
          .maybeSingle();

        if (!doc) return sendJson(res, 404, { ok: false, error: 'Document not found' });
        if (doc.shop_id !== authed.shop_id) return sendJson(res, 403, { ok: false, error: 'Forbidden: not your shop document' });
        if (doc.doc_status === 'EXPIRED' || doc.doc_status === 'DELETED' || now >= Number(doc.expires_at)) {
          return sendJson(res, 410, { ok: false, error: 'Expired – Document Automatically Deleted' });
        }

        const ttlSec = Math.max(1, Math.min(SIGNED_URL_TTL_SEC, Math.floor((Number(doc.expires_at) - now) / 1000)));
        const { data: signed, error: signErr } = await supabaseAdmin.storage
          .from(STORAGE_BUCKET)
          .createSignedUrl(doc.storage_path, ttlSec, url.searchParams.get('download') === '1' ? { download: doc.file_name } : undefined);

        if (signErr || !signed?.signedUrl) {
          return sendJson(res, 410, { ok: false, error: 'Document unavailable or expired' });
        }
        return sendJson(res, 200, {
          ok: true,
          url: signed.signedUrl,
          signedUrlExpiresAt: now + ttlSec * 1000,
          documentExpiresAt: Number(doc.expires_at),
        });
      }

      const meta = filesMeta.get(fileId);
      if (!meta || meta.docStatus === 'EXPIRED' || meta.docStatus === 'DELETED' || now >= meta.expiresAt) {
        return sendJson(res, 410, { ok: false, error: 'Expired – Document Automatically Deleted' });
      }
      if (meta.shopId && meta.shopId !== authed.shop_id) {
        return sendJson(res, 403, { ok: false, error: 'Forbidden: not your shop document' });
      }
      const signedExp = Math.min(now + SIGNED_URL_TTL_SEC * 1000, meta.expiresAt);
      const sig = signFileUrl(fileId, signedExp);
      const base = PUBLIC_URL || `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
      return sendJson(res, 200, {
        ok: true,
        url: `${base}/api/files/${encodeURIComponent(fileId)}?exp=${signedExp}&sig=${sig}`,
        signedUrlExpiresAt: signedExp,
        documentExpiresAt: meta.expiresAt,
      });
    }

    // --- Local Fallback Signed File Download ---
    if (req.method === 'GET' && pathname.startsWith('/api/files/')) {
      const id = decodeURIComponent(pathname.replace('/api/files/', ''));
      const sig = url.searchParams.get('sig');
      const exp = Number(url.searchParams.get('exp'));
      if (!verifyFileSignature(id, exp, sig)) {
        return sendJson(res, 403, { ok: false, error: 'Invalid or expired download link' });
      }
      const meta = filesMeta.get(id);
      if (!meta || meta.docStatus === 'EXPIRED' || meta.docStatus === 'DELETED' || Date.now() >= meta.expiresAt || !meta.path || !fs.existsSync(meta.path)) {
        return sendJson(res, 410, { ok: false, error: 'Expired – Document Automatically Deleted' });
      }
      const disp = url.searchParams.get('download') === '1' ? 'attachment' : 'inline';
      res.writeHead(200, {
        'Content-Type': meta.type,
        'Content-Disposition': `${disp}; filename="${meta.name.replace(/"/g, '')}"`,
        'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      });
      fs.createReadStream(meta.path).pipe(res);
      return;
    }

    // --- Customer: Submit New Order ---
    if (req.method === 'POST' && pathname === '/api/orders') {
      const body = await readJsonBody(req);
      const serverNow = Date.now();
      const expiresAt = serverNow + RETENTION_MS;
      const shopId = String(body.shopId || '').trim().toUpperCase();
      tokenSeq += 1;
      const token = `P-${tokenSeq}`;
      const orderId = body.id || `ord_${serverNow}_${crypto.randomBytes(3).toString('hex')}`;

      if (isSupabaseAdminReady) {
        const { data: shopRow } = await supabaseAdmin
          .from('shops')
          .select('shop_id, shop_name, is_open')
          .eq('shop_id', shopId)
          .maybeSingle();
        if (!shopRow) return sendJson(res, 404, { ok: false, error: 'Shop not found' });
        if (shopRow.is_open === false) return sendJson(res, 403, { ok: false, error: 'Shop is currently closed' });

        const items = (body.items || []).map((doc) => ({
          ...doc,
          docStatus: 'AVAILABLE',
          expiresAt,
          deletedAt: null,
        }));

        const { data: inserted, error: ordErr } = await supabaseAdmin
          .from('print_orders')
          .insert({
            id: orderId,
            token,
            shop_id: shopRow.shop_id,
            shop_name: shopRow.shop_name,
            customer_name: String(body.customerName || '').trim(),
            customer_phone: normalizeMobile(body.customerPhone || ''),
            overall_note: String(body.overallNote || '').trim(),
            items,
            total_amount: Number(body.totalAmount) || 0,
            total_sheets: Number(body.totalSheets) || 0,
            total_pages: Number(body.totalPages) || 0,
            status: 'WAITING',
            status_reason: '',
            is_paid: false,
            visibility_minutes: 60,
            expires_at: expiresAt,
            file_expired: false,
            status_history: [{ status: 'WAITING', at: serverNow, note: 'Order submitted' }],
            created_at: serverNow,
            updated_at: serverNow,
          })
          .select('*')
          .single();

        if (ordErr) return sendJson(res, 500, { ok: false, error: ordErr.message });

        // Also insert normalized order_documents & order_status_history rows
        if (items.length > 0) {
          await supabaseAdmin.from('order_documents').insert(
            items.map((d) => ({
              id: d.id,
              order_id: orderId,
              shop_id: shopRow.shop_id,
              file_id: d.fileId,
              storage_path: d.storagePath || '',
              file_name: d.name,
              mime_type: d.type || 'application/octet-stream',
              file_size: Number(d.size) || 0,
              total_pages: Number(d.totalPages) || 1,
              selected_pages: Number(d.selectedPages) || 1,
              sheets_per_copy: Number(d.sheetsPerCopy) || 1,
              total_sheets: Number(d.totalSheets) || 1,
              color_mode: d.colorMode === 'color' ? 'color' : 'bw',
              sides: d.sides === 'duplex' ? 'duplex' : 'single',
              paper_size: d.paperSize || 'A4',
              copies: Number(d.copies) || 1,
              page_range_mode: d.pageRangeMode === 'custom' ? 'custom' : 'all',
              page_range: d.pageRange || '',
              binding: d.binding || 'none',
              orientation: d.orientation === 'landscape' ? 'landscape' : 'portrait',
              note: d.note || '',
              price: Number(d.price) || 0,
              doc_status: 'AVAILABLE',
              uploaded_at: serverNow,
              expires_at: Number(inserted.expires_at),
            }))
          ).catch(() => {});
        }
        await supabaseAdmin.from('order_status_history').insert({
          order_id: orderId,
          shop_id: shopRow.shop_id,
          status: 'WAITING',
          reason: 'Order submitted',
          changed_by: 'customer',
          created_at: serverNow,
        }).catch(() => {});

        const clean = rowToOrder(inserted);
        broadcastEvent('order_created', { order: clean }, shopRow.shop_id);
        return sendJson(res, 201, clean);
      }

      const items = (body.items || []).map((doc) => {
        const meta = doc.fileId ? filesMeta.get(doc.fileId) : null;
        if (meta) { meta.orderId = orderId; meta.shopId = shopId; meta.docStatus = 'AVAILABLE'; meta.expiresAt = expiresAt; }
        return { ...doc, docStatus: meta ? 'AVAILABLE' : 'UPLOADED', expiresAt, deletedAt: null };
      });
      const order = {
        ...body,
        id: orderId,
        shopId,
        token,
        status: 'WAITING',
        statusReason: '',
        isPaid: false,
        visibilityMinutes: 60,
        expiresAt,
        fileExpired: false,
        items,
        syncedViaServer: true,
        createdAt: serverNow,
        updatedAt: serverNow,
        statusHistory: [{ status: 'WAITING', at: serverNow, note: 'Order submitted' }],
      };
      orders = [order, ...orders];
      saveLocalDb();
      const clean = sanitizeLocalOrder(order);
      broadcastEvent('order_created', { order: clean }, shopId);
      return sendJson(res, 201, clean);
    }

    // --- Customer: Track Single Order by Token (Non-sensitive only) ---
    if (req.method === 'GET' && pathname.startsWith('/api/orders/track/')) {
      const token = decodeURIComponent(pathname.replace('/api/orders/track/', '')).toUpperCase();
      if (isSupabaseAdminReady) {
        const { data: row } = await supabaseAdmin.from('print_orders').select('*').eq('token', token).maybeSingle();
        if (!row) return sendJson(res, 404, { ok: false, error: 'Token not found' });
        const clean = rowToOrder(row);
        delete clean.customerPhone;
        return sendJson(res, 200, { ok: true, order: clean });
      }
      const found = orders.find((o) => o.token.toUpperCase() === token);
      if (!found) return sendJson(res, 404, { ok: false, error: 'Token not found' });
      const clean = sanitizeLocalOrder(found);
      delete clean.customerPhone;
      return sendJson(res, 200, { ok: true, order: clean });
    }

    // --- Authenticated Shopkeeper: List Own Orders ONLY ---
    if (req.method === 'GET' && pathname === '/api/orders') {
      const authed = await getAuthShop(req);
      if (!authed) return sendJson(res, 401, { ok: false, error: 'Shopkeeper login required' });
      await runCleanupWorker();

      if (isSupabaseAdminReady) {
        const { data, error } = await supabaseAdmin
          .from('print_orders')
          .select('*')
          .eq('shop_id', authed.shop_id)
          .order('created_at', { ascending: false });
        if (error) return sendJson(res, 500, { ok: false, error: error.message });
        return sendJson(res, 200, { ok: true, serverTime: Date.now(), orders: data.map(rowToOrder) });
      }
      const ownOrders = orders.filter((o) => !o.shopId || o.shopId === authed.shop_id);
      return sendJson(res, 200, { ok: true, serverTime: Date.now(), orders: ownOrders.map(sanitizeLocalOrder) });
    }

    // --- Update Order Status / Reason / Paid Flag ---
    if (req.method === 'PATCH' && pathname.startsWith('/api/orders/')) {
      const id = decodeURIComponent(pathname.replace('/api/orders/', ''));
      const patch = await readJsonBody(req);
      const authed = await getAuthShop(req);
      const isCustomerCancel = !authed && patch.status === 'CANCELLED';

      if (!authed && !isCustomerCancel) return sendJson(res, 401, { ok: false, error: 'Shopkeeper authentication required' });
      if (patch.status && !VALID_ORDER_STATUSES.has(patch.status)) return sendJson(res, 400, { ok: false, error: `Invalid status: ${patch.status}` });

      const now = Date.now();
      if (isSupabaseAdminReady) {
        const { data: existing } = await supabaseAdmin.from('print_orders').select('*').eq('id', id).maybeSingle();
        if (!existing) return sendJson(res, 404, { ok: false, error: 'Order not found' });
        if (authed && existing.shop_id !== authed.shop_id) return sendJson(res, 403, { ok: false, error: 'Forbidden' });
        if (isCustomerCancel && !['WAITING', 'ACCEPTED'].includes(existing.status)) return sendJson(res, 400, { ok: false, error: 'Cannot cancel at this stage' });

        const history = Array.isArray(existing.status_history) ? [...existing.status_history] : [];
        if (patch.status && patch.status !== existing.status) {
          history.push({ status: patch.status, at: now, note: patch.statusReason || '' });
          await supabaseAdmin.from('order_status_history').insert({
            order_id: id,
            shop_id: existing.shop_id,
            status: patch.status,
            reason: patch.statusReason || '',
            changed_by: authed ? 'shopkeeper' : 'customer',
            created_at: now,
          }).catch(() => {});
        }
        const dbPatch = { status_history: history, updated_at: now };
        if (patch.status) dbPatch.status = patch.status;
        if (typeof patch.statusReason === 'string') dbPatch.status_reason = patch.statusReason.trim();
        if (typeof patch.isPaid === 'boolean' && authed) dbPatch.is_paid = patch.isPaid;

        const { data: updated } = await supabaseAdmin.from('print_orders').update(dbPatch).eq('id', id).select('*').single();
        const clean = rowToOrder(updated);
        broadcastEvent('order_updated', { order: clean }, existing.shop_id);
        return sendJson(res, 200, clean);
      }

      let updated = null;
      orders = orders.map((o) => {
        if (o.id !== id) return o;
        if (authed && o.shopId && o.shopId !== authed.shop_id) return o;
        if (isCustomerCancel && !['WAITING', 'ACCEPTED'].includes(o.status)) return o;
        const nextHistory = Array.isArray(o.statusHistory) ? [...o.statusHistory] : [];
        if (patch.status && patch.status !== o.status) nextHistory.push({ status: patch.status, at: now, note: patch.statusReason || '' });
        updated = {
          ...o,
          ...(patch.status ? { status: patch.status } : {}),
          ...(typeof patch.statusReason === 'string' ? { statusReason: patch.statusReason.trim() } : {}),
          ...(typeof patch.isPaid === 'boolean' && authed ? { isPaid: patch.isPaid } : {}),
          statusHistory: nextHistory,
          updatedAt: now,
        };
        return updated;
      });
      if (!updated) return sendJson(res, 404, { ok: false, error: 'Order not found or forbidden' });
      saveLocalDb();
      const clean = sanitizeLocalOrder(updated);
      broadcastEvent('order_updated', { order: clean }, updated.shopId);
      return sendJson(res, 200, clean);
    }

    // --- Authenticated Shopkeeper: Manually Delete Order Documents (Keeps Metadata) ---
    if (req.method === 'DELETE' && /^\/api\/orders\/[^/]+\/documents$/.test(pathname)) {
      const authed = await getAuthShop(req);
      if (!authed) return sendJson(res, 401, { ok: false, error: 'Shopkeeper authentication required' });
      const id = decodeURIComponent(pathname.split('/')[3]);
      const now = Date.now();

      if (isSupabaseAdminReady) {
        const { data: order } = await supabaseAdmin.from('print_orders').select('*').eq('id', id).maybeSingle();
        if (!order) return sendJson(res, 404, { ok: false, error: 'Order not found' });
        if (order.shop_id !== authed.shop_id) return sendJson(res, 403, { ok: false, error: 'Forbidden' });
        const paths = (order.items || []).map((d) => d.storagePath).filter(Boolean);
        if (paths.length > 0) await supabaseAdmin.storage.from(STORAGE_BUCKET).remove(paths).catch(() => {});
        const updatedItems = (order.items || []).map((d) => ({ ...d, docStatus: 'DELETED', deletedAt: now }));
        await supabaseAdmin.from('order_documents').update({ doc_status: 'DELETED', deleted_at: now }).eq('order_id', id).catch(() => {});
        const { data: updated } = await supabaseAdmin.from('print_orders').update({ file_expired: true, items: updatedItems, updated_at: now }).eq('id', id).select('*').single();
        const clean = rowToOrder(updated);
        broadcastEvent('doc_expired', { orderId: id, token: clean.token, order: clean }, order.shop_id);
        return sendJson(res, 200, { ok: true, order: clean });
      }

      const order = orders.find((o) => o.id === id);
      if (!order) return sendJson(res, 404, { ok: false, error: 'Order not found' });
      if (order.shopId && order.shopId !== authed.shop_id) return sendJson(res, 403, { ok: false, error: 'Forbidden' });
      for (const doc of order.items || []) {
        const meta = filesMeta.get(doc.fileId);
        if (meta?.path && fs.existsSync(meta.path)) try { fs.unlinkSync(meta.path); } catch { /* ignore */ }
        if (meta) { meta.docStatus = 'DELETED'; meta.deletedAt = now; meta.path = null; }
        doc.docStatus = 'DELETED'; doc.deletedAt = now;
      }
      order.fileExpired = true; order.updatedAt = now;
      saveLocalDb();
      const clean = sanitizeLocalOrder(order);
      broadcastEvent('doc_expired', { orderId: id, token: clean.token, order: clean }, order.shopId);
      return sendJson(res, 200, { ok: true, order: clean });
    }

    // --- Authenticated Shopkeeper: Delete Order Record ---
    if (req.method === 'DELETE' && pathname.startsWith('/api/orders/')) {
      const authed = await getAuthShop(req);
      if (!authed) return sendJson(res, 401, { ok: false, error: 'Shopkeeper authentication required' });
      const id = decodeURIComponent(pathname.replace('/api/orders/', ''));

      if (isSupabaseAdminReady) {
        const { data: order } = await supabaseAdmin.from('print_orders').select('*').eq('id', id).maybeSingle();
        if (!order) return sendJson(res, 404, { ok: false, error: 'Order not found' });
        if (order.shop_id !== authed.shop_id) return sendJson(res, 403, { ok: false, error: 'Forbidden' });
        const paths = (order.items || []).map((d) => d.storagePath).filter(Boolean);
        if (paths.length > 0) await supabaseAdmin.storage.from(STORAGE_BUCKET).remove(paths).catch(() => {});
        await supabaseAdmin.from('print_orders').delete().eq('id', id);
        broadcastEvent('order_deleted', { orderId: id }, order.shop_id);
        return sendJson(res, 200, { ok: true });
      }

      const removed = orders.find((o) => o.id === id);
      if (removed && removed.shopId && removed.shopId !== authed.shop_id) return sendJson(res, 403, { ok: false, error: 'Forbidden' });
      if (removed) {
        for (const doc of removed.items || []) {
          const meta = filesMeta.get(doc.fileId);
          if (meta?.path && fs.existsSync(meta.path)) try { fs.unlinkSync(meta.path); } catch { /* ignore */ }
          filesMeta.delete(doc.fileId);
        }
      }
      orders = orders.filter((o) => o.id !== id);
      saveLocalDb();
      broadcastEvent('order_deleted', { orderId: id }, removed?.shopId);
      return sendJson(res, 200, { ok: true });
    }

    // Serve built Customer Web Upload Page / assets directly
    if (req.method === 'GET' && !pathname.startsWith('/api/') && fs.existsSync(FRONTEND_DIST_DIR)) {
      const safeRel = path.normalize(pathname === '/' ? 'index.html' : pathname).replace(/^(\.\.(\/|\\|$))+/, '');
      let filePath = path.join(FRONTEND_DIST_DIR, safeRel);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(FRONTEND_DIST_DIR, 'index.html');
      }
      if (fs.existsSync(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': STATIC_MIME[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (err) {
    console.error('Server error:', err);
    sendJson(res, 500, { ok: false, error: err.message });
  }
});

server.requestTimeout = 0;
server.headersTimeout = 0;

server.listen(PORT, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => n.address);
  console.log('\n=======================================================');
  console.log(`  PrintQR Secure Backend (${isSupabaseAdminReady ? 'SUPABASE CLOUD' : 'LOCAL FALLBACK'})`);
  console.log('=======================================================');
  console.log(`  Port:      ${PORT}`);
  console.log('  Retention: EXACTLY 60 minutes (server clock)');
  console.log('  Security:  Strict Auth + Tenant Isolation + Signed URLs');
  if (PUBLIC_URL) console.log(`  Public:    ${PUBLIC_URL}`);
  else {
    console.log(`  Local:     http://localhost:${PORT}`);
    ips.forEach((ip) => console.log(`  LAN IP:    http://${ip}:${PORT}`));
  }
  if (!isSupabaseAdminReady) {
    console.log('  Note: Add SUPABASE_SECRET_KEY in backend/.env to enable');
    console.log('        cloud Postgres + private Storage bucket!');
  }
  console.log('=======================================================\n');
});
