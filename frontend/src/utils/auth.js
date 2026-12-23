import { supabase, isSupabaseConfigured } from './supabaseClient.js';
import { resolveApiBaseUrl } from './apiConfig.js';

const USERS_KEY = 'printqr_shop_users_v3';
const SESSION_KEY = 'printqr_shop_session_v3';

const MOBILE_REGEX = /^[6-9]\d{9}$/;

export function normalizeMobile(input) {
  let digits = String(input || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits.slice(0, 10);
}

export function isValidMobile(phone) {
  return MOBILE_REGEX.test(normalizeMobile(phone));
}

function simpleFallbackHash(str) {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

async function hashPassword(password, salt) {
  const input = `${salt}:${password}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoded = new TextEncoder().encode(input);
      const buf = await crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // fallback for plain HTTP
  }
  return `fb_${simpleFallbackHash(input)}_${simpleFallbackHash(input + salt)}`;
}

function makeSalt() {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const arr = new Uint8Array(12);
    crypto.getRandomValues(arr);
    return Array.from(arr)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function loadUsers() {
  try {
    const raw = localStorage.getItem(USERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveUsers(users) {
  localStorage.setItem(USERS_KEY, JSON.stringify(users));
}

export function hasRegisteredShopkeeper() {
  return loadUsers().length > 0;
}

export async function checkServerAuthStatus(serverUrl = '') {
  // 1. Check Supabase cloud database first (real select, not head:true, so missing tables are detected accurately!)
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('shops')
        .select('id')
        .limit(1);
      if (!error && Array.isArray(data)) {
        return {
          reachable: true,
          viaSupabase: true,
          hasAccounts: data.length > 0 || hasRegisteredShopkeeper(),
        };
      }
      if (
        error &&
        (error.code === '42P01' ||
          error.code === 'PGRST205' ||
          /Could not find the table|relation .*shops.* does not exist/i.test(error.message || ''))
      ) {
        return {
          reachable: false,
          needsSchema: true,
          hasAccounts: hasRegisteredShopkeeper(),
        };
      }
    } catch {
      // fall through
    }
  }

  // 2. Fallback: Node.js backend API
  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase === null) return { reachable: false, hasAccounts: hasRegisteredShopkeeper() };
  try {
    const res = await fetch(`${apiBase}/api/auth/status`, { cache: 'no-store' });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) {
      return { reachable: false, hasAccounts: hasRegisteredShopkeeper() };
    }
    const data = await res.json();
    if (!data?.ok) return { reachable: false, hasAccounts: hasRegisteredShopkeeper() };
    return { reachable: true, hasAccounts: Boolean(data.hasAccounts) || hasRegisteredShopkeeper() };
  } catch {
    return { reachable: false, hasAccounts: hasRegisteredShopkeeper() };
  }
}

export function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (!session || !session.phone) return null;
    return session;
  } catch {
    return null;
  }
}

function persistSession(session, remember = true) {
  const raw = JSON.stringify(session);
  if (remember) {
    localStorage.setItem(SESSION_KEY, raw);
    sessionStorage.removeItem(SESSION_KEY);
  } else {
    sessionStorage.setItem(SESSION_KEY, raw);
    localStorage.removeItem(SESSION_KEY);
  }
}

export async function clearSession(serverUrl = '') {
  const current = loadSession();
  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase !== null && current?.token && !current?.viaSupabase) {
    try {
      await fetch(`${apiBase}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${current.token}` },
      });
    } catch { /* ignore */ }
  }
  localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(SESSION_KEY);
}

export async function loginShopkeeper({ phone, password, remember = true, serverUrl = '' }) {
  const cleanMobile = normalizeMobile(phone);
  const cleanPass = String(password || '');

  if (!cleanMobile) {
    return { ok: false, field: 'phone', errorCode: 'mobileRequired' };
  }
  if (!isValidMobile(cleanMobile)) {
    return { ok: false, field: 'phone', errorCode: 'invalidMobile' };
  }
  if (!cleanPass) {
    return { ok: false, field: 'password', errorCode: 'passwordRequired' };
  }

  // 1. Supabase Cloud Login (Works across Mobile, Laptop, Vercel, Android APK!)
  if (isSupabaseConfigured && supabase) {
    try {
      const { data: row, error } = await supabase
        .from('shops')
        .select('*')
        .eq('phone', cleanMobile)
        .maybeSingle();

      if (!error) {
        if (!row) {
          return { ok: false, field: 'phone', errorCode: 'notRegistered' };
        }
        const attemptHash = await hashPassword(cleanPass, row.salt);
        if (attemptHash !== row.password_hash) {
          return { ok: false, field: 'password', errorCode: 'wrongPassword' };
        }
        const session = {
          userId: row.id,
          ownerName: row.owner_name,
          phone: row.phone,
          shopId: row.shop_id,
          loginAt: Date.now(),
          viaSupabase: true,
        };
        persistSession(session, remember);

        const shopPatch = {
          shopId: row.shop_id,
          shopName: row.shop_name,
          phone: row.phone,
          address: row.address || '',
          isOpen: row.is_open !== false,
          ...(row.rates ? { rates: row.rates } : {}),
        };
        return { ok: true, session, shopPatch };
      }
    } catch {
      // fall through if network or schema not ready
    }
  }

  // 2. Fallback: Node.js backend API
  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase !== null) {
    try {
      const res = await fetch(`${apiBase}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: cleanMobile, password: cleanPass }),
      });
      const ct = res.headers.get('content-type') || '';
      const isJsonApi = ct.includes('application/json');

      if (res.ok && isJsonApi) {
        const data = await res.json();
        const session = {
          userId: data.user.id,
          ownerName: data.user.ownerName,
          phone: data.user.phone,
          shopId: data.user.shopId || '',
          token: data.token,
          loginAt: Date.now(),
          viaServer: true,
        };
        persistSession(session, remember);
        const shopPatch = data.user.shopName
          ? { shopName: data.user.shopName, shopId: data.user.shopId || 'SHOP-01', phone: data.user.phone }
          : null;
        return { ok: true, session, shopPatch };
      } else if (isJsonApi && (res.status === 401 || res.status === 404 || res.status === 400)) {
        const localMatch = loadUsers().find((u) => u.phone === cleanMobile);
        if (!localMatch) {
          const errData = await res.json().catch(() => ({}));
          if (errData?.errorCode) {
            return { ok: false, errorCode: errData.errorCode, error: errData.error };
          }
        }
      }
    } catch {
      // fall through
    }
  }

  // 3. Offline local fallback
  const users = loadUsers();
  if (users.length === 0) {
    return { ok: false, errorCode: 'noAccountRegistered' };
  }
  const match = users.find((u) => u.phone === cleanMobile);
  if (!match) {
    return { ok: false, errorCode: 'notRegistered' };
  }
  const attemptHash = await hashPassword(cleanPass, match.salt);
  if (attemptHash !== match.passwordHash) {
    return { ok: false, field: 'password', errorCode: 'wrongPassword' };
  }
  const session = {
    userId: match.id,
    ownerName: match.ownerName,
    phone: match.phone,
    shopId: match.shopId || '',
    loginAt: Date.now(),
    viaServer: false,
  };
  persistSession(session, remember);
  return { ok: true, session, shopPatch: null };
}

