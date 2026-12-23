import { resolveApiBaseUrl } from './apiConfig.js';

const SESSION_KEY = 'printqr_shop_session_v4';
const MOBILE_REGEX = /^[6-9]\d{9}$/;

export function normalizeMobile(input) {
  let digits = String(input || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits.slice(0, 10);
}

export function isValidMobile(phone) {
  return MOBILE_REGEX.test(normalizeMobile(phone));
}

export function hasRegisteredShopkeeper() {
  // Always determined by the secure backend server (never trusting client localStorage)
  return false;
}

export async function checkServerAuthStatus(serverUrl = '') {
  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase === null) return { reachable: false, hasAccounts: false };
  try {
    const res = await fetch(`${apiBase}/api/auth/status`, { cache: 'no-store' });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) return { reachable: false, hasAccounts: false };
    const data = await res.json();
    if (!data?.ok) return { reachable: false, hasAccounts: false };
    return {
      reachable: true,
      storageMode: data.storageMode || 'local',
      hasAccounts: Boolean(data.hasAccounts),
    };
  } catch {
    return { reachable: false, hasAccounts: false };
  }
}

export function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (!session || !session.phone || !session.token) return null;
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

export async function loginShopkeeper({ phone, password, remember = true, serverUrl = '' }) {
  const cleanMobile = normalizeMobile(phone);
  const cleanPass = String(password || '');

  if (!cleanMobile) return { ok: false, field: 'phone', errorCode: 'mobileRequired' };
  if (!isValidMobile(cleanMobile)) return { ok: false, field: 'phone', errorCode: 'invalidMobile' };
  if (!cleanPass) return { ok: false, field: 'password', errorCode: 'passwordRequired' };

  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase === null) return { ok: false, error: 'Backend server URL is not configured.' };

  try {
    const res = await fetch(`${apiBase}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: cleanMobile, password: cleanPass }),
    });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      return { ok: false, error: 'Backend API not found on this URL. Please deploy backend/ and set VITE_API_URL.' };
    }
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, errorCode: data.errorCode || 'invalidCredentials', error: data.error };
    }

    const session = {
      userId: data.user.id,
      ownerName: data.user.ownerName,
      phone: data.user.phone,
      shopId: data.user.shopId,
      token: data.token,
      loginAt: Date.now(),
    };
    persistSession(session, remember);

    const shopPatch = {
      shopId: data.user.shopId,
      shopName: data.user.shopName,
      phone: data.user.phone,
      address: data.user.address || '',
      isOpen: data.user.isOpen !== false,
      ...(data.user.rates ? { rates: data.user.rates } : {}),
    };
    return { ok: true, session, shopPatch };
  } catch {
    return { ok: false, error: 'Could not reach backend server. Make sure backend is running.' };
  }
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
  if (!cleanMobile) fieldErrors.phone = 'mobileRequired';
  else if (!isValidMobile(cleanMobile)) fieldErrors.phone = 'invalidMobile';
  if (!cleanPass || cleanPass.length < 6) fieldErrors.password = 'passwordMin6';
  if (cleanPass !== cleanConfirm) fieldErrors.confirmPassword = 'passwordMismatch';

  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };

  const generatedShopId =
    (cleanShopName.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'SHOP') +
    '-' +
    String(Math.floor(100 + Math.random() * 900));

  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase === null) return { ok: false, error: 'Backend server URL is not configured.' };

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
    if (!ct.includes('application/json')) {
      return { ok: false, error: 'Backend API not found on this URL. Please deploy backend/ and set VITE_API_URL.' };
    }
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 409) return { ok: false, fieldErrors: { phone: 'mobileAlreadyExists' } };
      return { ok: false, error: data.error || 'Registration failed.' };
    }

    const session = {
      userId: data.user.id,
      ownerName: data.user.ownerName,
      phone: data.user.phone,
      shopId: data.user.shopId,
      token: data.token,
      loginAt: Date.now(),
    };
    persistSession(session, remember);

    return {
      ok: true,
      session,
      shopPatch: {
        shopId: data.user.shopId,
        shopName: data.user.shopName,
        phone: data.user.phone,
        address: data.user.address || '',
        isOpen: data.user.isOpen !== false,
        ...(data.user.rates ? { rates: data.user.rates } : {}),
      },
    };
  } catch {
    return { ok: false, error: 'Could not reach backend server. Make sure backend is running.' };
  }
}

export async function changeShopkeeperPassword({ currentPassword, newPassword, serverUrl = '' }) {
  if (!newPassword || String(newPassword).length < 6) {
    return { ok: false, errorCode: 'passwordMin6', error: 'New password must be at least 6 characters.' };
  }
  const session = loadSession();
  const apiBase = resolveApiBaseUrl(serverUrl);
  if (apiBase === null || !session?.token) {
    return { ok: false, error: 'Shopkeeper login required.' };
  }

  try {
    const res = await fetch(`${apiBase}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.token}`,
      },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return { ok: false, error: 'Backend API unavailable.' };
    const data = await res.json();
    if (!res.ok) return { ok: false, errorCode: res.status === 401 ? 'wrongPassword' : 'error', error: data.error };
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not reach backend server.' };
  }
}
