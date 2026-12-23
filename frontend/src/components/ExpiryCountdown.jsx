import { useEffect, useState } from 'react';
import { Timer, AlertTriangle, ShieldOff } from 'lucide-react';

export function formatRemaining(ms, lang = 'en') {
  if (ms <= 0) return lang === 'mr' ? '00मि 00से' : '00m 00s';
  const totalSec = Math.ceil(ms / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');

  if (lang === 'mr') {
    return hrs > 0
      ? `${hrs}ता ${pad(mins)}मि ${pad(secs)}से`
      : `${pad(mins)}मि ${pad(secs)}से`;
  }
  return hrs > 0 ? `${hrs}h ${pad(mins)}m ${pad(secs)}s` : `${pad(mins)}m ${pad(secs)}s`;
}

export default function ExpiryCountdown({
  expiresAt,
  fileExpired,
  lang = 'en',
  t,
  labelKey = 'visibleFor',
  onExpire,
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!expiresAt || fileExpired) return;
    if (Date.now() >= expiresAt) {
      onExpire?.();
      return;
    }
    const id = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= expiresAt) {
        clearInterval(id);
        onExpire?.();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [expiresAt, fileExpired, onExpire]);

  if (!expiresAt) return null;

  const remaining = expiresAt - now;
  const expired = Boolean(fileExpired) || remaining <= 0;
  const expiringSoon = !expired && remaining <= 5 * 60 * 1000;

  if (expired) {
    return (
      <span
        className="badge"
        style={{
          background: '#fbefed',
          color: '#873126',
          borderColor: '#eac4be',
        }}
      >
        <ShieldOff size={12} />
        <span>{t('fileExpiredBadge')}</span>
      </span>
    );
  }

  return (
    <span
      className="badge"
      style={{
        background: expiringSoon ? '#fdf4e7' : '#f3eae0',
        color: expiringSoon ? '#8c4d10' : '#6b4423',
        borderColor: expiringSoon ? '#eed3aa' : '#ddc7ae',
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {expiringSoon ? <AlertTriangle size={12} /> : <Timer size={12} />}
      <span>
        {t(labelKey)}: <strong>{formatRemaining(remaining, lang)}</strong>
      </span>
    </span>
  );
}
