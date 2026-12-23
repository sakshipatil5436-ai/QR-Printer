/**
 * Resolves the active backend API base URL so register/login/orders work from ANY device:
 * 1. Explicit shop.serverUrl (from Settings -> Online Server URL)
 * 2. Build-time VITE_API_URL env var (perfect for Vercel frontend + Render backend!)
 * 3. When served from the Node backend itself (same origin), use window.location.origin
 * 4. When in Vite dev (localhost:5173), return '' so relative /api uses Vite proxy -> :4100
 */
export function resolveApiBaseUrl(explicitServerUrl = '') {
  const clean = String(explicitServerUrl || '').trim().replace(/\/+$/, '');
  if (clean) return clean;

  // Support Vercel / Vite environment variable (e.g. VITE_API_URL=https://printqr-backend.onrender.com)
  try {
    const envUrl = import.meta?.env?.VITE_API_URL;
    if (envUrl && String(envUrl).trim()) {
      return String(envUrl).trim().replace(/\/+$/, '');
    }
  } catch {
    // ignore in pure Node runtime
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    const { origin, protocol, port } = window.location;
    if (port === '5173' || port === '5174') {
      return '';
    }
    if (protocol === 'capacitor:' || origin === 'https://localhost') {
      return '';
    }
    if (protocol === 'http:' || protocol === 'https:') {
      return origin;
    }
  }
  return null; // Node test environment
}
