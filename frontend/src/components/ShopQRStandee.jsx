import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download, Printer, Copy, Check, QrCode, Wifi, AlertTriangle } from 'lucide-react';
import { encodeShopQR, isLocalhostUrl } from '../utils/qrPayload';
import { formatINR } from '../utils/pricing';

export default function ShopQRStandee({ shop, showToast, t }) {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrText, setQrText] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    const payload = encodeShopQR(shop);
    setQrText(payload);
    QRCode.toDataURL(payload, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#2c1e14',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch((err) => console.error('QR generation error:', err));

    return () => {
      active = false;
    };
  }, [shop]);

  const pointsToLocalhost = isLocalhostUrl(qrText);

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(shop.shopId);
      setCopied(true);
      showToast(t('copied'), 'success');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast(`Code: ${shop.shopId}`, 'success');
    }
  };

  const handleDownloadPng = () => {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `PrintQR-${shop.shopId}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div>
      <div className="card no-print" style={{ marginBottom: 18 }}>
        <div className="row-between">
          <div>
            <h2 className="section-title">
              <QrCode size={20} color="#6b4423" />
              {t('standeeTitle')}
            </h2>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              {t('standeeSub')}
            </p>
          </div>
          <div className="row-gap">
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyCode}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? t('copied') : t('copyCode')}
            </button>
            <button type="button" className="btn btn-soft btn-sm" onClick={handleDownloadPng}>
              <Download size={14} />
              {t('downloadPng')}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}>
              <Printer size={14} />
              {t('printPoster')}
            </button>
          </div>
        </div>
      </div>

      {pointsToLocalhost && (
        <div
          className="no-print"
          style={{
            maxWidth: 440,
            margin: '0 auto 14px',
            background: '#fbefed',
            border: '1px solid #eac4be',
            color: '#873126',
            borderRadius: 14,
            padding: '12px 14px',
            fontSize: '0.82rem',
            lineHeight: 1.45,
            display: 'flex',
            gap: 9,
            alignItems: 'flex-start',
          }}
        >
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Mobile वर &quot;This site can&apos;t be reached&quot; येऊ नये म्हणून:</strong>
            <div style={{ marginTop: 3 }}>
              हा QR सध्या <code>localhost</code> दाखवतो (जो मोबाईलवर उघडत नाही). कृपया{' '}
              <strong>Settings → Online Server URL</strong> मध्ये तुमची खरी URL टाका (उदा.{' '}
              <code>https://your-app.onrender.com</code> किंवा <code>http://192.168.x.x:4100</code>) आणि Save करा!
            </div>
          </div>
        </div>
      )}

      {/* Printable Counter Standee Poster */}
      <div className="standee-poster">
        <div className="standee-head">
          <div style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.08em', opacity: 0.9 }}>
            {t('noWhatsappBadge')}
          </div>
          <h2 style={{ margin: '6px 0 4px', fontSize: '1.55rem', fontWeight: 800, letterSpacing: '-0.02em' }}>
            {t('scanToPrintHeading')}
          </h2>
          <div style={{ fontSize: '1rem', fontWeight: 600, opacity: 0.95 }}>
            {shop.shopName}
          </div>
        </div>

        <div className="standee-body">
          <div className="standee-qr-wrap">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR code for ${shop.shopName}`}
                style={{ width: 220, height: 220, display: 'block' }}
              />
            ) : (
              <div style={{ width: 220, height: 220, display: 'grid', placeItems: 'center', color: '#846d59' }}>
                Generating QR…
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="badge badge-printing" style={{ fontSize: '0.84rem', padding: '5px 12px' }}>
              SHOP CODE: {shop.shopId}
            </span>
            {shop.serverUrl && (
              <span className="badge badge-open" style={{ fontSize: '0.78rem', padding: '5px 10px' }}>
                <Wifi size={12} /> Any Network (4G/5G/Wi-Fi)
              </span>
            )}
          </div>

          {qrText && (
            <div
              className="no-print"
              style={{
                marginTop: 10,
                fontSize: '0.72rem',
                color: '#846d59',
                wordBreak: 'break-all',
                background: '#fbf7f1',
                border: '1px solid #e6dac8',
                borderRadius: 8,
                padding: '6px 8px',
              }}
            >
              QR Link: <strong>{qrText}</strong>
            </div>
          )}

          <div className="rates-strip" style={{ gridTemplateColumns: 'repeat(2, 1fr)', marginTop: 14 }}>
            <div className="rate-pill">
              <span>B&amp;W 1-Side</span>
              <strong>{formatINR(shop.rates.bwSingle)}</strong>
            </div>
            <div className="rate-pill">
              <span>B&amp;W 2-Side</span>
              <strong>{formatINR(shop.rates.bwDuplex)}</strong>
            </div>
            <div className="rate-pill">
              <span>Color 1-Side</span>
              <strong>{formatINR(shop.rates.colorSingle)}</strong>
            </div>
            <div className="rate-pill">
              <span>Color 2-Side</span>
              <strong>{formatINR(shop.rates.colorDuplex)}</strong>
            </div>
          </div>

          <div className="standee-steps">
            <div>{t('stepPoster1')}</div>
            <div>{t('stepPoster2')}</div>
            <div>{t('stepPoster3')}</div>
            <div>{t('stepPoster4')}</div>
          </div>

          {shop.address && (
            <div className="muted" style={{ fontSize: '0.76rem', marginTop: 12 }}>
              {shop.address} {shop.phone ? `• ${shop.phone}` : ''}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
