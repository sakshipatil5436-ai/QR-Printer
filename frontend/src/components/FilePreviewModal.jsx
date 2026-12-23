import { useEffect } from 'react';
import { X, Printer, Download, FileText } from 'lucide-react';
import { isImageFile, isPdfFile } from '../utils/fileStore';

export default function FilePreviewModal({ fileInfo, onClose, t }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!fileInfo) return null;

  const isImg = isImageFile(fileInfo.type, fileInfo.name);
  const isPdf = isPdfFile(fileInfo.type, fileInfo.name);

  const handlePrint = () => {
    const win = window.open(fileInfo.url, '_blank', 'noopener,noreferrer');
    if (win) {
      win.focus();
      setTimeout(() => {
        try {
          win.print();
        } catch {
          // ignore cross-origin print restriction
        }
      }, 600);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <FileText size={18} color="#6b4423" />
            <strong
              style={{
                fontSize: '0.92rem',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {fileInfo.name}
            </strong>
          </div>
          <div className="row-gap">
            <button type="button" className="btn btn-soft btn-sm" onClick={handlePrint}>
              <Printer size={15} />
              <span>{t('printDoc')}</span>
            </button>
            <a
              href={fileInfo.url}
              download={fileInfo.name}
              className="btn btn-secondary btn-sm"
            >
              <Download size={15} />
              <span>{t('downloadDoc')}</span>
            </a>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onClose}
              aria-label="Close preview"
              style={{ padding: '7px 9px' }}
            >
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="modal-body">
          {isImg ? (
            <div
              className={/Signature_NoBG/i.test(fileInfo.name || '') ? 'checkerboard-bg' : ''}
              style={{ borderRadius: 12, padding: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <img
                src={fileInfo.url}
                alt={fileInfo.name}
                style={{ maxWidth: '100%', maxHeight: '72vh', borderRadius: 8, objectFit: 'contain' }}
              />
            </div>
          ) : isPdf ? (
            <iframe
              title={fileInfo.name}
              src={fileInfo.url}
              style={{ width: '100%', height: '70vh', border: 'none', borderRadius: 10, background: 'white' }}
            />
          ) : (
            <div style={{ textAlign: 'center', padding: 32 }}>
              <FileText size={48} color="#846d59" />
              <p className="muted" style={{ marginTop: 12 }}>
                Preview is not available for this file format. Use Download or Print/Open above.
              </p>
              <a
                href={fileInfo.url}
                download={fileInfo.name}
                className="btn btn-primary"
                style={{ marginTop: 8 }}
              >
                <Download size={16} />
                {t('downloadDoc')}
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
