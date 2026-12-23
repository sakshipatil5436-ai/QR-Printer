import { useCallback, useEffect, useRef, useState } from 'react';
import {
  X,
  Camera,
  ImageUp,
  RotateCw,
  FileScan,
  PenTool,
  Download,
  Plus,
  Crop,
  Sparkles,
  RefreshCw,
} from 'lucide-react';
import {
  buildWorkingCanvas,
  processDocumentCanvas,
  processSignatureCanvas,
  canvasToPngFile,
} from '../utils/scanProcessor';

export default function DocumentScannerModal({
  initialMode = 'signature', // 'document' | 'signature'
  onAddFile,
  onClose,
  t,
}) {
  const fileInputRef = useRef(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const outputCanvasRef = useRef(null);

  const [mode, setMode] = useState(initialMode);
  const [sourceImg, setSourceImg] = useState(null);
  const [sourceUrl, setSourceUrl] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');

  // Common transform
  const [rotation, setRotation] = useState(0);
  const [showCrop, setShowCrop] = useState(false);
  const [crop, setCrop] = useState({ top: 0, bottom: 0, left: 0, right: 0 });

  // Document mode options
  const [docFilter, setDocFilter] = useState('magic-bw');
  const [docContrast, setDocContrast] = useState(55);

  // Signature mode options
  const [sigSensitivity, setSigSensitivity] = useState(48);
  const [sigBoldness, setSigBoldness] = useState(1.35);
  const [sigInkColor, setSigInkColor] = useState('blue');
  const [sigTransparent, setSigTransparent] = useState(true);
  const [sigAutoCrop, setSigAutoCrop] = useState(true);

  const [previewDataUrl, setPreviewDataUrl] = useState('');
  const [outputDims, setOutputDims] = useState({ w: 0, h: 0 });
  const [exporting, setExporting] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    };
  }, [stopCamera, sourceUrl]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const loadImageFromBlobOrFile = (blob) => {
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      setSourceUrl(url);
      setSourceImg(img);
      setRotation(0);
      setCrop({ top: 0, bottom: 0, left: 0, right: 0 });
      setShowOriginal(false);
    };
    img.src = url;
  };

  const startCamera = async () => {
    setCameraError('');
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch (err) {
      console.warn('Scan camera error:', err);
      setCameraError(t('scanCameraError'));
      setCameraActive(false);
    }
  };

  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const cap = document.createElement('canvas');
    cap.width = video.videoWidth;
    cap.height = video.videoHeight;
    cap.getContext('2d').drawImage(video, 0, 0);
    cap.toBlob(
      (blob) => {
        stopCamera();
        if (blob) loadImageFromBlobOrFile(blob);
      },
      'image/jpeg',
      0.95
    );
  };

  const handleFilePick = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopCamera();
    loadImageFromBlobOrFile(file);
    e.target.value = '';
  };

  // Reprocess whenever image or filter sliders change
  useEffect(() => {
    if (!sourceImg) return;
    const timer = setTimeout(() => {
      const work = buildWorkingCanvas(sourceImg, { rotation, crop, maxDim: 1200 });
      let processed;
      if (showOriginal) {
        processed = work;
      } else if (mode === 'signature') {
        processed = processSignatureCanvas(work, {
          sensitivity: sigSensitivity,
          boldness: sigBoldness,
          inkColor: sigInkColor,
          transparent: sigTransparent,
          autoCrop: sigAutoCrop,
        });
      } else {
        processed = processDocumentCanvas(work, {
          filter: docFilter,
          contrast: docContrast,
        });
      }
      outputCanvasRef.current = processed;
      setOutputDims({ w: processed.width, h: processed.height });
      setPreviewDataUrl(processed.toDataURL('image/png'));
    }, 30);
    return () => clearTimeout(timer);
  }, [
    sourceImg,
    mode,
    rotation,
    crop,
    docFilter,
    docContrast,
    sigSensitivity,
    sigBoldness,
    sigInkColor,
    sigTransparent,
    sigAutoCrop,
    showOriginal,
  ]);

  const makeExportFile = async () => {
    if (!sourceImg) return null;
    // Render clean non-original high-res export
    const work = buildWorkingCanvas(sourceImg, { rotation, crop, maxDim: 1600 });
    const finalCanvas =
      mode === 'signature'
        ? processSignatureCanvas(work, {
            sensitivity: sigSensitivity,
            boldness: sigBoldness,
            inkColor: sigInkColor,
            transparent: sigTransparent,
            autoCrop: sigAutoCrop,
          })
        : processDocumentCanvas(work, {
            filter: docFilter,
            contrast: docContrast,
          });
    const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
    const fileName =
      mode === 'signature'
        ? `Signature_NoBG_${stamp}.png`
        : `Scanned_Doc_${stamp}.png`;
    return canvasToPngFile(finalCanvas, fileName);
  };

  const handleAddToOrder = async () => {
    setExporting(true);
    try {
      const file = await makeExportFile();
      if (file) {
        await onAddFile(file);
        onClose();
      }
    } finally {
      setExporting(false);
    }
  };

  const handleDownload = async () => {
    setExporting(true);
    try {
      const file = await makeExportFile();
      if (!file) return;
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } finally {
      setExporting(false);
    }
  };

  const updateCrop = (edge, value) => {
    const val = Math.max(0, Math.min(40, Number(value) || 0));
    setCrop((prev) => ({ ...prev, [edge]: val }));
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="modal-header">
          <div className="row-gap">
            {mode === 'signature' ? (
              <PenTool size={19} color="#8c3f24" />
            ) : (
              <FileScan size={19} color="#6b4423" />
            )}
            <strong style={{ fontSize: '0.98rem' }}>
              {mode === 'signature' ? t('sigScanTitle') : t('docScanTitle')}
            </strong>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            aria-label="Close scanner"
            style={{ padding: '7px 9px' }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: 16, overflowY: 'auto', flex: 1 }}>
          {/* Mode toggle */}
          <div className="seg-group" style={{ marginBottom: 14 }}>
            <button
              type="button"
              className={`seg-btn ${mode === 'document' ? 'active' : ''}`}
              onClick={() => setMode('document')}
            >
              <FileScan size={15} />
              <span>{t('modeDocument')}</span>
            </button>
            <button
              type="button"
              className={`seg-btn ${mode === 'signature' ? 'active-color' : ''}`}
              onClick={() => setMode('signature')}
            >
              <PenTool size={15} />
              <span>{t('modeSignature')}</span>
            </button>
          </div>

          {mode === 'signature' && (
            <div
              style={{
                background: '#f9ebe2',
                border: '1px solid #e7c8b6',
                color: '#6f301a',
                borderRadius: 11,
                padding: '8px 12px',
                fontSize: '0.8rem',
                marginBottom: 12,
                display: 'flex',
                alignItems: 'center',
                gap: 7,
              }}
            >
              <Sparkles size={15} style={{ flexShrink: 0 }} />
              <span>{t('sigNoBgHint')}</span>
            </div>
          )}

          {/* Camera / Image preview area */}
          {cameraActive ? (
            <div className="scanner-frame" style={{ margin: '0 0 12px', minHeight: 280, flexDirection: 'column', gap: 10 }}>
              <video
                ref={videoRef}
                playsInline
                muted
                style={{ width: '100%', maxHeight: 340, objectFit: 'contain' }}
              />
              <div style={{ position: 'absolute', bottom: 14, display: 'flex', gap: 10 }}>
                <button type="button" className="btn btn-primary" onClick={capturePhoto}>
                  <Camera size={17} />
                  {t('capturePhoto')}
                </button>
                <button type="button" className="btn btn-secondary" onClick={stopCamera}>
                  {t('cancelCamera')}
                </button>
              </div>
            </div>
          ) : !sourceImg ? (
            <div className="dropzone" style={{ padding: '32px 16px' }}>
              {mode === 'signature' ? (
                <PenTool size={36} color="#8c3f24" />
              ) : (
                <FileScan size={36} color="#6b4423" />
              )}
              <div style={{ fontWeight: 700, fontSize: '0.96rem', marginTop: 8 }}>
                {mode === 'signature' ? t('sigPickPrompt') : t('docPickPrompt')}
              </div>
              <div className="row-gap" style={{ justifyContent: 'center', marginTop: 14 }}>
                <button type="button" className="btn btn-primary" onClick={startCamera}>
                  <Camera size={16} />
                  {t('openCamera')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImageUp size={16} />
                  {t('pickFromGallery')}
                </button>
              </div>
              {cameraError && (
                <div className="error-text" style={{ marginTop: 10 }}>
                  {cameraError}
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Live Processed Output Preview */}
              <div
                className={mode === 'signature' && sigTransparent && !showOriginal ? 'checkerboard-bg' : ''}
                style={{
                  border: '1px solid #d4c3aa',
                  borderRadius: 14,
                  padding: 12,
                  minHeight: 200,
                  maxHeight: 310,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: mode === 'signature' && sigTransparent && !showOriginal ? undefined : '#fbf7f1',
                  position: 'relative',
                  overflow: 'hidden',
                }}
              >
                {previewDataUrl && (
                  <img
                    src={previewDataUrl}
                    alt="Scan preview"
                    style={{
                      maxWidth: '100%',
                      maxHeight: 280,
                      objectFit: 'contain',
                      borderRadius: 6,
                    }}
                  />
                )}
                {outputDims.w > 0 && (
                  <span
                    style={{
                      position: 'absolute',
                      bottom: 8,
                      right: 8,
                      background: 'rgba(44,30,20,0.76)',
                      color: 'white',
                      fontSize: '0.68rem',
                      fontWeight: 600,
                      padding: '2px 7px',
                      borderRadius: 999,
                    }}
                  >
                    {outputDims.w}×{outputDims.h}px
                  </span>
                )}
              </div>

              {/* Toolbar */}
              <div className="row-between" style={{ marginTop: 10 }}>
                <div className="row-gap">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                  >
                    <RotateCw size={14} />
                    {t('rotate')}
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${showCrop ? 'btn-soft' : 'btn-secondary'}`}
                    onClick={() => setShowCrop((c) => !c)}
                  >
                    <Crop size={14} />
                    {t('cropBtn')}
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${showOriginal ? 'btn-soft' : 'btn-secondary'}`}
                    onClick={() => setShowOriginal((o) => !o)}
                  >
                    {showOriginal ? t('showProcessed') : t('compareOriginal')}
                  </button>
                </div>
                <div className="row-gap">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={startCamera}>
                    <Camera size={14} />
                    {t('retake')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImageUp size={14} />
                  </button>
                </div>
              </div>

              {/* Optional Crop Sliders */}
              {showCrop && (
                <div
                  style={{
                    marginTop: 10,
                    background: '#fbf7f1',
                    border: '1px solid #e6dac8',
                    borderRadius: 12,
                    padding: 12,
                  }}
                >
                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">Top ({crop.top}%)</span>
                      <input type="range" min={0} max={40} value={crop.top} onChange={(e) => updateCrop('top', e.target.value)} />
                    </label>
                    <label className="field">
                      <span className="field-label">Bottom ({crop.bottom}%)</span>
                      <input type="range" min={0} max={40} value={crop.bottom} onChange={(e) => updateCrop('bottom', e.target.value)} />
                    </label>
                    <label className="field">
                      <span className="field-label">Left ({crop.left}%)</span>
                      <input type="range" min={0} max={40} value={crop.left} onChange={(e) => updateCrop('left', e.target.value)} />
                    </label>
                    <label className="field">
                      <span className="field-label">Right ({crop.right}%)</span>
                      <input type="range" min={0} max={40} value={crop.right} onChange={(e) => updateCrop('right', e.target.value)} />
                    </label>
                  </div>
                </div>
              )}

              <div className="divider" />

              {/* Mode-Specific Controls */}
              {mode === 'signature' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div className="form-grid-2">
                    <div className="field">
                      <span className="field-label">{t('inkColorLabel')}</span>
                      <div className="seg-group seg-group-3">
                        {[
                          ['original', t('inkOriginal')],
                          ['black', t('inkBlack')],
                          ['blue', t('inkBlue')],
                        ].map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            className={`seg-btn ${sigInkColor === val ? 'active' : ''}`}
                            onClick={() => setSigInkColor(val)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="field">
                      <span className="field-label">{t('bgOutputLabel')}</span>
                      <div className="seg-group">
                        <button
                          type="button"
                          className={`seg-btn ${sigTransparent ? 'active-color' : ''}`}
                          onClick={() => setSigTransparent(true)}
                        >
                          {t('bgTransparent')}
                        </button>
                        <button
                          type="button"
                          className={`seg-btn ${!sigTransparent ? 'active' : ''}`}
                          onClick={() => setSigTransparent(false)}
                        >
                          {t('bgWhite')}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">
                        {t('inkSensitivity')} ({sigSensitivity})
                      </span>
                      <input
                        type="range"
                        min={10}
                        max={88}
                        value={sigSensitivity}
                        onChange={(e) => setSigSensitivity(Number(e.target.value))}
                      />
                    </label>

                    <label className="field">
                      <span className="field-label">
                        {t('inkBoldness')} ({sigBoldness.toFixed(1)}×)
                      </span>
                      <input
                        type="range"
                        min={0.6}
                        max={2.4}
                        step={0.1}
                        value={sigBoldness}
                        onChange={(e) => setSigBoldness(Number(e.target.value))}
                      />
                    </label>
                  </div>

                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.84rem', fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={sigAutoCrop}
                      onChange={(e) => setSigAutoCrop(e.target.checked)}
                      style={{ width: 16, height: 16, accentColor: '#6b4423' }}
                    />
                    <span>{t('autoCropSignature')}</span>
                  </label>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div className="field">
                    <span className="field-label">{t('docFilterLabel')}</span>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                      {[
                        ['magic-bw', t('filterMagicBw')],
                        ['grayscale', t('filterGray')],
                        ['color', t('filterColor')],
                        ['original', t('filterOriginal')],
                      ].map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          className={`filter-chip ${docFilter === val ? 'active' : ''}`}
                          style={{ justifyContent: 'center' }}
                          onClick={() => setDocFilter(val)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {docFilter !== 'original' && docFilter !== 'color' && (
                    <label className="field">
                      <span className="field-label">
                        {t('contrastLabel')} ({docContrast})
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={docContrast}
                        onChange={(e) => setDocContrast(Number(e.target.value))}
                      />
                    </label>
                  )}
                </div>
              )}
            </>
          )}

          {/* Hidden file picker (supports Android camera capture or gallery) */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFilePick}
            style={{ display: 'none' }}
          />
        </div>

        {/* Footer Actions */}
        {sourceImg && (
          <div
            style={{
              padding: '12px 16px',
              borderTop: '1px solid #e6dac8',
              display: 'flex',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              background: '#ffffff',
            }}
          >
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleDownload}
              disabled={exporting}
            >
              <Download size={16} />
              {t('downloadPng')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleAddToOrder}
              disabled={exporting}
            >
              {exporting ? <RefreshCw size={16} className="spin" /> : <Plus size={17} />}
              {t('addScanToOrder')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
