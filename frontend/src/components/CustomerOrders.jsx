import { Clock, FileText, QrCode, XCircle } from 'lucide-react';
import { formatINR } from '../utils/pricing';
import ExpiryCountdown from './ExpiryCountdown';

const STATUS_FLOW = ['WAITING', 'ACCEPTED', 'PRINTING', 'READY', 'COMPLETED'];

export default function CustomerOrders({ orders, onGoScan, onCancelOrder, lang, t }) {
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

  if (!orders.length) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: '44px 20px' }}>
        <FileText size={42} color="#a6917d" />
        <h3 style={{ margin: '12px 0 6px', fontWeight: 700 }}>{t('noCustomerOrders')}</h3>
        <p className="muted" style={{ margin: '0 auto 18px', maxWidth: 360 }}>
          {t('noCustomerOrdersSub')}
        </p>
        <button type="button" className="btn btn-primary" onClick={onGoScan}>
          <QrCode size={17} />
          {t('iAmCustomer')}
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {orders.map((order) => {
        const upperStatus = String(order.status || 'WAITING').toUpperCase();
        const isClosed = upperStatus === 'REJECTED' || upperStatus === 'CANCELLED';
        const currentIdx = Math.max(0, STATUS_FLOW.indexOf(upperStatus));
        const canCancel = upperStatus === 'WAITING' || upperStatus === 'ACCEPTED';

        return (
          <div key={order.id} className="card" style={{ marginTop: 0 }}>
            <div className="row-between" style={{ alignItems: 'flex-start' }}>
              <div>
                <div className="row-gap">
                  <span style={{ fontWeight: 800, fontSize: '1.15rem', color: '#6b4423' }}>
                    #{order.token}
                  </span>
                  <span className={`badge badge-${upperStatus}`}>{statusLabel(upperStatus)}</span>
                  <span className={`badge ${order.isPaid ? 'badge-open' : 'badge-pending'}`}>
                    {order.isPaid ? t('paid') : t('unpaid')}
                  </span>
                  <ExpiryCountdown
                    expiresAt={order.expiresAt}
                    fileExpired={order.fileExpired}
                    lang={lang}
                    t={t}
                  />
                </div>
                <div className="muted" style={{ fontSize: '0.78rem', marginTop: 4, display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                  <Clock size={12} />
                  <span>{new Date(order.createdAt).toLocaleString()}</span>
                  <span>•</span>
                  <span>{order.shopName}</span>
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 800, fontSize: '1.2rem' }}>
                  {formatINR(order.totalAmount)}
                </div>
                {canCancel && onCancelOrder && (
                  <button
                    type="button"
                    className="btn btn-danger-soft btn-sm"
                    style={{ marginTop: 6 }}
                    onClick={() => {
                      const reason = window.prompt(t('cancelReasonPrompt'), '');
                      if (reason !== null) onCancelOrder(order.id, reason);
                    }}
                  >
                    <XCircle size={13} />
                    {t('cancelOrderBtn')}
                  </button>
                )}
              </div>
            </div>

            {order.statusReason && (
              <div
                style={{
                  marginTop: 10,
                  background: isClosed ? '#fbefed' : '#fdf4e7',
                  border: `1px solid ${isClosed ? '#eac4be' : '#eed3aa'}`,
                  color: isClosed ? '#873126' : '#6e3c0d',
                  borderRadius: 10,
                  padding: '8px 10px',
                  fontSize: '0.82rem',
                }}
              >
                <strong>{statusLabel(upperStatus)}:</strong> {order.statusReason}
              </div>
            )}

            {/* 5-step progress tracker (hidden for REJECTED/CANCELLED) */}
            {!isClosed && (
              <div className="status-track" style={{ gridTemplateColumns: 'repeat(5, 1fr)' }}>
                {STATUS_FLOW.map((st, idx) => {
                  const isDone = idx < currentIdx || upperStatus === 'COMPLETED';
                  const isActive = idx === currentIdx && upperStatus !== 'COMPLETED';
                  return (
                    <div
                      key={st}
                      className={`status-step ${isDone ? 'done' : ''} ${isActive ? 'active' : ''}`}
                    >
                      <div className="status-dot-bar" />
                      <span style={{ fontSize: '0.62rem' }}>
                        {st === 'READY' ? 'READY' : st}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="divider" />

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {order.items.map((doc) => {
                const docSt = String(doc.docStatus || (order.fileExpired ? 'EXPIRED' : 'AVAILABLE')).toUpperCase();
                return (
                  <div key={doc.id} className="row-between" style={{ fontSize: '0.84rem' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {doc.name}
                      </div>
                      <div className="row-gap" style={{ marginTop: 4 }}>
                        <span className={`badge badge-doc-${docSt}`}>{docStatusLabel(docSt)}</span>
                        <span className={`badge ${doc.colorMode === 'color' ? 'badge-color' : 'badge-bw'}`}>
                          {doc.colorMode === 'color' ? t('color') : t('bw')}
                        </span>
                        <span className={`badge ${doc.sides === 'duplex' ? 'badge-duplex' : 'badge-single'}`}>
                          {doc.sides === 'duplex' ? t('duplex') : t('singleSide')}
                        </span>
                        <span className="badge badge-size">{doc.paperSize}</span>
                        <span className="badge badge-qty">× {doc.copies}</span>
                        {doc.binding && doc.binding !== 'none' && (
                          <span className="badge badge-binding">
                            {doc.binding === 'spiral' ? t('bindingSpiral') : t('bindingStaple')}
                          </span>
                        )}
                      </div>
                    </div>
                    <strong>{formatINR(doc.price)}</strong>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
