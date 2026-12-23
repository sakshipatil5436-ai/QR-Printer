import { Wallet, CheckCircle2, Clock, Lightbulb, ShieldCheck, BookOpen, PenTool, QrCode, Menu } from 'lucide-react';
import { formatINR } from '../utils/pricing';

export default function HomeScreen({ orders = [], t, onOpenMenu }) {
  const paidOrders = orders.filter((o) => o.isPaid);
  const unpaidOrders = orders.filter((o) => !o.isPaid);
  const paidTotal = paidOrders.reduce((s, o) => s + (Number(o.totalAmount) || 0), 0);
  const unpaidTotal = unpaidOrders.reduce((s, o) => s + (Number(o.totalAmount) || 0), 0);
  const grandTotal = paidTotal + unpaidTotal;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Clean Payment Overview Card */}
      <div
        className="card"
        style={{
          background: 'linear-gradient(135deg, #6b4423 0%, #4a2d16 62%, #2e1a0c 100%)',
          color: '#fffaf3',
          border: 'none',
          padding: '24px 22px',
          boxShadow: '0 12px 30px rgba(58, 34, 16, 0.24)',
        }}
      >
        <div className="row-between" style={{ alignItems: 'flex-start' }}>
          <div>
            <div style={{ fontSize: '0.78rem', fontWeight: 600, opacity: 0.85, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Wallet size={15} />
              <span>{t('dashPaymentTitle')}</span>
            </div>
            <div style={{ fontSize: '2.25rem', fontWeight: 800, letterSpacing: '-0.02em', marginTop: 4 }}>
              {formatINR(grandTotal)}
            </div>
          </div>
          <span
            style={{
              background: 'rgba(255, 250, 243, 0.16)',
              border: '1px solid rgba(255, 250, 243, 0.28)',
              padding: '5px 11px',
              borderRadius: 999,
              fontSize: '0.74rem',
              fontWeight: 700,
            }}
          >
            {orders.length} {t('dashOrdersLabel')}
          </span>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, 1fr)',
            gap: 10,
            marginTop: 18,
          }}
        >
          <div
            style={{
              background: 'rgba(255, 250, 243, 0.12)',
              borderRadius: 14,
              padding: '12px 14px',
              border: '1px solid rgba(255, 250, 243, 0.16)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.76rem', opacity: 0.88 }}>
              <CheckCircle2 size={14} />
              <span>{t('dashPaidAmount')}</span>
            </div>
            <div style={{ fontSize: '1.25rem', fontWeight: 800, marginTop: 3 }}>
              {formatINR(paidTotal)}
            </div>
            <div style={{ fontSize: '0.72rem', opacity: 0.78 }}>
              {paidOrders.length} {t('paid')}
            </div>
          </div>

          <div
            style={{
              background: 'rgba(255, 250, 243, 0.12)',
              borderRadius: 14,
              padding: '12px 14px',
              border: '1px solid rgba(255, 250, 243, 0.16)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.76rem', opacity: 0.88 }}>
              <Clock size={14} />
              <span>{t('dashPendingAmount')}</span>
            </div>
            <div style={{ fontSize: '1.25rem', fontWeight: 800, marginTop: 3 }}>
              {formatINR(unpaidTotal)}
            </div>
            <div style={{ fontSize: '0.72rem', opacity: 0.78 }}>
              {unpaidOrders.length} {t('unpaid')}
            </div>
          </div>
        </div>
      </div>

      {/* Simple Minimal Illustrations Strip */}
      <div className="simple-visual-grid">
        <div className="simple-visual-card">
          <svg viewBox="0 0 80 64" width="76" height="60" fill="none" aria-hidden="true">
            <rect x="10" y="6" width="60" height="52" rx="10" fill="#f3eae0" stroke="#d4c3aa" strokeWidth="2" />
            <rect x="20" y="16" width="16" height="16" rx="3" stroke="#6b4423" strokeWidth="2.5" />
            <rect x="25" y="21" width="6" height="6" rx="1" fill="#6b4423" />
            <rect x="44" y="16" width="16" height="16" rx="3" stroke="#6b4423" strokeWidth="2.5" />
            <rect x="49" y="21" width="6" height="6" rx="1" fill="#6b4423" />
            <rect x="20" y="38" width="14" height="10" rx="2" fill="#8c3f24" opacity="0.25" />
            <line x1="42" y1="41" x2="60" y2="41" stroke="#6b4423" strokeWidth="2.5" strokeLinecap="round" />
            <line x1="42" y1="47" x2="55" y2="47" stroke="#846d59" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
          <div style={{ fontWeight: 700, fontSize: '0.86rem', color: '#2c1e14', marginTop: 6 }}>
            {t('visualQrLabel')}
          </div>
        </div>

        <div className="simple-visual-card">
          <svg viewBox="0 0 80 64" width="76" height="60" fill="none" aria-hidden="true">
            <rect x="14" y="20" width="52" height="28" rx="7" fill="#6b4423" />
            <rect x="23" y="8" width="34" height="16" rx="3" fill="#ffffff" stroke="#d4c3aa" strokeWidth="2" />
            <rect x="23" y="36" width="34" height="20" rx="3" fill="#fbf7f1" stroke="#d4c3aa" strokeWidth="2" />
            <line x1="29" y1="43" x2="51" y2="43" stroke="#6b4423" strokeWidth="2.2" strokeLinecap="round" />
            <line x1="29" y1="49" x2="45" y2="49" stroke="#a6917d" strokeWidth="2.2" strokeLinecap="round" />
            <circle cx="56" cy="28" r="2.5" fill="#f3eae0" />
          </svg>
          <div style={{ fontWeight: 700, fontSize: '0.86rem', color: '#2c1e14', marginTop: 6 }}>
            {t('visualPrintLabel')}
          </div>
        </div>

        <div className="simple-visual-card">
          <svg viewBox="0 0 80 64" width="76" height="60" fill="none" aria-hidden="true">
            <rect x="10" y="10" width="60" height="44" rx="10" fill="#fbf7f1" stroke="#d4c3aa" strokeWidth="2" strokeDasharray="4 4" />
            <path d="M18 42 C24 22, 30 48, 38 30 C43 18, 46 44, 52 34 C56 28, 60 36, 63 34" stroke="#6b4423" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            <line x1="18" y1="46" x2="62" y2="46" stroke="#ddc7ae" strokeWidth="1.5" />
          </svg>
          <div style={{ fontWeight: 700, fontSize: '0.86rem', color: '#2c1e14', marginTop: 6 }}>
            {t('visualSigLabel')}
          </div>
        </div>
      </div>

      {/* Helpful Advice / Tips Card */}
      <div className="card" style={{ marginTop: 0 }}>
        <h2 className="section-title" style={{ marginBottom: 12 }}>
          <Lightbulb size={19} color="#a15c17" />
          <span>{t('adviceTitle')}</span>
        </h2>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="advice-row">
            <div className="advice-icon">
              <QrCode size={17} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{t('tip1Title')}</div>
              <div className="muted" style={{ fontSize: '0.8rem', marginTop: 2 }}>{t('tip1Desc')}</div>
            </div>
          </div>

          <div className="advice-row">
            <div className="advice-icon">
              <BookOpen size={17} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{t('tip2Title')}</div>
              <div className="muted" style={{ fontSize: '0.8rem', marginTop: 2 }}>{t('tip2Desc')}</div>
            </div>
          </div>

          <div className="advice-row">
            <div className="advice-icon">
              <ShieldCheck size={17} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{t('tip3Title')}</div>
              <div className="muted" style={{ fontSize: '0.8rem', marginTop: 2 }}>{t('tip3Desc')}</div>
            </div>
          </div>

          <div className="advice-row">
            <div className="advice-icon">
              <PenTool size={17} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{t('tip4Title')}</div>
              <div className="muted" style={{ fontSize: '0.8rem', marginTop: 2 }}>{t('tip4Desc')}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Subtle Menu Hint */}
      <button
        type="button"
        onClick={onOpenMenu}
        style={{
          background: '#fbf7f1',
          border: '1px dashed #d4c3aa',
          borderRadius: 14,
          padding: '12px 16px',
          color: '#5c4636',
          fontSize: '0.83rem',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          cursor: 'pointer',
        }}
      >
        <Menu size={16} color="#6b4423" />
        <span>{t('tapMenuHint')}</span>
      </button>
    </div>
  );
}
