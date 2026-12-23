import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { Camera, CameraOff, ImageUp, QrCode, Store, AlertCircle, Zap } from 'lucide-react';
import { decodeShopQR } from '../utils/qrPayload';

export default function QRScanner({ shop, onShopConnected, t }) {
  const scannerRef = useRef(null);
  const fileInputRef = useRef(null);
  const cameraCaptureRef = useRef(null);
  const [isScanning, setIsScanning] = useState(false);
  const [error, setError] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const stopCamera = async () => {
    const instance = scannerRef.current;
    scannerRef.current = null;
    if (instance) {
      try {
        if (instance.isScanning) {
          await instance.stop();
        }
        instance.clear();
      } catch {
        // ignore cleanup errors
      }
    }
    setIsScanning(false);
    setStatusMsg('');
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const handleDecodedText = async (decodedText) => {
    const parsed = decodeShopQR(decodedText, shop);
    if (!parsed) {
      setError(t('invalidQr'));
      return;
    }
    setError('');
    await stopCamera();
    onShopConnected(parsed);
  };

  const startCamera = async () => {
    setError('');
    setStatusMsg('Starting camera…');
    try {
      await stopCamera();

      const qr = new Html5Qrcode('printqr-reader', {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        verbose: false,
      });
      scannerRef.current = qr;
      setIsScanning(true);

      const config = {
        fps: 15,
        qrbox: (viewfinderWidth, viewfinderHeight) => {
          const minEdge = Math.max(160, Math.min(viewfinderWidth, viewfinderHeight));
          const size = Math.round(minEdge * 0.72);
          return { width: size, height: size };
        },
        aspectRatio: 1.0,
      };

      const onSuccess = (decodedText) => {
        handleDecodedText(decodedText);
      };
      const onMiss = () => {};

      // Try rear camera first; fallback to any available camera (desktop/laptop/WebView)
      try {
        await qr.start({ facingMode: 'environment' }, config, onSuccess, onMiss);
        setStatusMsg(t('scanning'));
      } catch (envErr) {
        console.warn('Rear camera failed, trying camera list:', envErr);
        const devices = await Html5Qrcode.getCameras();
        if (!devices || devices.length === 0) {
          throw new Error('No camera found');
        }
        const preferred =
          devices.find((d) => /back|rear|environment/i.test(d.label)) ||
          devices[devices.length - 1] ||
          devices[0];
        await qr.start(preferred.id, config, onSuccess, onMiss);
        setStatusMsg(t('scanning'));
      }
    } catch (err) {
      console.warn('Camera start failed:', err);
      setIsScanning(false);
      setStatusMsg('');
      setError(t('cameraError'));
    }
  };

  const decodeFromFile = async (file) => {
    if (!file) return;
    setError('');
    setStatusMsg('Scanning QR from image…');
    try {
      await stopCamera();
      const tempQr = new Html5Qrcode('printqr-file-reader', {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        verbose: false,
      });
      const result = await tempQr.scanFile(file, false);
      tempQr.clear();
      setStatusMsg('');
      await handleDecodedText(result);
    } catch (err) {
      console.warn('QR image decode failed:', err);
      setStatusMsg('');
      // Also try native BarcodeDetector API if browser supports it (Android Chrome/WebView!)
      if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
        try {
          const bitmap = await createImageBitmap(file);
          const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          const barcodes = await detector.detect(bitmap);
          if (barcodes.length > 0 && barcodes[0].rawValue) {
            await handleDecodedText(barcodes[0].rawValue);
            return;
          }
        } catch {
          // fall through to error
        }
      }
      setError(t('invalidQr'));
    }
  };

  const handleManualConnect = (e) => {
    e.preventDefault();
    setError('');
    const parsed = decodeShopQR(manualCode, shop);
    if (!parsed) {
      setError(t('invalidQr'));
      return;
    }
    onShopConnected(parsed);
  };

  return (
    <div className="card">
      <div style={{ textAlign: 'center', marginBottom: 10 }}>
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: 16,
            background: '#f3eae0',
            color: '#6b4423',
            display: 'inline-grid',
            placeItems: 'center',
            marginBottom: 8,
          }}
        >
          <QrCode size={28} />
        </div>
        <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800 }}>
          {t('scannerTitle')}
        </h2>
        <p className="muted" style={{ margin: '4px 0 0' }}>
          {t('scannerSub')}
        </p>
      </div>

      <div className="scanner-frame">
        <div id="printqr-reader" style={{ width: '100%' }} />
        {!isScanning && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'white',
              padding: 20,
              textAlign: 'center',
              gap: 10,
            }}
          >
            <Camera size={40} color="#dec4a7" />
            <span style={{ fontSize: '0.88rem', color: '#e6dac8', maxWidth: 280 }}>
              Works with PrintQR scanner, Android Camera, Google Lens, or any QR image!
            </span>
          </div>
        )}
      </div>

      {/* Hidden element for image-based QR decoding */}
      <div id="printqr-file-reader" style={{ display: 'none' }} />

      {statusMsg && (
        <p style={{ textAlign: 'center', fontSize: '0.82rem', color: '#6b4423', fontWeight: 600, margin: '0 0 12px' }}>
          {statusMsg}
        </p>
      )}

      {error && (
        <div
          style={{
            background: '#fbefed',
            border: '1px solid #eac4be',
            color: '#873126',
            borderRadius: 12,
            padding: '10px 12px',
            fontSize: '0.84rem',
            display: 'flex',
            alignItems: 'flex-start',
            gap: 8,
            marginBottom: 12,
          }}
        >
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      <div className="form-grid-2">
        {!isScanning ? (
          <button type="button" className="btn btn-primary btn-lg btn-full" onClick={startCamera}>
            <Camera size={18} />
            {t('startCamera')}
          </button>
        ) : (
          <button type="button" className="btn btn-danger-soft btn-lg btn-full" onClick={stopCamera}>
            <CameraOff size={18} />
            {t('stopCamera')}
          </button>
        )}

        <button
          type="button"
          className="btn btn-secondary btn-lg btn-full"
          onClick={() => fileInputRef.current?.click()}
        >
          <ImageUp size={18} />
          {t('uploadQrImage')}
        </button>
      </div>

      {/* Extra reliable native Android camera capture fallback */}
      <button
        type="button"
        className="btn btn-soft btn-full"
        style={{ marginTop: 8 }}
        onClick={() => cameraCaptureRef.current?.click()}
      >
        <Camera size={16} />
        Scan via Phone Camera Photo (Fallback)
      </button>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => {
          decodeFromFile(e.target.files?.[0]);
          e.target.value = '';
        }}
        style={{ display: 'none' }}
      />
      <input
        ref={cameraCaptureRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => {
          decodeFromFile(e.target.files?.[0]);
          e.target.value = '';
        }}
        style={{ display: 'none' }}
      />

      <div className="divider" />

      <form onSubmit={handleManualConnect} className="field">
        <label className="field-label">{t('orEnterCode')}</label>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            type="text"
            className="input"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder={t('shopCodePlaceholder')}
          />
          <button type="submit" className="btn btn-soft">
            {t('connect')}
          </button>
        </div>
      </form>

      <div className="divider" />

      <div
        style={{
          background: '#fbf7f1',
          border: '1px solid #e6dac8',
          borderRadius: 14,
          padding: 14,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Store size={20} color="#3e6b48" />
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{shop.shopName}</div>
            <div className="muted" style={{ fontSize: '0.76rem' }}>
              Code: <strong>{shop.shopId}</strong> • {t('quickDemoHint')}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-success btn-sm"
          onClick={() => onShopConnected({ ...shop })}
        >
          <Zap size={15} />
          {t('quickDemoShop')}
        </button>
      </div>
    </div>
  );
}
