/**
 * Encodes shop QR as a SHORT, CLEAN, CLICKABLE URL so it scans fast and works with:
 * - PrintQR built-in scanner
 * - Default Android / iPhone Camera app
 * - Google Lens
 * - Paytm / GPay / Mi / Samsung / ANY QR scanner!
 */
export function encodeShopQR(shop) {
  const cleanServer = shop.serverUrl ? shop.serverUrl.trim().replace(/\/+$/, '') : '';
  const winOrigin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const isLocalWin = !winOrigin || /localhost|127\.0\.0\.1/i.test(winOrigin);

  // Always prefer the real reachable serverUrl (Render HTTPS / Cloudflare Tunnel / PC LAN IP)
  // so mobile phones NEVER get a broken "http://localhost" link!
  const baseOrigin = cleanServer || (!isLocalWin ? winOrigin : winOrigin || 'https://printqr.app');

  const params = new URLSearchParams();
  params.set('s', String(shop.shopId || 'SHOP-01').trim().toUpperCase());
  if (shop.shopName) params.set('n', String(shop.shopName).slice(0, 48));
  if (cleanServer) params.set('u', cleanServer);
  if (shop.isOpen === false) params.set('o', '0');

  return `${baseOrigin}/?${params.toString()}`;
}

export function isLocalhostUrl(url = '') {
  return /:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(String(url));
}

/**
 * Accepts ANY QR code format cleanly:
 * - Short PrintQR URL (?s=...&n=...&u=...)
 * - Deep-link URL (?shop=base64 or ?shopCode=...)
 * - Any HTTP/HTTPS URL (connects to origin if server-like)
 * - Legacy JSON payload ({ app: "PrintQR", ... })
 * - Plain Shop Code ("SAI-101")
 * - Any short identifier from a counter sticker
 */
export function decodeShopQR(rawText, fallbackShop) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  const baseRates = fallbackShop?.rates;

  // 1. JSON payload (legacy or custom QR)
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      if (parsed.app === 'PrintQR' || parsed.shopId || parsed.shopName || parsed.code) {
        return {
          shopId: String(parsed.shopId || parsed.code || fallbackShop?.shopId || 'SHOP-01').toUpperCase(),
          shopName: parsed.shopName || fallbackShop?.shopName || 'Xerox Shop',
          address: parsed.address || fallbackShop?.address || '',
          phone: parsed.phone || fallbackShop?.phone || '',
          isOpen: parsed.isOpen !== false,
          defaultVisibilityMinutes: 60,
          serverUrl: parsed.serverUrl ? String(parsed.serverUrl).trim().replace(/\/+$/, '') : (fallbackShop?.serverUrl || ''),
          rates: parsed.rates || baseRates,
        };
      }
    } catch {
      // fall through
    }
  }

  // 2. Any HTTP / HTTPS URL (new short clickable QR, Google Lens link, server link)
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      const shopBase64 = url.searchParams.get('shop');
      if (shopBase64) {
        try {
          const jsonStr = atob(decodeURIComponent(shopBase64));
          const nested = decodeShopQR(jsonStr, fallbackShop);
          if (nested) return nested;
        } catch {
          // continue
        }
      }

      const code = url.searchParams.get('s') || url.searchParams.get('shopCode') || url.searchParams.get('code');
      const name = url.searchParams.get('n') || url.searchParams.get('name');
      const serverParam = url.searchParams.get('u') || url.searchParams.get('server') || url.searchParams.get('serverUrl');
      const openParam = url.searchParams.get('o');

      if (code || name || serverParam) {
        const cleanCode = String(code || fallbackShop?.shopId || 'SHOP-01').trim().toUpperCase();
        const isSameShop = fallbackShop && cleanCode === fallbackShop.shopId.toUpperCase();
        return {
          shopId: cleanCode,
          shopName: name || (isSameShop ? fallbackShop.shopName : `Print Shop (${cleanCode})`),
          address: isSameShop ? fallbackShop.address : '',
          phone: isSameShop ? fallbackShop.phone : '',
          isOpen: openParam === '0' ? false : true,
          defaultVisibilityMinutes: 60,
          serverUrl: serverParam ? serverParam.trim().replace(/\/+$/, '') : (fallbackShop?.serverUrl || ''),
          rates: baseRates,
        };
      }

      // Generic server URL or shop web link — still connect cleanly!
      return {
        shopId: fallbackShop?.shopId || 'ONLINE-SHOP',
        shopName: fallbackShop?.shopName || url.hostname,
        address: `Connected via ${url.hostname}`,
        phone: fallbackShop?.phone || '',
        isOpen: true,
        defaultVisibilityMinutes: 60,
        serverUrl: url.origin,
        rates: baseRates,
      };
    } catch {
      // fall through
    }
  }

  // 3. Exact match to local shop code
  if (fallbackShop && text.toUpperCase() === fallbackShop.shopId.toUpperCase()) {
    return { ...fallbackShop, defaultVisibilityMinutes: 60 };
  }

  // 4. Plain text / UPI-style / external QR code fallback — extract clean shop code
  const cleanCode = text
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 20)
    .toUpperCase();

  if (cleanCode.length >= 2) {
    return {
      shopId: cleanCode,
      shopName: `Print Shop (${cleanCode})`,
      address: fallbackShop?.address || 'Connected via QR Scan',
      phone: fallbackShop?.phone || '',
      isOpen: true,
      defaultVisibilityMinutes: 60,
      serverUrl: fallbackShop?.serverUrl || '',
      rates: baseRates,
    };
  }

  return null;
}
