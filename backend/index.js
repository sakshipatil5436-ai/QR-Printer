/**
 * PrintQR Production-Ready Node.js Backend Server (Zero External Dependencies)
 *
 * Implements the exact PrintQR business workflow:
 *  - Works from ANY network (4G/5G/Wi-Fi) — deploy on HTTPS cloud host (Render, Railway, VPS).
 *  - Strict Shopkeeper Auth (Register with valid 10-digit mobile + email with extension; scrypt hashed passwords).
 *  - Authenticated Shopkeeper endpoints (Bearer session token required).
 *  - Order statuses: WAITING, ACCEPTED, PRINTING, READY, COMPLETED, REJECTED, CANCELLED (with reasons).
 *  - Independent Document statuses: UPLOADED, AVAILABLE, EXPIRED, DELETED.
 *  - Trusted server-side 1-HOUR (60 min) document retention — NEVER trusts client clock.
 *  - Short-lived HMAC-SHA256 signed download URLs (max 2 min TTL, never past 1-hour expiry).
 *  - Previously issued signed URLs are immediately rejected (HTTP 410 Gone) once expired.
 *  - Reliable background cleanup worker with retries & exponential backoff.
 *  - Real-time push notifications via Server-Sent Events (GET /api/events).
 *  - Order history, token number, and payment metadata are preserved after document deletion.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4100;
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const FRONTEND_DIST_DIR = path.join(__dirname, '..', 'frontend', 'dist');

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

// CRITICAL PRIVACY POLICY: Exact 1-hour (60-minute) retention calculated by trusted server time
const RETENTION_MS = 60 * 60 * 1000;
const SIGNED_URL_TTL_MS = 2 * 60 * 1000; // 2-minute short-lived download URL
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

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// Signing secret (set SIGNING_SECRET env var in production)
let signingSecret = process.env.SIGNING_SECRET || '';
let orders = [];
let tokenSeq = 100;
const shopUsers = [];
const authSessions = new Map(); // token -> { userId, createdAt }
const filesMeta = new Map(); // fileId -> { path, name, type, size, orderId, docStatus, uploadedAt, expiresAt, deletedAt }
const cleanupQueue = new Map(); // fileId -> { attempts, nextAttemptAt, lastError }
const sseClients = new Set(); // active SSE responses

function loadDb() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      if (parsed.signingSecret && !signingSecret) signingSecret = parsed.signingSecret;
      if (Array.isArray(parsed.orders)) orders = parsed.orders;
      if (typeof parsed.tokenSeq === 'number') tokenSeq = parsed.tokenSeq;
      if (Array.isArray(parsed.users)) shopUsers.splice(0, shopUsers.length, ...parsed.users);
      if (Array.isArray(parsed.sessions)) {
        for (const [tok, info] of parsed.sessions) {
          authSessions.set(tok, info);
        }
      }
      if (Array.isArray(parsed.files)) {
        for (const [id, meta] of parsed.files) {
          filesMeta.set(id, meta);
        }
      }
    }
  } catch (err) {
    console.warn('Could not load persisted db.json:', err.message);
  }
  if (!signingSecret) {
    signingSecret = crypto.randomBytes(32).toString('hex');
  }
}

function saveDb() {
  try {
    const payload = {
      signingSecret,
      orders,
      tokenSeq,
      users: shopUsers,
      sessions: Array.from(authSessions.entries()),
      files: Array.from(filesMeta.entries()),
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(payload, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not save db.json:', err.message);
  }
}

loadDb();

// --- Real-Time SSE Broadcast ---
function broadcastEvent(type, payload) {
  const frame = `event: ${type}\ndata: ${JSON.stringify({ ...payload, serverTime: Date.now() })}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(frame);
    } catch {
      sseClients.delete(res);
    }
  }
}

// --- Password & Validation ---
function hashPass(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

const EMAIL_EXT_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,10}$/;
const MOBILE_REGEX = /^[6-9]\d{9}$/;

function normalizeMobile(input) {
  let digits = String(input || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

// --- Short-Lived HMAC-SHA256 Signed URLs ---
function signFileUrl(fileId, expMs) {
  const data = `${fileId}:${expMs}`;
  return crypto.createHmac('sha256', signingSecret).update(data).digest('hex');
}

function verifyFileSignature(fileId, expMs, sig) {
  if (!sig || !expMs || !Number.isFinite(expMs)) return false;
  if (Date.now() >= expMs) return false;
  const expected = signFileUrl(fileId, expMs);
  const a = Buffer.from(String(sig), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// --- Auth Helper ---
function getAuthUser(req) {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const sess = authSessions.get(token);
  if (!sess) return null;
  return shopUsers.find((u) => u.id === sess.userId) || null;
}

// --- HTTP Helpers ---
function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-File-Name, X-File-Id');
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

function sanitizeOrderForPublic(order) {
  // Never leak local file paths or internal keys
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

// --- Reliable Background Cleanup Worker with Retries ---
function physicallyDeleteFile(fileId) {
  const meta = filesMeta.get(fileId);
  if (!meta) return { ok: true, alreadyGone: true };
  if (meta.path && fs.existsSync(meta.path)) {
    fs.unlinkSync(meta.path);
  }
  return { ok: true, alreadyGone: false };
}

function runCleanupWorker() {
  const now = Date.now();
  let dbChanged = false;

  // 1. Scan all orders/documents whose trusted server expiresAt has passed
  for (const order of orders) {
    let orderDocExpired = false;
    for (const doc of order.items || []) {
      const exp = doc.expiresAt || order.expiresAt;
      if (exp && now >= exp && doc.docStatus !== 'EXPIRED' && doc.docStatus !== 'DELETED') {
        doc.docStatus = 'EXPIRED';
        doc.expiredAt = now;
        orderDocExpired = true;
        dbChanged = true;

        if (doc.fileId) {
          cleanupQueue.set(doc.fileId, { attempts: 0, nextAttemptAt: now, lastError: null, orderId: order.id });
        }
      }
    }
    if (orderDocExpired) {
      order.fileExpired = true;
      order.updatedAt = now;
      console.log(`[DOC EXPIRED] Order #${order.token} documents expired (60-min limit reached). Order metadata preserved.`);
      broadcastEvent('doc_expired', { orderId: order.id, token: order.token, order: sanitizeOrderForPublic(order) });
    }
  }

  // 2. Also enqueue any orphaned uploaded files older than 1 hour
  for (const [fileId, meta] of filesMeta.entries()) {
    const exp = meta.expiresAt || (meta.uploadedAt ? meta.uploadedAt + RETENTION_MS : 0);
    if (exp && now >= exp && meta.docStatus !== 'EXPIRED' && meta.docStatus !== 'DELETED') {
      cleanupQueue.set(fileId, { attempts: 0, nextAttemptAt: now, lastError: null, orderId: meta.orderId || null });
    }
  }

  // 3. Process cleanup queue with exponential backoff retries
  for (const [fileId, task] of cleanupQueue.entries()) {
    if (now < task.nextAttemptAt) continue;
    try {
      physicallyDeleteFile(fileId);
      const meta = filesMeta.get(fileId);
      if (meta) {
        meta.docStatus = 'EXPIRED';
        meta.deletedAt = now;
        meta.path = null;
        filesMeta.set(fileId, meta);
      }
      cleanupQueue.delete(fileId);
      dbChanged = true;
      console.log(`[CLEANUP OK] Physically deleted expired file: ${fileId}`);
    } catch (err) {
      const attempts = task.attempts + 1;
      if (attempts >= MAX_CLEANUP_RETRIES) {
        console.error(`[CLEANUP FAILED] Giving up on ${fileId} after ${attempts} attempts:`, err.message);
        cleanupQueue.delete(fileId);
      } else {
        const backoffMs = Math.min(60_000, 2000 * Math.pow(2, attempts));
        cleanupQueue.set(fileId, { ...task, attempts, nextAttemptAt: now + backoffMs, lastError: err.message });
        console.warn(`[CLEANUP RETRY ${attempts}/${MAX_CLEANUP_RETRIES}] ${fileId} in ${backoffMs}ms:`, err.message);
      }
    }
  }

  if (dbChanged) {
    saveDb();
  }
}

setInterval(runCleanupWorker, CLEANUP_INTERVAL_MS);

// --- Server Routing ---
function getLocalIPs() {
  const ips = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) ips.push(net.address);
    }
  }
  return ips;
}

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
    // Health check + trusted server time
    if (req.method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        serverTime: Date.now(),
        retentionMinutes: 60,
        ordersCount: orders.length,
        uptime: process.uptime(),
      });
      return;
    }

    // Real-time Server-Sent Events (SSE) stream
    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, serverTime: Date.now() })}\n\n`);
      sseClients.add(res);
      const keepAlive = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(keepAlive);
          sseClients.delete(res);
        }
      }, 20000);
      req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(res);
      });
      return;
    }

    // --- Shopkeeper Authentication ---
    if (req.method === 'GET' && pathname === '/api/auth/status') {
      return sendJson(res, 200, {
        ok: true,
        hasAccounts: shopUsers.length > 0,
        accountsCount: shopUsers.length,
      });
    }

    if (req.method === 'POST' && pathname === '/api/auth/register') {
      const { ownerName, shopName, phone, email, shopId, password } = await readJsonBody(req);
      const cleanOwner = String(ownerName || '').trim();
      const cleanShopName = String(shopName || '').trim();
      const cleanMobile = normalizeMobile(phone);
      const cleanEmail = String(email || '').trim().toLowerCase();

      if (cleanOwner.length < 2) return sendJson(res, 400, { ok: false, error: 'Owner name is required' });
      if (!MOBILE_REGEX.test(cleanMobile)) return sendJson(res, 400, { ok: false, error: 'Valid 10-digit mobile number is required' });
      if (!EMAIL_EXT_REGEX.test(cleanEmail) || cleanEmail.includes('..')) {
        return sendJson(res, 400, { ok: false, error: 'Valid email with extension (e.g. .com, .in) is required' });
      }
      if (!password || String(password).length < 6) return sendJson(res, 400, { ok: false, error: 'Password must be at least 6 characters' });
      if (shopUsers.some((u) => u.email === cleanEmail)) return sendJson(res, 409, { ok: false, error: 'Email already registered' });
      if (shopUsers.some((u) => u.phone === cleanMobile)) return sendJson(res, 409, { ok: false, error: 'Mobile number already registered' });

      const salt = crypto.randomBytes(12).toString('hex');
      const newUser = {
        id: `owner_${Date.now()}`,
        ownerName: cleanOwner,
        shopName: cleanShopName || `${cleanOwner}'s Print Shop`,
        email: cleanEmail,
        phone: cleanMobile,
        shopId: String(shopId || 'SHOP-01').trim().toUpperCase(),
        salt,
        passwordHash: hashPass(password, salt),
        createdAt: Date.now(),
      };
      shopUsers.push(newUser);
      const token = crypto.randomBytes(24).toString('hex');
      authSessions.set(token, { userId: newUser.id, createdAt: Date.now() });
      saveDb();

      console.log(`[SHOP REGISTERED] ${newUser.ownerName} (${newUser.email}, ${newUser.phone})`);
      return sendJson(res, 201, {
        ok: true,
        token,
        user: {
          id: newUser.id,
          ownerName: newUser.ownerName,
          shopName: newUser.shopName,
          email: newUser.email,
          phone: newUser.phone,
          shopId: newUser.shopId,
        },
      });
    }

    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const { identifier, password } = await readJsonBody(req);
      const rawId = String(identifier || '').trim();
      const isEmail = rawId.includes('@');
      const cleanEmail = isEmail ? rawId.toLowerCase() : '';
      const cleanMobile = !isEmail ? normalizeMobile(rawId) : '';

      if (!rawId || (isEmail && !EMAIL_EXT_REGEX.test(cleanEmail)) || (!isEmail && !MOBILE_REGEX.test(cleanMobile))) {
        return sendJson(res, 400, { ok: false, errorCode: 'invalidEmailOrMobile', error: 'Enter a valid email (.com/.in) or 10-digit mobile number' });
      }
      if (shopUsers.length === 0) {
        return sendJson(res, 404, { ok: false, errorCode: 'noAccountRegistered', error: 'No account registered yet. Please register first.' });
      }
      const user = shopUsers.find((u) => (isEmail ? u.email === cleanEmail : u.phone === cleanMobile));
      if (!user) {
        return sendJson(res, 404, { ok: false, errorCode: 'notRegistered', error: 'Account not registered. Please register first.' });
      }
      if (hashPass(password || '', user.salt) !== user.passwordHash) {
        return sendJson(res, 401, { ok: false, errorCode: 'wrongPassword', error: 'Incorrect password' });
      }

      const token = crypto.randomBytes(24).toString('hex');
      authSessions.set(token, { userId: user.id, createdAt: Date.now() });
      saveDb();

      return sendJson(res, 200, {
        ok: true,
        token,
        user: {
          id: user.id,
          ownerName: user.ownerName,
          shopName: user.shopName || '',
          email: user.email,
          phone: user.phone,
          shopId: user.shopId,
        },
      });
    }

    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      const authHeader = String(req.headers.authorization || '');
      if (authHeader.startsWith('Bearer ')) {
        authSessions.delete(authHeader.slice(7).trim());
        saveDb();
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && pathname === '/api/auth/change-password') {
      const authed = getAuthUser(req);
      const { email, currentPassword, newPassword } = await readJsonBody(req);
      const cleanEmail = (authed?.email || String(email || '')).trim().toLowerCase();
      const user = shopUsers.find((u) => u.email === cleanEmail);
      if (!user || hashPass(currentPassword || '', user.salt) !== user.passwordHash) {
        return sendJson(res, 401, { ok: false, error: 'Current password incorrect' });
      }
      if (!newPassword || String(newPassword).length < 6) {
        return sendJson(res, 400, { ok: false, error: 'New password must be at least 6 characters' });
      }
      user.salt = crypto.randomBytes(12).toString('hex');
      user.passwordHash = hashPass(newPassword, user.salt);
      saveDb();
      return sendJson(res, 200, { ok: true });
    }

    // --- Document Upload (Private — status UPLOADED, server computes exact 1-hour expiry) ---
    if (req.method === 'POST' && pathname === '/api/files') {
      const id = String(url.searchParams.get('id') || req.headers['x-file-id'] || `file_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '');
      const rawName = url.searchParams.get('name') || req.headers['x-file-name'] || `${id}.bin`;
      const name = decodeURIComponent(String(rawName));
      const ext = path.extname(name).replace(/[^a-zA-Z0-9.]/g, '') || '.bin';
      const contentType = req.headers['content-type'] || 'application/octet-stream';
      const safePath = path.join(UPLOAD_DIR, `${id}${ext}`);
      const uploadedAt = Date.now();
      const expiresAt = uploadedAt + RETENTION_MS; // Trusted server time: EXACTLY 60 minutes

      let size = 0;
      let aborted = false;
      const writeStream = fs.createWriteStream(safePath);
      req.on('data', (chunk) => { size += chunk.length; });
      req.on('aborted', () => {
        aborted = true;
        writeStream.destroy();
        if (fs.existsSync(safePath)) {
          try { fs.unlinkSync(safePath); } catch { /* ignore */ }
        }
      });
      req.pipe(writeStream);
      writeStream.on('finish', () => {
        if (aborted) return;
        filesMeta.set(id, {
          path: safePath,
          name,
          type: contentType,
          size,
          orderId: null,
          docStatus: 'UPLOADED',
          uploadedAt,
          expiresAt,
          deletedAt: null,
        });
        saveDb();
        sendJson(res, 201, {
          ok: true,
          id,
          name,
          size,
          docStatus: 'UPLOADED',
          uploadedAt,
          expiresAt,
        });
      });
      writeStream.on('error', (err) => {
        console.error('Upload error:', err);
        sendJson(res, 500, { ok: false, error: 'Upload failed' });
      });
      return;
    }

    // --- Issue Short-Lived Signed Download URL (AUTHENTICATED SHOPKEEPER ONLY) ---
    if (req.method === 'POST' && /^\/api\/files\/[^/]+\/signed-url$/.test(pathname)) {
      const user = getAuthUser(req);
      if (!user) {
        return sendJson(res, 401, { ok: false, error: 'Shopkeeper authentication required' });
      }
      runCleanupWorker();
      const id = decodeURIComponent(pathname.split('/')[3]);
      const meta = filesMeta.get(id);
      if (!meta || meta.docStatus === 'EXPIRED' || meta.docStatus === 'DELETED') {
        return sendJson(res, 410, { ok: false, error: 'Expired – Document Automatically Deleted' });
      }
      const now = Date.now();
      if (meta.expiresAt && now >= meta.expiresAt) {
        runCleanupWorker();
        return sendJson(res, 410, { ok: false, error: 'Expired – Document Automatically Deleted' });
      }
      if (!meta.path || !fs.existsSync(meta.path)) {
        return sendJson(res, 410, { ok: false, error: 'Document no longer available' });
      }

      // Signed URL expires in 2 minutes OR at the document's 1-hour expiry, whichever comes first
      const signedExp = Math.min(now + SIGNED_URL_TTL_MS, meta.expiresAt);
      const sig = signFileUrl(id, signedExp);
      const base = PUBLIC_URL || `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
      return sendJson(res, 200, {
        ok: true,
        url: `${base}/api/files/${encodeURIComponent(id)}?exp=${signedExp}&sig=${sig}`,
        signedUrlExpiresAt: signedExp,
        documentExpiresAt: meta.expiresAt,
      });
    }

    // --- Private File Download / Preview (REQUIRES VALID SHORT-LIVED SIGNED URL + NOT EXPIRED) ---
    if (req.method === 'GET' && pathname.startsWith('/api/files/')) {
      runCleanupWorker();
      const id = decodeURIComponent(pathname.replace('/api/files/', ''));
      const sig = url.searchParams.get('sig');
      const exp = Number(url.searchParams.get('exp'));

      // Enforce API/storage authorization layer
      if (!verifyFileSignature(id, exp, sig)) {
        return sendJson(res, 403, { ok: false, error: 'Invalid or expired download link' });
      }

      const meta = filesMeta.get(id);
      if (!meta || meta.docStatus === 'EXPIRED' || meta.docStatus === 'DELETED') {
        return sendJson(res, 410, { ok: false, error: 'Expired – Document Automatically Deleted' });
      }
      if (meta.expiresAt && Date.now() >= meta.expiresAt) {
        runCleanupWorker();
        return sendJson(res, 410, { ok: false, error: 'Expired – Document Automatically Deleted' });
      }
      if (!meta.path || !fs.existsSync(meta.path)) {
        return sendJson(res, 410, { ok: false, error: 'Expired – Document Automatically Deleted' });
      }

      const disposition = url.searchParams.get('download') === '1' ? 'attachment' : 'inline';
      res.writeHead(200, {
        'Content-Type': meta.type,
        'Content-Disposition': `${disposition}; filename="${meta.name.replace(/"/g, '')}"`,
        'Cache-Control': 'no-store, no-cache, must-revalidate, private',
        'X-Document-Expires-At': String(meta.expiresAt),
      });
      fs.createReadStream(meta.path).pipe(res);
      return;
    }

    // --- Customer: Submit New Order (Trusted server time sets 60-min expiry) ---
    if (req.method === 'POST' && pathname === '/api/orders') {
      const body = await readJsonBody(req);
      const serverNow = Date.now();
      const expiresAt = serverNow + RETENTION_MS; // ALWAYS strictly 1 hour (60 min) by server clock
      tokenSeq += 1;
      const orderId = body.id || `ord_${serverNow}_${crypto.randomBytes(3).toString('hex')}`;

      const items = (body.items || []).map((doc) => {
        const meta = doc.fileId ? filesMeta.get(doc.fileId) : null;
        if (meta) {
          meta.orderId = orderId;
          meta.docStatus = 'AVAILABLE';
          meta.expiresAt = expiresAt;
          filesMeta.set(doc.fileId, meta);
        }
        return {
          ...doc,
          docStatus: meta ? 'AVAILABLE' : 'UPLOADED',
          expiresAt,
          deletedAt: null,
        };
      });

      const order = {
        ...body,
        id: orderId,
        token: `P-${tokenSeq}`,
        status: 'WAITING', // Never auto-complete!
        statusReason: '',
        isPaid: false, // Never auto-pay!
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
      saveDb();
      const cleanOrder = sanitizeOrderForPublic(order);
      console.log(`[NEW ORDER] #${order.token} | ${order.customerName} | ${items.length} file(s) | ₹${order.totalAmount} | Expires: ${new Date(expiresAt).toLocaleTimeString()}`);
      broadcastEvent('order_created', { order: cleanOrder });
      return sendJson(res, 201, cleanOrder);
    }

    // --- Customer: Track Single Order by Token (NO raw file download URLs) ---
    if (req.method === 'GET' && pathname.startsWith('/api/orders/track/')) {
      runCleanupWorker();
      const token = decodeURIComponent(pathname.replace('/api/orders/track/', '')).toUpperCase();
      const found = orders.find((o) => o.token.toUpperCase() === token);
      if (!found) return sendJson(res, 404, { ok: false, error: 'Token not found' });
      return sendJson(res, 200, { ok: true, order: sanitizeOrderForPublic(found) });
    }

    // --- Shopkeeper: List All Orders (AUTHENTICATED) ---
    if (req.method === 'GET' && pathname === '/api/orders') {
      const user = getAuthUser(req);
      if (!user) {
        return sendJson(res, 401, { ok: false, error: 'Shopkeeper login required to view orders' });
      }
      runCleanupWorker();
      return sendJson(res, 200, {
        ok: true,
        serverTime: Date.now(),
        orders: orders.map(sanitizeOrderForPublic),
      });
    }

    // --- Update Order Status / Reason / Paid Flag ---
    if (req.method === 'PATCH' && pathname.startsWith('/api/orders/')) {
      const id = decodeURIComponent(pathname.replace('/api/orders/', ''));
      const patch = await readJsonBody(req);
      const user = getAuthUser(req);
      const isCustomerCancel = !user && patch.status === 'CANCELLED';

      if (!user && !isCustomerCancel) {
        return sendJson(res, 401, { ok: false, error: 'Shopkeeper authentication required' });
      }

      if (patch.status && !VALID_ORDER_STATUSES.has(patch.status)) {
        return sendJson(res, 400, { ok: false, error: `Invalid status: ${patch.status}` });
      }

      let updated = null;
      orders = orders.map((o) => {
        if (o.id !== id) return o;
        if (isCustomerCancel && !['WAITING', 'ACCEPTED'].includes(o.status)) {
          return o;
        }
        const now = Date.now();
        const nextHistory = Array.isArray(o.statusHistory) ? [...o.statusHistory] : [];
        if (patch.status && patch.status !== o.status) {
          nextHistory.push({
            status: patch.status,
            at: now,
            note: patch.statusReason || '',
          });
        }
        // NOTE: Completing an order does NOT delete the file early; and never auto-marks PAID
        updated = {
          ...o,
          ...(patch.status ? { status: patch.status } : {}),
          ...(typeof patch.statusReason === 'string' ? { statusReason: patch.statusReason.trim() } : {}),
          ...(typeof patch.isPaid === 'boolean' && user ? { isPaid: patch.isPaid } : {}),
          statusHistory: nextHistory,
          updatedAt: now,
        };
        return updated;
      });

      if (!updated) return sendJson(res, 404, { ok: false, error: 'Order not found or cannot be updated' });
      saveDb();
      const clean = sanitizeOrderForPublic(updated);
      broadcastEvent('order_updated', { order: clean });
      return sendJson(res, 200, clean);
    }

    // --- Shopkeeper: Manually Delete an Order's Document File (keeps order metadata!) ---
    if (req.method === 'DELETE' && /^\/api\/orders\/[^/]+\/documents$/.test(pathname)) {
      const user = getAuthUser(req);
      if (!user) return sendJson(res, 401, { ok: false, error: 'Shopkeeper authentication required' });
      const id = decodeURIComponent(pathname.split('/')[3]);
      const order = orders.find((o) => o.id === id);
      if (!order) return sendJson(res, 404, { ok: false, error: 'Order not found' });

      const now = Date.now();
      for (const doc of order.items || []) {
        if (doc.fileId) {
          try {
            physicallyDeleteFile(doc.fileId);
            const meta = filesMeta.get(doc.fileId);
            if (meta) {
              meta.docStatus = 'DELETED';
              meta.deletedAt = now;
              meta.path = null;
            }
          } catch (err) {
            console.warn('Manual doc delete queued:', err.message);
            cleanupQueue.set(doc.fileId, { attempts: 0, nextAttemptAt: now, orderId: order.id });
          }
        }
        doc.docStatus = 'DELETED';
        doc.deletedAt = now;
      }
      order.fileExpired = true;
      order.updatedAt = now;
      saveDb();
      const clean = sanitizeOrderForPublic(order);
      broadcastEvent('doc_expired', { orderId: order.id, token: order.token, order: clean });
      return sendJson(res, 200, { ok: true, order: clean });
    }

    // --- Shopkeeper: Delete Order Record ---
    if (req.method === 'DELETE' && pathname.startsWith('/api/orders/')) {
      const user = getAuthUser(req);
      if (!user) return sendJson(res, 401, { ok: false, error: 'Shopkeeper authentication required' });
      const id = decodeURIComponent(pathname.replace('/api/orders/', ''));
      const removed = orders.find((o) => o.id === id);
      if (removed) {
        for (const doc of removed.items || []) {
          if (doc.fileId) {
            try {
              physicallyDeleteFile(doc.fileId);
              filesMeta.delete(doc.fileId);
            } catch {
              // ignore
            }
          }
        }
      }
      orders = orders.filter((o) => o.id !== id);
      saveDb();
      broadcastEvent('order_deleted', { orderId: id });
      return sendJson(res, 200, { ok: true });
    }

    // Serve built Customer Web Upload Page / assets directly so ANY phone camera QR scan works!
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

// Disable HTTP timeouts so very large documents (100MB-1GB+) upload cleanly over slow networks
server.requestTimeout = 0;
server.headersTimeout = 0;

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLocalIPs();
  console.log('\n====================================================');
  console.log('  PrintQR Cloud-Ready Server (1-Hour Auto-Delete)');
  console.log('====================================================');
  console.log(`  Port:       ${PORT}`);
  console.log('  Retention:  EXACTLY 60 minutes (server clock)');
  console.log('  Security:   Signed URLs (2m TTL) + Auth required');
  if (PUBLIC_URL) {
    console.log(`  Public URL: ${PUBLIC_URL}`);
  } else {
    console.log(`  Local:      http://localhost:${PORT}`);
    ips.forEach((ip) => console.log(`  LAN IP:     http://${ip}:${PORT}`));
  }
  console.log('====================================================\n');
});
