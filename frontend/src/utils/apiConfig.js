/**
 * Resolves the active backend API base URL so register/login/orders work from ANY device:
 * 1. Explicit shop.serverUrl (e.g., https://qr-printer.onrender.com or http://192.168.x.x:4100)
 * 2. When served from the Node backend itself (same origin), use window.location.origin
 * 3. When in Vite dev (localhost:5173), return '' so relative /api uses Vite proxy -> :4100
 */
export function resolveApiBaseUrl(explicitServerUrl = '') {
  const clean = String(explicitServerUrl || '').trim().replace(/\/+$/, '');
  if (clean) return clean;

  if (typeof window !== 'undefined' && window.location?.origin) {
    const { origin, protocol, port } = window.location;
    // Vite dev server proxies /api to backend:4100 automatically
    if (port === '5173' || port === '5174') {
      return '';
    }
    // Capacitor Android WebView has https://localhost or capacitor://localhost — no local backend
    if (protocol === 'capacitor:' || origin === 'https://localhost') {
      return '';
    }
    if (protocol === 'http:' || protocol === 'https:') {
      return origin;
    }
  }
  return null; // Node test environment
}
