import { useEffect } from 'react';
import {
  X,
  Home,
  QrCode,
  ClipboardList,
  Store,
  Settings,
  LogOut,
  LogIn,
  Lock,
  Languages,
  Printer,
  ChevronRight,
  ExternalLink,
} from 'lucide-react';

export default function SideMenuDrawer({
  isOpen,
  onClose,
  activeView,
  onNavigate,
  shopSession,
  pendingCount,
  onLogout,
  onToggleLang,
  t,
}) {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const nav = (view) => {
    onNavigate(view);
    onClose();
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="side-drawer" onClick={(e) => e.stopPropagation()} aria-label="Shopkeeper Menu">
        {/* Drawer Header */}
        <div className="drawer-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="drawer-brand-icon">
              <Printer size={20} />
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: '1.08rem', color: '#fffaf3' }}>
                {t('appName')}
              </div>
              <div style={{ fontSize: '0.72rem', color: 'rgba(255, 250, 243, 0.82)' }}>
                {shopSession ? `${shopSession.ownerName}` : t('shopkeeperOnlySubtitle')}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="drawer-close-btn"
            onClick={onClose}
            aria-label="Close menu"
          >
            <X size={20} />
          </button>
        </div>

        {/* Shopkeeper-Only Menu List */}
        <div className="drawer-body">
          <button
            type="button"
            className={`drawer-item ${activeView === 'home' ? 'active' : ''}`}
            onClick={() => nav('home')}
          >
            <Home size={19} />
            <span>{t('menuDashboard')}</span>
            <ChevronRight size={15} className="drawer-arrow" />
          </button>

          <div className="drawer-section-label" style={{ marginTop: 10 }}>
            {t('shopkeeperMode')}
          </div>

          {!shopSession ? (
            <button
              type="button"
              className={`drawer-item ${activeView === 'shop-login' ? 'active' : ''}`}
              onClick={() => nav('shop-queue')}
              style={{ color: '#6b4423', fontWeight: 700 }}
            >
              <LogIn size={19} />
              <span>{t('loginTitle')}</span>
              <ChevronRight size={15} className="drawer-arrow" />
            </button>
          ) : (
            <button
              type="button"
              className="drawer-item drawer-logout"
              onClick={() => {
                onLogout();
                onClose();
              }}
            >
              <LogOut size={19} />
              <span>{t('logoutBtn')} ({shopSession.ownerName})</span>
            </button>
          )}

          <button
            type="button"
            className={`drawer-item ${activeView === 'shop-queue' ? 'active' : ''}`}
            onClick={() => nav('shop-queue')}
          >
            {shopSession ? <Store size={19} /> : <Lock size={18} />}
            <span>{t('menuShopOrders')}</span>
            {shopSession && pendingCount > 0 ? (
              <span className="drawer-badge">{pendingCount}</span>
            ) : (
              !shopSession && <Lock size={14} className="drawer-arrow" />
            )}
          </button>

          <button
            type="button"
            className={`drawer-item ${activeView === 'shop-qr' ? 'active' : ''}`}
            onClick={() => nav('shop-qr')}
          >
            <QrCode size={19} />
            <span>{t('navMyQr')}</span>
            {!shopSession && <Lock size={14} className="drawer-arrow" />}
          </button>

          <button
            type="button"
            className={`drawer-item ${activeView === 'shop-settings' ? 'active' : ''}`}
            onClick={() => nav('shop-settings')}
          >
            <Settings size={19} />
            <span>{t('navSettings')}</span>
            {!shopSession && <Lock size={14} className="drawer-arrow" />}
          </button>

          <div className="drawer-section-label" style={{ marginTop: 14 }}>
            {t('customerWebSection')}
          </div>

          <button
            type="button"
            className={`drawer-item ${activeView === 'customer-preview' ? 'active' : ''}`}
            onClick={() => nav('customer-preview')}
          >
            <ExternalLink size={18} />
            <span>{t('previewCustomerLink')}</span>
            <ChevronRight size={15} className="drawer-arrow" />
          </button>
        </div>

        {/* Drawer Footer */}
        <div className="drawer-footer">
          <button type="button" className="drawer-item" onClick={onToggleLang}>
            <Languages size={18} />
            <span>{t('switchLang')}</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
