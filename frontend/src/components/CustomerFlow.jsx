import { useRef, useState } from 'react';
import {
  Store,
  UploadCloud,
  Send,
  CopyCheck,
  CheckCircle2,
  QrCode,
  Wifi,
  RefreshCw,
  Timer,
  FileScan,
  PenTool,
} from 'lucide-react';
import PrintOptionCard from './PrintOptionCard';
import ExpiryCountdown from './ExpiryCountdown';
import DocumentScannerModal from './DocumentScannerModal';
import { calculateOrderTotal, formatINR, DEFAULT_RATES } from '../utils/pricing';
import { detectDocumentPageCount, generateId } from '../utils/pdfUtils';
import { formatFileSize } from '../utils/fileStore';
import { submitOrder } from '../utils/storage';

export default function CustomerFlow({
  shop,
  onChangeShop,
  onOrderCreated,
  onViewOrders,
  onPreviewFile,
  showToast,
  lang,
  t,
}) {
  const fileInputRef = useRef(null);
  const [items, setItems] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const [customerName, setCustomerName] = useState(() => localStorage.getItem('printqr_cust_name') || '');
  const [customerPhone, setCustomerPhone] = useState(() => localStorage.getItem('printqr_cust_phone') || '');
  const [overallNote, setOverallNote] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [submittedOrder, setSubmittedOrder] = useState(null);
  const [scannerModalMode, setScannerModalMode] = useState(null); // null | 'document' | 'signature'
  const shopClosed = shop.isOpen === false;

  const rates = { ...DEFAULT_RATES, ...(shop.rates || {}) };
  const orderCalc = calculateOrderTotal(items, rates);
  const hasInvalidRange = orderCalc.breakdown.some((b) => !b.rangeValid);

  const addFiles = async (fileList) => {
    const arr = Array.from(fileList || []);
    if (arr.length === 0) return;

    const newDrafts = arr.map((file) => ({
      id: generateId('item'),
      fileId: generateId('file'),
      file,
      name: file.name,
      type: file.type || 'application/octet-stream',
      size: file.size || 0,
      totalPages: 1,
      detectingPages: file.type === 'application/pdf' || /\.pdf$/i.test(file.name),
      colorMode: 'bw',
      sides: 'single',
      paperSize: 'A4',
      copies: 1,
      pageRangeMode: 'all',
      pageRange: '',
      binding: 'none',
      orientation: 'portrait',
      note: '',
    }));

    setItems((prev) => [...prev, ...newDrafts]);

    // Auto-count pages for PDFs asynchronously
    for (const draft of newDrafts) {
      if (draft.detectingPages) {
        const pageCount = await detectDocumentPageCount(draft.file);
        setItems((prev) =>
          prev.map((it) =>
            it.id === draft.id ? { ...it, totalPages: pageCount, detectingPages: false } : it
          )
        );
      }
    }
  };

  const handleUpdateItem = (id, patch) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const handleRemoveItem = (id) => {
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleApplyFirstToAll = () => {
    if (items.length < 2) return;
    const first = items[0];
    setItems((prev) =>
      prev.map((it, idx) =>
        idx === 0
          ? it
          : {
              ...it,
              colorMode: first.colorMode,
              sides: first.sides,
              paperSize: first.paperSize,
              copies: first.copies,
              binding: first.binding,
              orientation: first.orientation,
            }
      )
    );
    showToast('Settings applied to all files', 'success');
  };

  const handlePreview = (item) => {
    if (!item.file) return;
    const url = URL.createObjectURL(item.file);
    onPreviewFile({ url, isObjectUrl: true, name: item.name, type: item.type });
  };

  const handleSubmit = async () => {
    if (items.length === 0) {
      showToast(t('uploadRequired'), 'error');
      return;
    }
    if (!customerName.trim()) {
      showToast(t('nameRequired'), 'error');
      return;
    }
    if (hasInvalidRange) {
      showToast(t('fixRangeError'), 'error');
      return;
    }

    setIsSending(true);
    setUploadProgress(null);
    try {
      localStorage.setItem('printqr_cust_name', customerName.trim());
      localStorage.setItem('printqr_cust_phone', customerPhone.trim());

      const order = await submitOrder({
        shop,
        customerName,
        customerPhone,
        overallNote,
        draftItems: items,
        onProgress: (info) => setUploadProgress(info),
      });

      setSubmittedOrder(order);
      setItems([]);
      setOverallNote('');
      setUploadProgress(null);
      onOrderCreated(order);
      showToast(`${t('orderSentTitle')} #${order.token}`, 'success');
    } catch (err) {
      console.error(err);
      showToast(err?.message || 'Failed to send order. Please try again.', 'error');
    } finally {
      setIsSending(false);
      setUploadProgress(null);
    }
  };

  // Success confirmation card
  if (submittedOrder) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: '32px 22px' }}>
        <div
          style={{
            width: 68,
            height: 68,
            borderRadius: '50%',
            background: '#eef5ef',
            color: '#3e6b48',
            display: 'inline-grid',
            placeItems: 'center',
            marginBottom: 12,
          }}
        >
          <CheckCircle2 size={38} />
        </div>
        <h2 style={{ margin: '0 0 6px', fontSize: '1.35rem', fontWeight: 800 }}>
          {t('orderSentTitle')}
        </h2>
        <p className="muted" style={{ margin: '0 auto 18px', maxWidth: 380 }}>
          {t('orderSentSub')}
        </p>

        <div
          style={{
            display: 'inline-block',
            background: '#f3eae0',
            border: '2px dashed #6b4423',
            borderRadius: 18,
            padding: '16px 34px',
            marginBottom: 18,
          }}
        >
          <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#6b4423', textTransform: 'uppercase' }}>
            {t('tokenNumber')}
          </div>
          <div style={{ fontSize: '2.4rem', fontWeight: 800, color: '#2c1e14', letterSpacing: '0.02em' }}>
            #{submittedOrder.token}
          </div>
          <div className="muted" style={{ fontSize: '0.82rem' }}>
            {submittedOrder.shopName} • <strong>{formatINR(submittedOrder.totalAmount)}</strong>
          </div>
          {submittedOrder.expiresAt && (
            <div style={{ marginTop: 10 }}>
              <ExpiryCountdown
                expiresAt={submittedOrder.expiresAt}
                fileExpired={submittedOrder.fileExpired}
                lang={lang}
                t={t}
              />
            </div>
          )}
        </div>

        <div style={{ textAlign: 'left', maxWidth: 460, margin: '0 auto 20px', background: '#fbf7f1', border: '1px solid #e6dac8', borderRadius: 14, padding: 14 }}>
          {submittedOrder.items.map((doc) => (
            <div key={doc.id} className="row-between" style={{ padding: '6px 0', borderBottom: '1px solid #e6dac8' }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 600, fontSize: '0.86rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {doc.name}
                </div>
                <div className="row-gap" style={{ marginTop: 4 }}>
                  <span className={`badge ${doc.colorMode === 'color' ? 'badge-color' : 'badge-bw'}`}>
                    {doc.colorMode === 'color' ? t('color') : t('bw')}
                  </span>
                  <span className={`badge ${doc.sides === 'duplex' ? 'badge-duplex' : 'badge-single'}`}>
                    {doc.sides === 'duplex' ? t('duplex') : t('singleSide')}
                  </span>
                  <span className="badge badge-qty">× {doc.copies}</span>
                </div>
              </div>
              <strong>{formatINR(doc.price)}</strong>
            </div>
          ))}
        </div>

        <div className="row-gap" style={{ justifyContent: 'center' }}>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={() => setSubmittedOrder(null)}
          >
            <UploadCloud size={18} />
            {t('sendAnother')}
          </button>
          <button type="button" className="btn btn-secondary btn-lg" onClick={onViewOrders}>
            {t('viewMyOrders')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* Connected Shop Card */}
      <div className="card">
        <div className="row-between">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 13,
                background: '#f3eae0',
                color: '#6b4423',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              <Store size={22} />
            </div>
            <div>
              <div className="row-gap">
                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#6b4423', textTransform: 'uppercase' }}>
                  {t('connectedTo')}
                </span>
                <span className={`badge ${shop.isOpen !== false ? 'badge-open' : 'badge-closed'}`}>
                  {shop.isOpen !== false ? t('shopOpen') : t('shopClosed')}
                </span>
                {shop.serverUrl && (
                  <span className="badge badge-printing">
                    <Wifi size={11} /> Online
                  </span>
                )}
              </div>
              <div style={{ fontWeight: 800, fontSize: '1.05rem', marginTop: 2 }}>
                {shop.shopName}
              </div>
              <div className="muted" style={{ fontSize: '0.78rem' }}>
                Code: <strong>{shop.shopId}</strong>
                {shop.address ? ` • ${shop.address}` : ''}
              </div>
            </div>
          </div>

          <button type="button" className="btn btn-secondary btn-sm" onClick={onChangeShop}>
            <QrCode size={15} />
            {t('changeShop')}
          </button>
        </div>

        {/* Live rate pills */}
        <div className="rates-strip">
          <div className="rate-pill">
            <span>B&amp;W 1-Side</span>
            <strong>{formatINR(rates.bwSingle)}/pg</strong>
          </div>
          <div className="rate-pill">
            <span>B&amp;W 2-Side</span>
            <strong>{formatINR(rates.bwDuplex)}/sh</strong>
          </div>
          <div className="rate-pill">
            <span>Color 1-Side</span>
            <strong>{formatINR(rates.colorSingle)}/pg</strong>
          </div>
          <div className="rate-pill">
            <span>Color 2-Side</span>
            <strong>{formatINR(rates.colorDuplex)}/sh</strong>
          </div>
        </div>
      </div>

      {/* Upload dropzone */}
      <div className="card">
        <div className="row-between" style={{ marginBottom: 10 }}>
          <h2 className="section-title">
            <UploadCloud size={19} color="#6b4423" />
            {t('addDocuments')}
          </h2>
          {items.length > 1 && (
            <button type="button" className="btn btn-soft btn-sm" onClick={handleApplyFirstToAll}>
              <CopyCheck size={14} />
              {t('applyAll')}
            </button>
          )}
        </div>

        <div
          className={`dropzone ${isDragging ? 'dragging' : ''}`}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            addFiles(e.dataTransfer.files);
          }}
        >
          <UploadCloud size={34} color="#6b4423" />
          <div style={{ fontWeight: 700, fontSize: '0.96rem', marginTop: 8 }}>
            {t('tapToUpload')}
          </div>
          <div className="muted" style={{ fontSize: '0.8rem', marginTop: 3 }}>
            {t('addDocumentsHint')}
          </div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt,image/*,application/pdf"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = '';
            }}
            style={{ display: 'none' }}
          />
        </div>

        {/* Camera Document & Signature (No Background) Scanner Buttons */}
        <div className="form-grid-2" style={{ marginTop: 12 }}>
          <button
            type="button"
            className="btn btn-soft btn-full"
            onClick={() => setScannerModalMode('document')}
          >
            <FileScan size={17} />
            <span>{t('scanDocumentBtn')}</span>
          </button>
          <button
            type="button"
            className="btn btn-full"
            style={{
              background: '#f9ebe2',
              color: '#8c3f24',
              borderColor: '#e7c8b6',
            }}
            onClick={() => setScannerModalMode('signature')}
          >
            <PenTool size={17} />
            <span>{t('scanSignatureBtn')}</span>
          </button>
        </div>

        {/* Document option cards */}
        {items.length > 0 && (
          <div style={{ marginTop: 14 }}>
            {items.map((item, idx) => (
              <PrintOptionCard
                key={item.id}
                item={item}
                index={idx}
                rates={rates}
                onChange={handleUpdateItem}
                onRemove={handleRemoveItem}
                onPreview={handlePreview}
                t={t}
              />
            ))}
          </div>
        )}
      </div>

      {/* Customer Details */}
      <div className="card">
        <h2 className="section-title" style={{ marginBottom: 12 }}>
          {t('yourDetails')}
        </h2>
        <div className="form-grid-2">
          <div className="field">
            <label className="field-label">{t('yourName')} *</label>
            <input
              type="text"
              className="input"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder={t('yourNamePlaceholder')}
            />
          </div>
          <div className="field">
            <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>{t('yourPhone')}</span>
              {customerPhone.length > 0 && (
                <span style={{ fontSize: '0.72rem', color: customerPhone.length === 10 ? '#3e6b48' : '#846d59', fontWeight: 700 }}>
                  {customerPhone.length}/10
                </span>
              )}
            </label>
            <input
              type="tel"
              inputMode="numeric"
              pattern="[0-9]{10}"
              maxLength={10}
              className="input"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
              placeholder={t('yourPhonePlaceholder')}
            />
          </div>
        </div>
        <div className="field" style={{ marginTop: 12 }}>
          <label className="field-label">{t('specialNote')}</label>
          <textarea
            className="textarea"
            value={overallNote}
            onChange={(e) => setOverallNote(e.target.value)}
            placeholder={t('specialNotePlaceholder')}
            rows={2}
          />
        </div>

        <div className="divider" />

        <div
          style={{
            background: '#f3eae0',
            border: '1px solid #ddc7ae',
            borderRadius: 12,
            padding: '10px 12px',
            display: 'flex',
            alignItems: 'flex-start',
            gap: 9,
          }}
        >
          <Timer size={17} color="#6b4423" style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.84rem', color: '#2c1e14' }}>
              {t('retentionPolicyTitle')}
            </div>
            <div className="muted" style={{ fontSize: '0.77rem', marginTop: 2, lineHeight: 1.45 }}>
              {t('retentionPolicyDesc')}
            </div>
          </div>
        </div>
      </div>

      {shopClosed && (
        <div
          style={{
            marginTop: 12,
            background: '#fbefed',
            border: '1px solid #eac4be',
            color: '#873126',
            borderRadius: 12,
            padding: '10px 14px',
            fontSize: '0.84rem',
            fontWeight: 600,
          }}
        >
          {t('shopClosedBlock')}
        </div>
      )}

      {/* Sticky Checkout Bar */}
      <div className="checkout-bar">
        {uploadProgress && (
          <div style={{ width: '100%', marginBottom: 4 }}>
            <div className="row-between" style={{ fontSize: '0.76rem', fontWeight: 700, color: '#6b4423', marginBottom: 4 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '65%' }}>
                Uploading {uploadProgress.fileIndex}/{uploadProgress.totalFiles}: {uploadProgress.fileName}
              </span>
              <span>
                {uploadProgress.percent}% ({formatFileSize(uploadProgress.loaded)} / {formatFileSize(uploadProgress.total)})
              </span>
            </div>
            <div style={{ width: '100%', height: 7, borderRadius: 999, background: '#e6dac8', overflow: 'hidden' }}>
              <div
                style={{
                  width: `${uploadProgress.percent}%`,
                  height: '100%',
                  background: '#6b4423',
                  transition: 'width 0.12s ease',
                }}
              />
            </div>
          </div>
        )}
        <div>
          <div style={{ fontSize: '0.76rem', color: '#846d59', fontWeight: 600 }}>
            {t('totalPayable')} • {items.length} {t('filesAdded')} • {orderCalc.totalSheets} {t('sheets')}
          </div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#2c1e14' }}>
            {formatINR(orderCalc.total)}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-lg"
          onClick={handleSubmit}
          disabled={isSending || shopClosed || items.length === 0 || hasInvalidRange}
        >
          {isSending ? <RefreshCw size={18} className="spin" /> : <Send size={18} />}
          <span>{isSending ? t('sending') : t('sendToShop')}</span>
        </button>
      </div>

      {scannerModalMode && (
        <DocumentScannerModal
          initialMode={scannerModalMode}
          onClose={() => setScannerModalMode(null)}
          onAddFile={async (file) => {
            await addFiles([file]);
            showToast(
              scannerModalMode === 'signature'
                ? 'Signature added (background removed)!'
                : 'Scanned document added!',
              'success'
            );
          }}
          t={t}
        />
      )}
    </div>
  );
}