export async function registerShopkeeper({
  shopName,
  ownerName,
  phone,
  password,
  confirmPassword,
  remember = true,
  serverUrl = '',
}) {
  const cleanShopName = String(shopName || '').trim();
  const cleanOwner = String(ownerName || '').trim();
  const cleanMobile = normalizeMobile(phone);
  const cleanPass = String(password || '');
  const cleanConfirm = String(confirmPassword ?? cleanPass);

  const fieldErrors = {};
  if (cleanShopName.length < 2) fieldErrors.shopName = 'shopNameRequired';
  if (cleanOwner.length < 2) fieldErrors.ownerName = 'ownerNameRequired';
  if (!cleanMobile) {
    fieldErrors.phone = 'mobileRequired';
  } else if (!isValidMobile(cleanMobile)) {
    fieldErrors.phone = 'invalidMobile';
  }
  if (!cleanPass || cleanPass.length < 6) {
    fieldErrors.password = 'passwordMin6';
  }
  if (cleanPass !== cleanConfirm) {
    fieldErrors.confirmPassword = 'passwordMismatch';
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  const generatedShopId =
    (cleanShopName.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'SHOP') +
    '-' +
    String(Math.floor(100 + Math.random() * 900));

  const salt = makeSalt();
  const passwordHash = await hashPassword(cleanPass, salt);
  const newId = `owner_${Date.now()}`;

  // 1. Supabase Cloud Registration (shared across ALL devices!)
  if (isSupabaseConfigured && supabase) {
    try {
      const { error } = await supabase.from('shops').insert({
        id: newId,
        shop_id: generatedShopId,
        shop_name: cleanShopName,
        owner_name: cleanOwner,
        phone: cleanMobile,
        salt,
        password_hash: passwordHash,
        is_open: true,
      });

      if (!error) {
        const session = {
          userId: newId,
          ownerName: cleanOwner,
          phone: cleanMobile,
          shopId: generatedShopId,
          loginAt: Date.now(),
          viaSupabase: true,
        };
        persistSession(session, remember);
        saveUsers([
          ...loadUsers().filter((u) => u.phone !== cleanMobile),
          { id: newId, ownerName: cleanOwner, phone: cleanMobile, shopId: generatedShopId, salt, passwordHash, createdAt: Date.now() },
        ]);
        return {
          ok: true,
          session,
          shopPatch: { shopName: cleanShopName, shopId: generatedShopId, phone: cleanMobile },
        };
      }

      if (error.code === '23505') {
        return { ok: false, fieldErrors: { phone: 'mobileAlreadyExists' } };
      }
      // If table not created yet, inform clearly
      if (error.code === '42P01' || /relation .*shops.* does not exist/i.test(error.message || '')) {
        console.warn('Supabase shops table missing — run supabase/schema.sql in SQL Editor.');
      }
    } catch {
      // fall through
    }
  }

  // 2. Fallback: Node.js backend API
  let serverToken = '';
  let serverUserId = '';
  let viaServer = false;
  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase !== null) {
    try {
      const res = await fetch(`${apiBase}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shopName: cleanShopName,
          ownerName: cleanOwner,
          phone: cleanMobile,
          shopId: generatedShopId,
          password: cleanPass,
        }),
      });
      const ct = res.headers.get('content-type') || '';
      const isJsonApi = ct.includes('application/json');
      if (res.ok && isJsonApi) {
        const data = await res.json();
        serverToken = data.token || '';
        serverUserId = data.user?.id || '';
        viaServer = true;
      } else if (isJsonApi && res.status === 409) {
        return { ok: false, fieldErrors: { phone: 'mobileAlreadyExists' } };
      }
    } catch {
      // fall through
    }
  }

  // 3. Local cache fallback
  const users = loadUsers();
  if (!viaServer && users.some((u) => u.phone === cleanMobile)) {
    return { ok: false, fieldErrors: { phone: 'mobileAlreadyExists' } };
  }

  const newUser = {
    id: serverUserId || newId,
    ownerName: cleanOwner,
    phone: cleanMobile,
    shopId: generatedShopId,
    salt,
    passwordHash,
    createdAt: Date.now(),
  };
  saveUsers([...users.filter((u) => u.phone !== cleanMobile), newUser]);

  const session = {
    userId: newUser.id,
    ownerName: newUser.ownerName,
    phone: newUser.phone,
    shopId: newUser.shopId,
    token: serverToken,
    loginAt: Date.now(),
    viaServer,
  };
  persistSession(session, remember);
  return {
    ok: true,
    session,
    shopPatch: { shopName: cleanShopName, shopId: generatedShopId, phone: cleanMobile },
  };
}

export async function changeShopkeeperPassword({ phone, currentPassword, newPassword, serverUrl = '' }) {
  const cleanMobile = normalizeMobile(phone);
  if (!newPassword || String(newPassword).length < 6) {
    return { ok: false, errorCode: 'passwordMin6', error: 'New password must be at least 6 characters.' };
  }

  if (isSupabaseConfigured && supabase) {
    try {
      const { data: row, error } = await supabase
        .from('shops')
        .select('id, salt, password_hash')
        .eq('phone', cleanMobile)
        .maybeSingle();
      if (!error && row) {
        const oldHash = await hashPassword(String(currentPassword || ''), row.salt);
        if (oldHash !== row.password_hash) {
          return { ok: false, errorCode: 'wrongPassword', error: 'Current password is incorrect.' };
        }
        const newSalt = makeSalt();
        const newHash = await hashPassword(newPassword, newSalt);
        const { error: updErr } = await supabase
          .from('shops')
          .update({ salt: newSalt, password_hash: newHash })
          .eq('id', row.id);
        if (!updErr) return { ok: true };
      }
    } catch {
      // fall through
    }
  }

  const apiBase = resolveApiBaseUrl(serverUrl);
  const session = loadSession();
  if (apiBase !== null) {
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (session?.token) headers.Authorization = `Bearer ${session.token}`;
      const res = await fetch(`${apiBase}/api/auth/change-password`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ phone: cleanMobile, currentPassword, newPassword }),
      });
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json') && res.status === 401) {
        return { ok: false, errorCode: 'wrongPassword', error: 'Current password is incorrect.' };
      }
    } catch {
      // fall through
    }
  }

  const users = loadUsers();
  const idx = users.findIndex((u) => u.phone === cleanMobile);
  if (idx !== -1) {
    const user = users[idx];
    const oldHash = await hashPassword(String(currentPassword || ''), user.salt);
    if (oldHash !== user.passwordHash) {
      return { ok: false, errorCode: 'wrongPassword', error: 'Current password is incorrect.' };
    }
    const newSalt = makeSalt();
    const newHash = await hashPassword(newPassword, newSalt);
    users[idx] = { ...user, salt: newSalt, passwordHash: newHash };
    saveUsers(users);
  }

  return { ok: true };
}
