import { resolveApiBaseUrl } from './apiConfig.js';

const USERS_KEY = 'printqr_shop_users_v2';
const SESSION_KEY = 'printqr_shop_session_v2';

// Validation helpers
const EMAIL_EXT_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,10}$/;
const MOBILE_REGEX = /^[6-9]\d{9}$/;

export function normalizeMobile(input) {
  let digits = String(input || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits;
}

export function isValidEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return false;
  if (!EMAIL_EXT_REGEX.test(clean)) return false;
  if (clean.includes('..')) return false;
  return true;
}

export function isValidMobile(phone) {
  const digits = normalizeMobile(phone);
  return MOBILE_REGEX.test(digits);
}

// Pure JS fallback hash in case crypto.subtle is unavailable on plain HTTP LAN URLs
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
    // fall through to fallback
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
    if (!session || !session.email || !session.phone) return null;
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
  if (apiBase !== null && current?.token) {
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

export async function loginShopkeeper({ identifier, password, remember = true, serverUrl = '' }) {
  const rawId = String(identifier || '').trim();
  const cleanPass = String(password || '');

  if (!rawId) {
    return { ok: false, field: 'identifier', errorCode: 'identifierRequired' };
  }

  const isEmailInput = rawId.includes('@');
  const cleanEmail = isEmailInput ? rawId.toLowerCase() : '';
  const cleanMobile = !isEmailInput ? normalizeMobile(rawId) : '';

  if (isEmailInput && !isValidEmail(cleanEmail)) {
    return { ok: false, field: 'identifier', errorCode: 'invalidEmail' };
  }
  if (!isEmailInput && !isValidMobile(cleanMobile)) {
    return { ok: false, field: 'identifier', errorCode: 'invalidEmailOrMobile' };
  }
  if (!cleanPass) {
    return { ok: false, field: 'password', errorCode: 'passwordRequired' };
  }

  // ALWAYS try central backend first so a shopkeeper can Sign In from ANY device/browser!
  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase !== null) {
    try {
      const res = await fetch(`${apiBase}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: isEmailInput ? cleanEmail : cleanMobile, password: cleanPass }),
      });
      const ct = res.headers.get('content-type') || '';
      const isJsonApi = ct.includes('application/json');

      if (res.ok && isJsonApi) {
        const data = await res.json();
        const session = {
          userId: data.user.id,
          ownerName: data.user.ownerName,
          email: data.user.email,
          phone: data.user.phone,
          shopId: data.user.shopId || '',
          token: data.token,
          loginAt: Date.now(),
          viaServer: true,
        };
        persistSession(session, remember);

        // Cache locally so offline sign-in on this device also works later
        const users = loadUsers();
        if (!users.some((u) => u.email === data.user.email)) {
          const salt = makeSalt();
          const passwordHash = await hashPassword(cleanPass, salt);
          saveUsers([
            ...users,
            {
              id: data.user.id,
              ownerName: data.user.ownerName,
              email: data.user.email,
              phone: data.user.phone,
              shopId: data.user.shopId || '',
              salt,
              passwordHash,
              createdAt: Date.now(),
            },
          ]);
        }

        const shopPatch = data.user.shopName
          ? {
              shopName: data.user.shopName,
              shopId: data.user.shopId || 'SHOP-01',
              phone: data.user.phone,
            }
          : null;

        return { ok: true, session, shopPatch };
      } else if (isJsonApi && (res.status === 401 || res.status === 404 || res.status === 400)) {
        // Real JSON response from our PrintQR backend — still check local cache only for offline-registered accounts
        const users = loadUsers();
        const localMatch = users.find((u) =>
          isEmailInput ? u.email === cleanEmail : u.phone === cleanMobile
        );
        if (!localMatch) {
          const errData = await res.json().catch(() => ({}));
          if (errData?.errorCode) {
            return { ok: false, errorCode: errData.errorCode, error: errData.error };
          }
        }
      }
      // If Vercel static site returned 404 HTML (no backend deployed on this origin),
      // gracefully fall through to local account check instead of showing a fake "Invalid password"!
    } catch {
      // Backend unreachable — fall back to local cache
    }
  }

  const users = loadUsers();
  if (users.length === 0) {
    return { ok: false, errorCode: 'noAccountRegistered' };
  }

  const match = users.find((u) =>
    isEmailInput ? u.email === cleanEmail : u.phone === cleanMobile
  );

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
    email: match.email,
    phone: match.phone,
    shopId: match.shopId || '',
    loginAt: Date.now(),
    viaServer: false,
  };
  persistSession(session, remember);
  return { ok: true, session, shopPatch: null };
}

export async function registerShopkeeper({
  ownerName,
  shopName,
  phone,
  email,
  password,
  confirmPassword,
  remember = true,
  serverUrl = '',
}) {
  const cleanOwner = String(ownerName || '').trim();
  const cleanShopName = String(shopName || '').trim();
  const cleanMobile = normalizeMobile(phone);
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPass = String(password || '');
  const cleanConfirm = String(confirmPassword ?? cleanPass);

  const fieldErrors = {};
  if (cleanOwner.length < 2) fieldErrors.ownerName = 'ownerNameRequired';
  if (cleanShopName.length < 2) fieldErrors.shopName = 'shopNameRequired';
  if (!cleanMobile) {
    fieldErrors.phone = 'mobileRequired';
  } else if (!isValidMobile(cleanMobile)) {
    fieldErrors.phone = 'invalidMobile';
  }
  if (!cleanEmail) {
    fieldErrors.email = 'emailRequired';
  } else if (!isValidEmail(cleanEmail)) {
    fieldErrors.email = 'invalidEmail';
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

  // Register on central backend first so this account works from ANY device/browser!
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
          ownerName: cleanOwner,
          shopName: cleanShopName,
          phone: cleanMobile,
          email: cleanEmail,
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
        const errData = await res.json().catch(() => ({}));
        const msg = String(errData.error || '');
        if (/email/i.test(msg)) return { ok: false, fieldErrors: { email: 'emailAlreadyExists' } };
        if (/mobile/i.test(msg)) return { ok: false, fieldErrors: { phone: 'mobileAlreadyExists' } };
        return { ok: false, error: msg || 'Email or mobile already registered.' };
      } else if (isJsonApi && res.status === 400) {
        const errData = await res.json().catch(() => ({}));
        return { ok: false, error: errData.error || 'Invalid registration details.' };
      }
    } catch {
      // backend offline — fall back to local registration
    }
  }

  // Only block local duplicates if not already validated by central server
  const users = loadUsers();
  if (!viaServer) {
    if (users.some((u) => u.email === cleanEmail)) {
      return { ok: false, fieldErrors: { email: 'emailAlreadyExists' } };
    }
    if (users.some((u) => u.phone === cleanMobile)) {
      return { ok: false, fieldErrors: { phone: 'mobileAlreadyExists' } };
    }
  }

  const salt = makeSalt();
  const passwordHash = await hashPassword(cleanPass, salt);
  const newUser = {
    id: serverUserId || `owner_${Date.now()}`,
    ownerName: cleanOwner,
    email: cleanEmail,
    phone: cleanMobile,
    shopId: generatedShopId,
    salt,
    passwordHash,
    createdAt: Date.now(),
  };

  // Update or insert local cache
  const nextUsers = [...users.filter((u) => u.email !== cleanEmail && u.phone !== cleanMobile), newUser];
  saveUsers(nextUsers);

  const session = {
    userId: newUser.id,
    ownerName: newUser.ownerName,
    email: newUser.email,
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

export async function changeShopkeeperPassword({ email, currentPassword, newPassword, serverUrl = '' }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!newPassword || String(newPassword).length < 6) {
    return { ok: false, errorCode: 'passwordMin6', error: 'New password must be at least 6 characters.' };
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
        body: JSON.stringify({ email: cleanEmail, currentPassword, newPassword }),
      });
      if (res.status === 401) {
        return { ok: false, errorCode: 'wrongPassword', error: 'Current password is incorrect.' };
      }
      if (!res.ok && res.status === 400) {
        const d = await res.json().catch(() => ({}));
        return { ok: false, error: d.error || 'Could not update password.' };
      }
    } catch {
      // fall through to local update
    }
  }

  const users = loadUsers();
  const idx = users.findIndex((u) => u.email === cleanEmail);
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
