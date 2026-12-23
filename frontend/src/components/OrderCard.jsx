import { useCallback, useState } from 'react';
import {
  Printer,
  CheckCircle2,
  Play,
  Trash2,
  Clock,
  Phone,
  Eye,
  Download,
  IndianRupee,
  StickyNote,
  Check,
  XCircle,
  ShieldAlert,
  FileX2,
} from 'lucide-react';
import { formatINR } from '../utils/pricing';
import { formatFileSize } from '../utils/fileStore';
import ExpiryCountdown from './ExpiryCountdown';

export default function OrderCard({
  order,
  onUpdateStatus,
  onTogglePaid,
  onDeleteFiles,
  onDelete,
  onOpenDoc,
  onDownloadDoc,
  lang,
  t,
}) {
  const [localExpired, setLocalExpired] = useState(false);
  const handleExpire = useCallback(() => setLocalExpired(true), []);

  const upperStatus = String(order.status || 'WAITING').toUpperCase();
  const isOrderExpired =
    Boolean(order.fileExpired) ||
    localExpired ||
    (order.expiresAt && Date.now() >= order.expiresAt);

  const statusLabel = (st) => {
    const u = String(st || 'WAITING').toUpperCase();
    if (u === 'ACCEPTED') return t('statusAccepted');
    if (u === 'PRINTING') return t('statusPrinting');
    if (u === 'READY') return t('statusReady');
    if (u === 'COMPLETED') return t('statusCompleted');
    if (u === 'REJECTED') return t('statusRejected');
    if (u === 'CANCELLED') return t('statusCancelled');
    return t('statusPending');
  };

  const docStatusLabel = (st) => {
    const u = String(st || 'AVAILABLE').toUpperCase();
    if (u === 'UPLOADED') return t('docStatusUploaded');
    if (u === 'EXPIRED') return t('docStatusExpired');
    if (u === 'DELETED') return t('docStatusDeleted');
    return t('docStatusAvailable');
  };

  const borderColor =
    upperStatus === 'WAITING'
      ? '#a15c17'
      : upperStatus === 'ACCEPTED'
      ? '#593a22'
      : upperStatus === 'PRINTING'
      ? '#6b4423'
      : upperStatus === 'READY'
      ? '#3e6b48'
      : upperStatus === 'REJECTED' || upperStatus === 'CANCELLED'
      ? '#9e3b2e'
      : '#a6917d';

  const handleReject = () => {
    const reason = window.prompt(t('rejectReasonPrompt'), '');
    if (reason === null) return;
    onUpdateStatus(order.id, { status: 'REJECTED', statusReason: reason.trim() });
  };

  const handleCancel = () => {
    const reason = window.prompt(t('cancelReasonPrompt'), '');
    if (reason === null) return;
    onUpdateStatus(order.id, { status: 'CANCELLED', statusReason: reason.trim() });
  };

  const hasAnyActiveDoc = (order.items || []).some((d) => {
    const ds = String(d.docStatus || '').toUpperCase();
    return !isOrderExpired && ds !== 'EXPIRED' && ds !== 'DELETED';
  });

  return (
    <div
      className="card"
      style={{
        marginTop: 0,
        borderLeft: `4px solid ${borderColor}`,
      }}
    >
      {/* Header */}
      <div className="row-between" style={{ alignItems: 'flex-start' }}>
        <div>
          <div className="row-gap">
            <span style={{ fontWeight: 800, fontSize: '1.22rem', color: '#2c1e14' }}>
              #{order.token}
            </span>
            <span style={{ fontWeight: 700, fontSize: '0.98rem', color: '#4a3728' }}>
              {order.customerName}
            </span>
            <span className={`badge badge-${upperStatus}`}>{statusLabel(upperStatus)}</span>
            <span className={`badge ${order.isPaid ? 'badge-open' : 'badge-pending'}`}>
              {order.isPaid ? t('paid') : t('unpaid')}
            </span>
            <ExpiryCountdown
              expiresAt={order.expiresAt}
              fileExpired={isOrderExpired}
              lang={lang}
              t={t}
              onExpire={handleExpire}
            />
          </div>
          <div
            className="muted"
            style={{
              fontSize: '0.78rem',
              marginTop: 4,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Clock size={12} />
              {new Date(order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
            {order.customerPhone && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Phone size={12} />
                {order.customerPhone}
              </span>
            )}
            <span>
              {order.items.length} {t('filesAdded')} • {order.totalSheets} {t('sheets')}
            </span>
          </div>
        </div>

        <div style={{ textAlign: 'right' }}>
          <div style={{ fontWeight: 800, fontSize: '1.25rem', color: '#6b4423' }}>
            {formatINR(order.totalAmount)}
          </div>
        </div>
      </div>

      {order.statusReason && (
        <div
          style={{
            marginTop: 10,
            background: '#fbefed',
            border: '1px solid #eac4be',
            color: '#873126',
            borderRadius: 10,
            padding: '8px 10px',
            fontSize: '0.82rem',
          }}
        >
          <strong>{statusLabel(upperStatus)}:</strong> {order.statusReason}
        </div>
      )}

      {order.overallNote && (
        <div
          style={{
            marginTop: 10,
            background: '#fdf4e7',
            border: '1px solid #eed3aa',
            color: '#6e3c0d',
            borderRadius: 10,
            padding: '8px 10px',
            fontSize: '0.82rem',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <StickyNote size={14} style={{ flexShrink: 0 }} />
          <span>{order.overallNote}</span>
        </div>
      )}

      {/* Documents List */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
        {order.items.map((doc) => {
          const docStatus = isOrderExpired
            ? doc.docStatus === 'DELETED'
              ? 'DELETED'
              : 'EXPIRED'
            : String(doc.docStatus || 'AVAILABLE').toUpperCase();
          const docLocked = docStatus === 'EXPIRED' || docStatus === 'DELETED';

          return (
            <div
              key={doc.id}
              style={{
                background: '#fbf7f1',
                border: '1px solid #e6dac8',
                borderRadius: 12,
                padding: 12,
              }}
            >
              <div className="row-between" style={{ alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      fontWeight: 700,
                      fontSize: '0.9rem',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={doc.name}
                  >
                    {doc.name}
                  </div>
                  <div className="row-gap" style={{ marginTop: 6 }}>
                    <span className={`badge badge-doc-${docStatus}`}>{docStatusLabel(docStatus)}</span>
                    <span className={`badge ${doc.colorMode === 'color' ? 'badge-color' : 'badge-bw'}`}>
                      {doc.colorMode === 'color' ? t('color').toUpperCase() : t('bw').toUpperCase()}
                    </span>
                    <span className={`badge ${doc.sides === 'duplex' ? 'badge-duplex' : 'badge-single'}`}>
                      {doc.sides === 'duplex' ? t('duplex') : t('singleSide')}
                    </span>
                    <span className="badge badge-size">{doc.paperSize}</span>
                    <span className="badge badge-qty">
                      {doc.copies} {doc.copies > 1 ? 'COPIES' : 'COPY'}
                    </span>
                    <span className="badge badge-single">
                      {doc.pageRangeMode === 'custom' && doc.pageRange
                        ? `Pages: ${doc.pageRange} (${doc.selectedPages})`
                        : `${doc.selectedPages} ${t('pages')}`}
                    </span>
                    {doc.binding && doc.binding !== 'none' && (
                      <span className="badge badge-binding">
                        {doc.binding === 'spiral' ? t('bindingSpiral') : t('bindingStaple')}
                      </span>
                    )}
                    {doc.orientation === 'landscape' && (
                      <span className="badge badge-single">{t('landscape')}</span>
                    )}
                  </div>
                  {doc.note && (
                    <div style={{ fontSize: '0.78rem', color: '#5c4636', marginTop: 6 }}>
                      <strong>Note:</strong> {doc.note}
                    </div>
                  )}
                  <div className="muted" style={{ fontSize: '0.74rem', marginTop: 4 }}>
                    {formatFileSize(doc.size)} • {doc.totalSheets} {t('sheets')} • <strong>{formatINR(doc.price)}</strong>
                  </div>
                </div>

                <div className="row-gap">
                  {docLocked ? (
                    <span
                      className="badge"
                      style={{ background: '#fbefed', color: '#873126', borderColor: '#eac4be' }}
                      title={t('fileExpiredMsg')}
                    >
                      {t('fileExpiredBadge')}
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn btn-soft btn-sm"
                        onClick={() => onOpenDoc(doc)}
                      >
                        <Eye size={14} />
                        {t('printDoc')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onDownloadDoc(doc)}
                        title={t('downloadDoc')}
                        style={{ padding: '7px 9px' }}
                      >
                        <Download size={14} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Downloaded copy disclaimer */}
      <div
        style={{
          marginTop: 10,
          fontSize: '0.73rem',
          color: '#846d59',
          display: 'flex',
          alignItems: 'flex-start',
          gap: 5,
          lineHeight: 1.4,
        }}
      >
        <ShieldAlert size={13} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>{t('downloadedCopyDisclaimer')}</span>
      </div>

      {/* Workflow Action Buttons (NEVER auto-completed or auto-paid) */}
      <div className="divider" />
      <div className="row-between">
        <div className="row-gap">
          {upperStatus === 'WAITING' && (
            <>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onUpdateStatus(order.id, { status: 'ACCEPTED' })}
              >
                <Check size={14} />
                {t('acceptOrderBtn')}
              </button>
              <button
                type="button"
                className="btn btn-danger-soft btn-sm"
                onClick={handleReject}
              >
                <XCircle size={14} />
                {t('rejectOrderBtn')}
              </button>
            </>
          )}

          {upperStatus === 'ACCEPTED' && (
            <>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onUpdateStatus(order.id, { status: 'PRINTING' })}
              >
                <Play size={14} />
                {t('acceptPrint')}
              </button>
              <button
                type="button"
                className="btn btn-danger-soft btn-sm"
                onClick={handleCancel}
              >
                <XCircle size={14} />
                {t('cancelOrderBtn')}
              </button>
            </>
          )}

          {upperStatus === 'PRINTING' && (
            <button
              type="button"
              className="btn btn-success btn-sm"
              onClick={() => onUpdateStatus(order.id, { status: 'READY' })}
            >
              <Printer size={14} />
              {t('markReady')}
            </button>
          )}

          {upperStatus === 'READY' && (
            <button
              type="button"
              className="btn btn-success btn-sm"
              onClick={() => onUpdateStatus(order.id, { status: 'COMPLETED' })}
            >
              <CheckCircle2 size={14} />
              {t('markCompleted')}
            </button>
          )}

          <button
            type="button"
            className={`btn btn-sm ${order.isPaid ? 'btn-secondary' : 'btn-soft'}`}
            onClick={() => onTogglePaid(order.id, !order.isPaid)}
          >
            <IndianRupee size={14} />
            {order.isPaid ? t('paid') : t('markPaid')}
          </button>
        </div>

        <div className="row-gap">
          {hasAnyActiveDoc && onDeleteFiles && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onDeleteFiles(order.id)}
              title={t('deleteFileNowBtn')}
            >
              <FileX2 size={14} />
              {t('deleteFileNowBtn')}
            </button>
          )}
          <button
            type="button"
            className="btn btn-danger-soft btn-sm"
            onClick={() => onDelete(order.id)}
            title={t('deleteOrder')}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
