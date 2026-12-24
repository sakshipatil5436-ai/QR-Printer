/**
 * PrintQR Secure Vercel Serverless API (100% FREE on Vercel Hobby — No Render / No Card Needed!)
 *
 * Security Rules:
 *  - Runs ONLY on Vercel's Node.js server runtime (never bundled into React browser JS).
 *  - Reads SUPABASE_URL & SUPABASE_SECRET_KEY from Vercel Environment Variables ONLY.
 *  - NEVER returns password_hash, salt, or raw session tokens.
 *  - Stores SHA-256 hash of Bearer session token in public.shop_sessions.
 *  - Strict tenant isolation (shop_id === authedShop.shop_id) on all shopkeeper routes.
 *  - Private Supabase Storage bucket ('printqr-files') via short-lived signed upload/download URLs.
 *  - Exact 60-minute document retention enforced on trusted server clock + automatic cleanup.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const RETENTION_MS = 60 * 60 * 1000;
const SIGNED_URL_TTL_SEC = 120;
const MAX_CLEANUP_RETRIES = 5;
const MOBILE_REGEX = /^[6-9]\d{9}$/;
const VALID_ORDER_STATUSES = new Set([
  'WAITING',
  'ACCEPTED',
  'PRINTING',
  'READY',
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
]);

function getSupabaseAdmin() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const bucket = (process.env.SUPABASE_STORAGE_BUCKET || 'printqr-files').trim();
  if (!url || !key) return { client: null, bucket };
  return {
    client: createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }),
    bucket,
  };
}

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

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-File-Name, X-File-Id, X-Shop-Id');
}

function sendJson(res, status, data) {
  setCors(res);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).end(JSON.stringify(data));
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5 * 1024 * 1024) {
        req.destroy();
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (err) { reject(err); }
    });
    req.on('error', reject);
  });
}

function sanitizePublicShop(s) {
  return {
    shopId: s.shop_id,
    shopName: s.shop_name,
    address: s.address || '',
    isOpen: s.is_open !== false,
    defaultVisibilityMinutes: 60,
    rates: s.rates || { bwSingle: 2, bwDuplex: 3, colorSingle: 10, colorDuplex: 18, stapleFee: 5, spiralFee: 30 },
  };
}

function sanitizeAuthShop(s) {
  return {
    id: s.id,
    shopId: s.shop_id,
    shopName: s.shop_name || '',
    ownerName: s.owner_name,
    phone: s.phone,
    address: s.address || '',
    isOpen: s.is_open !== false,
    rates: s.rates || { bwSingle: 2, bwDuplex: 3, colorSingle: 10, colorDuplex: 18, stapleFee: 5, spiralFee: 30 },
  };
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
      storagePath: d.storagePath || '',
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

async function getAuthShop(supabase, req) {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return null;
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) return null;
  const tHash = hashToken(rawToken);

  const { data: sess, error } = await supabase
    .from('shop_sessions')
    .select('token_hash, shop_pk, shop_id, expires_at, revoked_at')
    .eq('token_hash', tHash)
    .is('revoked_at', null)
    .maybeSingle();

  if (error || !sess || new Date(sess.expires_at).getTime() <= Date.now()) return null;

  const { data: shop } = await supabase
    .from('shops')
    .select('id, shop_id, shop_name, owner_name, phone, address, is_open, rates')
    .eq('id', sess.shop_pk)
    .maybeSingle();

  return shop ? { ...shop, tokenHash: tHash } : null;
}

async function runCleanupWorker(supabase, bucket) {
  const now = Date.now();
  try {
    const { data: expOrders } = await supabase
      .from('print_orders')
      .select('*')
      .eq('file_expired', false)
      .lte('expires_at', now)
      .limit(50);

    for (const row of expOrders || []) {
      const items = Array.isArray(row.items) ? row.items : [];
      const paths = items.map((d) => d.storagePath).filter(Boolean);
      const updatedItems = items.map((d) =>
        d.docStatus === 'DELETED' ? d : { ...d, docStatus: 'EXPIRED', expiredAt: now }
      );

      if (paths.length > 0) {
        const { error: rmErr } = await supabase.storage.from(bucket).remove(paths);
        if (rmErr) {
          for (const d of items) {
            if (d.storagePath) {
              await supabase.from('document_cleanup_queue').insert({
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

      await supabase
        .from('order_documents')
        .update({ doc_status: 'EXPIRED', deleted_at: now })
        .eq('order_id', row.id)
        .in('doc_status', ['UPLOADED', 'AVAILABLE'])
        .catch(() => {});

      await supabase
        .from('print_orders')
        .update({ file_expired: true, items: updatedItems, updated_at: now })
        .eq('id', row.id);
    }

    const { data: retries } = await supabase
      .from('document_cleanup_queue')
      .select('*')
      .is('completed_at', null)
      .lte('next_attempt_at', now)
      .limit(25);

    for (const task of retries || []) {
      const { error: rmErr } = await supabase.storage.from(bucket).remove([task.storage_path]);
      if (!rmErr) {
        await supabase
          .from('document_cleanup_queue')
          .update({ completed_at: now, last_error: null })
          .eq('id', task.id);
      } else {
        const attempts = (task.attempts || 0) + 1;
        await supabase
          .from('document_cleanup_queue')
          .update({
            attempts,
            last_error: rmErr.message,
            next_attempt_at: attempts >= (task.max_attempts || MAX_CLEANUP_RETRIES) ? now + 3600_000 : now + Math.min(60_000, 2000 * Math.pow(2, attempts)),
          })
          .eq('id', task.id);
      }
    }
  } catch (err) {
    console.warn('[CLEANUP]', err.message);
  }
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const parsedUrl = new URL(req.url || '/api/health', `https://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;
  const { client: supabase, bucket } = getSupabaseAdmin();

  if (!supabase) {
    return sendJson(res, 503, {
      ok: false,
      error: 'Missing SUPABASE_URL or SUPABASE_SECRET_KEY in Vercel Environment Variables.',
    });
  }

  try {
    // Health & Cron cleanup
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        storageMode: 'supabase',
        runtime: 'vercel-serverless',
        serverTime: Date.now(),
        retentionMinutes: 60,
      });
    }

    if (req.method === 'GET' && pathname === '/api/cleanup') {
      await runCleanupWorker(supabase, bucket);
      return sendJson(res, 200, { ok: true, cleanedAt: Date.now() });
    }

    // Auth status
    if (req.method === 'GET' && pathname === '/api/auth/status') {
      const { data, error } = await supabase.from('shops').select('id').limit(1);
      if (error) return sendJson(res, 500, { ok: false, error: error.message });
      return sendJson(res, 200, { ok: true, storageMode: 'supabase', hasAccounts: data.length > 0 });
    }

    // Register (5 fields: Shop Name, Shopkeeper Name, 10-digit Mobile, Password, Confirm)
    if (req.method === 'POST' && pathname === '/api/auth/register') {
      const { shopName, ownerName, phone, shopId, password } = await readBody(req);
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

      const { data: created, error } = await supabase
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

      await supabase.from('shop_sessions').insert({
        token_hash: tokenHash,
        shop_pk: created.id,
        shop_id: created.shop_id,
        expires_at: expiresAtIso,
      });

      return sendJson(res, 201, { ok: true, token: rawToken, user: sanitizeAuthShop(created) });
    }

    // Login (10-digit Mobile + Password)
    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const { phone, identifier, password } = await readBody(req);
      const cleanMobile = normalizeMobile(phone || identifier || '');

      if (!MOBILE_REGEX.test(cleanMobile)) {
        return sendJson(res, 400, { ok: false, errorCode: 'invalidMobile', error: 'Enter a valid 10-digit mobile number' });
      }

      const { data: user, error } = await supabase
        .from('shops')
        .select('id, shop_id, shop_name, owner_name, phone, salt, password_hash, address, is_open, rates')
        .eq('phone', cleanMobile)
        .maybeSingle();

      if (error) return sendJson(res, 500, { ok: false, error: error.message });
      if (!user) return sendJson(res, 404, { ok: false, errorCode: 'notRegistered', error: 'Mobile number not registered. Please register first.' });
      if (hashPass(password || '', user.salt) !== user.password_hash) {
        return sendJson(res, 401, { ok: false, errorCode: 'wrongPassword', error: 'Incorrect password' });
      }

      const rawToken = crypto.randomBytes(24).toString('hex');
      const tokenHash = hashToken(rawToken);
      const expiresAtIso = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();

      await supabase.from('shop_sessions').insert({
        token_hash: tokenHash,
        shop_pk: user.id,
        shop_id: user.shop_id,
        expires_at: expiresAtIso,
      });

      return sendJson(res, 200, { ok: true, token: rawToken, user: sanitizeAuthShop(user) });
    }

    // Logout
    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      const authed = await getAuthShop(supabase, req);
      if (authed) {
        await supabase.from('shop_sessions').update({ revoked_at: new Date().toISOString() }).eq('token_hash', authed.tokenHash);
      }
      return sendJson(res, 200, { ok: true });
    }

    // Change Password
    if (req.method === 'POST' && pathname === '/api/auth/change-password') {
      const authed = await getAuthShop(supabase, req);
      if (!authed) return sendJson(res, 401, { ok: false, error: 'Shopkeeper login required' });
      const { currentPassword, newPassword } = await readBody(req);
      if (!newPassword || String(newPassword).length < 6) {
        return sendJson(res, 400, { ok: false, error: 'New password must be at least 6 characters' });
      }

      const { data: user } = await supabase.from('shops').select('id, salt, password_hash').eq('id', authed.id).single();
      if (!user || hashPass(currentPassword || '', user.salt) !== user.password_hash) {
        return sendJson(res, 401, { ok: false, error: 'Current password incorrect' });
      }
      const newSalt = crypto.randomBytes(12).toString('hex');
      await supabase.from('shops').update({ salt: newSalt, password_hash: hashPass(newPassword, newSalt) }).eq('id', authed.id);
      return sendJson(res, 200, { ok: true });
    }

    // Public shop info (non-sensitive only)
    if (req.method === 'GET' && pathname.startsWith('/api/shops/') && pathname !== '/api/shops/me') {
      const shopId = decodeURIComponent(pathname.replace('/api/shops/', '')).toUpperCase();
      const { data: row, error } = await supabase
        .from('shops')
        .select('shop_id, shop_name, address, is_open, rates')
        .eq('shop_id', shopId)
        .maybeSingle();
      if (error || !row) return sendJson(res, 404, { ok: false, error: 'Shop not found' });
      return sendJson(res, 200, { ok: true, shop: sanitizePublicShop(row) });
    }

    // Update own shop profile/rates
    if (req.method === 'PATCH' && pathname === '/api/shops/me') {
      const authed = await getAuthShop(supabase, req);
      if (!authed) return sendJson(res, 401, { ok: false, error: 'Shopkeeper login required' });
      const patch = await readBody(req);
      const dbPatch = {};
      if (typeof patch.shopName === 'string' && patch.shopName.trim().length >= 2) dbPatch.shop_name = patch.shopName.trim();
      if (typeof patch.address === 'string') dbPatch.address = patch.address.trim();
      if (typeof patch.isOpen === 'boolean') dbPatch.is_open = patch.isOpen;
      if (patch.rates && typeof patch.rates === 'object') dbPatch.rates = patch.rates;

      const { data: updated, error } = await supabase
        .from('shops')
        .update(dbPatch)
        .eq('id', authed.id)
        .select('id, shop_id, shop_name, owner_name, phone, address, is_open, rates')
        .single();
      if (error) return sendJson(res, 400, { ok: false, error: error.message });
      return sendJson(res, 200, { ok: true, shop: sanitizeAuthShop(updated) });
    }

    // Direct-to-Supabase Signed Upload URL (bypasses Vercel's 4.5MB body limit — supports ANY file size!)
    if (req.method === 'POST' && pathname === '/api/files/upload-url') {
      const { fileId, fileName, shopId } = await readBody(req);
      const cleanShopId = String(shopId || 'SHOP').replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase();
      const cleanFileId = String(fileId || `file_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '');
      const ext = path.extname(String(fileName || '')).replace(/[^a-zA-Z0-9.]/g, '').toLowerCase() || '.bin';
      const storagePath = `${cleanShopId}/${cleanFileId}${ext}`;
      const uploadedAt = Date.now();
      const expiresAt = uploadedAt + RETENTION_MS;

      const { data: shopRow } = await supabase.from('shops').select('shop_id, is_open').eq('shop_id', cleanShopId).maybeSingle();
      if (!shopRow) return sendJson(res, 404, { ok: false, error: 'Shop not found' });
      if (shopRow.is_open === false) return sendJson(res, 403, { ok: false, error: 'Shop is currently closed' });

      const { data, error } = await supabase.storage.from(bucket).createSignedUploadUrl(storagePath);
      if (error || !data?.signedUrl) {
        return sendJson(res, 500, { ok: false, error: error?.message || 'Could not create upload URL' });
      }
      return sendJson(res, 200, {
        ok: true,
        signedUrl: data.signedUrl,
        storagePath,
        fileId: cleanFileId,
        uploadedAt,
        expiresAt,
      });
    }

    // Authenticated Short-Lived Signed Download URL (<= 120s TTL)
    if (req.method === 'POST' && /^\/api\/files\/[^/]+\/signed-url$/.test(pathname)) {
      const authed = await getAuthShop(supabase, req);
      if (!authed) return sendJson(res, 401, { ok: false, error: 'Shopkeeper authentication required' });
      await runCleanupWorker(supabase, bucket);

      const fileId = decodeURIComponent(pathname.split('/')[3]);
      const now = Date.now();

      const { data: doc } = await supabase.from('order_documents').select('*').eq('file_id', fileId).maybeSingle();
      if (!doc) return sendJson(res, 404, { ok: false, error: 'Document not found' });
      if (doc.shop_id !== authed.shop_id) return sendJson(res, 403, { ok: false, error: 'Forbidden' });
      if (doc.doc_status === 'EXPIRED' || doc.doc_status === 'DELETED' || now >= Number(doc.expires_at)) {
        return sendJson(res, 410, { ok: false, error: 'Expired – Document Automatically Deleted' });
      }

      const ttlSec = Math.max(1, Math.min(SIGNED_URL_TTL_SEC, Math.floor((Number(doc.expires_at) - now) / 1000)));
      const { data: signed, error: signErr } = await supabase.storage
        .from(bucket)
        .createSignedUrl(doc.storage_path, ttlSec, parsedUrl.searchParams.get('download') === '1' ? { download: doc.file_name } : undefined);

      if (signErr || !signed?.signedUrl) return sendJson(res, 410, { ok: false, error: 'Document unavailable or expired' });
      return sendJson(res, 200, {
        ok: true,
        url: signed.signedUrl,
        signedUrlExpiresAt: now + ttlSec * 1000,
        documentExpiresAt: Number(doc.expires_at),
      });
    }

    // Submit Order
    if (req.method === 'POST' && pathname === '/api/orders') {
      const body = await readBody(req);
      const serverNow = Date.now();
      const expiresAt = serverNow + RETENTION_MS;
      const shopId = String(body.shopId || '').trim().toUpperCase();
      const token = `P-${Math.floor(100 + Math.random() * 900)}`;
      const orderId = body.id || `ord_${serverNow}_${crypto.randomBytes(3).toString('hex')}`;

      const { data: shopRow } = await supabase.from('shops').select('shop_id, shop_name, is_open').eq('shop_id', shopId).maybeSingle();
      if (!shopRow) return sendJson(res, 404, { ok: false, error: 'Shop not found' });
      if (shopRow.is_open === false) return sendJson(res, 403, { ok: false, error: 'Shop is currently closed' });

      const items = (body.items || []).map((doc) => ({
        ...doc,
        docStatus: 'AVAILABLE',
        expiresAt,
        deletedAt: null,
      }));

      const { data: inserted, error: ordErr } = await supabase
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

      if (items.length > 0) {
        await supabase.from('order_documents').insert(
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

      await supabase.from('order_status_history').insert({
        order_id: orderId,
        shop_id: shopRow.shop_id,
        status: 'WAITING',
        reason: 'Order submitted',
        changed_by: 'customer',
        created_at: serverNow,
      }).catch(() => {});

      return sendJson(res, 201, rowToOrder(inserted));
    }

    // Track single order by token (non-sensitive only)
    if (req.method === 'GET' && pathname.startsWith('/api/orders/track/')) {
      const token = decodeURIComponent(pathname.replace('/api/orders/track/', '')).toUpperCase();
      const { data: row } = await supabase.from('print_orders').select('*').eq('token', token).maybeSingle();
      if (!row) return sendJson(res, 404, { ok: false, error: 'Token not found' });
      const clean = rowToOrder(row);
      delete clean.customerPhone;
      return sendJson(res, 200, { ok: true, order: clean });
    }

    // Authenticated shopkeeper: list own orders ONLY
    if (req.method === 'GET' && pathname === '/api/orders') {
      const authed = await getAuthShop(supabase, req);
      if (!authed) return sendJson(res, 401, { ok: false, error: 'Shopkeeper login required' });
      await runCleanupWorker(supabase, bucket);

      const { data, error } = await supabase
        .from('print_orders')
        .select('*')
        .eq('shop_id', authed.shop_id)
        .order('created_at', { ascending: false });
      if (error) return sendJson(res, 500, { ok: false, error: error.message });
      return sendJson(res, 200, { ok: true, serverTime: Date.now(), orders: data.map(rowToOrder) });
    }

    // Update order status / reason / paid flag
    if (req.method === 'PATCH' && pathname.startsWith('/api/orders/')) {
      const id = decodeURIComponent(pathname.replace('/api/orders/', ''));
      const patch = await readBody(req);
      const authed = await getAuthShop(supabase, req);
      const isCustomerCancel = !authed && patch.status === 'CANCELLED';

      if (!authed && !isCustomerCancel) return sendJson(res, 401, { ok: false, error: 'Shopkeeper authentication required' });
      if (patch.status && !VALID_ORDER_STATUSES.has(patch.status)) return sendJson(res, 400, { ok: false, error: `Invalid status: ${patch.status}` });

      const { data: existing } = await supabase.from('print_orders').select('*').eq('id', id).maybeSingle();
      if (!existing) return sendJson(res, 404, { ok: false, error: 'Order not found' });
      if (authed && existing.shop_id !== authed.shop_id) return sendJson(res, 403, { ok: false, error: 'Forbidden' });
      if (isCustomerCancel && !['WAITING', 'ACCEPTED'].includes(existing.status)) return sendJson(res, 400, { ok: false, error: 'Cannot cancel at this stage' });

      const now = Date.now();
      const history = Array.isArray(existing.status_history) ? [...existing.status_history] : [];
      if (patch.status && patch.status !== existing.status) {
        history.push({ status: patch.status, at: now, note: patch.statusReason || '' });
        await supabase.from('order_status_history').insert({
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

      const { data: updated } = await supabase.from('print_orders').update(dbPatch).eq('id', id).select('*').single();
      return sendJson(res, 200, rowToOrder(updated));
    }

    // Manually delete order documents (keeps order metadata!)
    if (req.method === 'DELETE' && /^\/api\/orders\/[^/]+\/documents$/.test(pathname)) {
      const authed = await getAuthShop(supabase, req);
      if (!authed) return sendJson(res, 401, { ok: false, error: 'Shopkeeper authentication required' });
      const id = decodeURIComponent(pathname.split('/')[3]);
      const now = Date.now();

      const { data: order } = await supabase.from('print_orders').select('*').eq('id', id).maybeSingle();
      if (!order) return sendJson(res, 404, { ok: false, error: 'Order not found' });
      if (order.shop_id !== authed.shop_id) return sendJson(res, 403, { ok: false, error: 'Forbidden' });
      const paths = (order.items || []).map((d) => d.storagePath).filter(Boolean);
      if (paths.length > 0) await supabase.storage.from(bucket).remove(paths).catch(() => {});
      const updatedItems = (order.items || []).map((d) => ({ ...d, docStatus: 'DELETED', deletedAt: now }));
      await supabase.from('order_documents').update({ doc_status: 'DELETED', deleted_at: now }).eq('order_id', id).catch(() => {});
      const { data: updated } = await supabase.from('print_orders').update({ file_expired: true, items: updatedItems, updated_at: now }).eq('id', id).select('*').single();
      return sendJson(res, 200, { ok: true, order: rowToOrder(updated) });
    }

    // Delete order record
    if (req.method === 'DELETE' && pathname.startsWith('/api/orders/')) {
      const authed = await getAuthShop(supabase, req);
      if (!authed) return sendJson(res, 401, { ok: false, error: 'Shopkeeper authentication required' });
      const id = decodeURIComponent(pathname.replace('/api/orders/', ''));

      const { data: order } = await supabase.from('print_orders').select('*').eq('id', id).maybeSingle();
      if (!order) return sendJson(res, 404, { ok: false, error: 'Order not found' });
      if (order.shop_id !== authed.shop_id) return sendJson(res, 403, { ok: false, error: 'Forbidden' });
      const paths = (order.items || []).map((d) => d.storagePath).filter(Boolean);
      if (paths.length > 0) await supabase.storage.from(bucket).remove(paths).catch(() => {});
      await supabase.from('print_orders').delete().eq('id', id);
      return sendJson(res, 200, { ok: true });
    }

    // SSE stub on serverless (frontend automatically uses authenticated polling)
    if (req.method === 'GET' && pathname === '/api/events') {
      return sendJson(res, 204, {});
    }

    return sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (err) {
    console.error('[VERCEL API ERROR]', err);
    return sendJson(res, 500, { ok: false, error: err.message || 'Server error' });
  }
}
