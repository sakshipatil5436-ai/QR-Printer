import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Menu,
  Languages,
  Printer,
  CheckCircle2,
  AlertCircle,
  LogIn,
  LogOut,
  ArrowLeft,
  ClipboardList,
} from 'lucide-react';
import HomeScreen from './components/HomeScreen';
import SideMenuDrawer from './components/SideMenuDrawer';
import CustomerFlow from './components/CustomerFlow';
import CustomerOrders from './components/CustomerOrders';
import ShopkeeperDashboard from './components/ShopkeeperDashboard';
import ShopQRStandee from './components/ShopQRStandee';
import ShopSettings from './components/ShopSettings';
import ShopkeeperLogin from './components/ShopkeeperLogin';
import FilePreviewModal from './components/FilePreviewModal';
import { createTranslator } from './utils/i18n';
import { loadSession, clearSession } from './utils/auth';
import { decodeShopQR } from './utils/qrPayload';
import { resolveApiBaseUrl } from './utils/apiConfig';
import {
  loadShopConfig,
  saveShopConfig,
  loadOrders,
  saveOrders,
  subscribeSync,
  subscribeSupabaseOrders,
  subscribeServerEvents,
  fetchSupabaseOrders,
  fetchShopByCode,
  updateOrderStatus,
  deleteOrderDocuments,
  deleteOrderById,
  fetchServerOrders,
  purgeExpiredLocalFiles,
} from './utils/storage';
import { isSupabaseConfigured } from './utils/supabaseClient';
import { playNewOrderChime } from './utils/audioAlert';

function detectQrLinkShop(fallbackShop) {
  if (typeof window === 'undefined') return null;
  const search = window.location.search;
  if (!search || search.length < 3) return null;
  const params = new URLSearchParams(search);
  if (
    params.get('s') ||
    params.get('shop') ||
    params.get('shopCode') ||
    params.get('code') ||
    params.get('u')
  ) {
    return decodeShopQR(window.location.href, fallbackShop);
  }
  return null;
}

export default function App() {
  const [lang, setLang] = useState(() => localStorage.getItem('printqr_lang') || 'en');
  const [shop, setShop] = useState(() => loadShopConfig());
  const [qrScannedShop, setQrScannedShop] = useState(() => detectQrLinkShop(loadShopConfig()));

  // When a customer scans the QR code with their normal phone camera (no app install!),
  // the browser opens with ?s=... and ONLY shows the Customer Web Upload Page.
  const isCustomerWebMode = Boolean(qrScannedShop);
  const [customerWebTab, setCustomerWebTab] = useState('upload'); // 'upload' | 'orders'

  // Shopkeeper Android App state (default when opened without QR query params)
  const [view, setView] = useState('home'); // 'home' | 'shop-queue' | 'shop-qr' | 'shop-settings' | 'customer-preview'
  const [menuOpen, setMenuOpen] = useState(false);
  const [shopSession, setShopSession] = useState(() => loadSession());
  const [orders, setOrders] = useState(() => loadOrders());
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [previewFile, setPreviewFile] = useState(null);
  const [toast, setToast] = useState(null);

  const toastTimerRef = useRef(null);
  const prevOrderIdsRef = useRef(new Set(orders.map((o) => o.id)));
  const t = createTranslator(lang);

  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type });
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 3600);
  }, []);

  const toggleLang = () => {
    setLang((prev) => {
      const next = prev === 'en' ? 'mr' : 'en';
      localStorage.setItem('printqr_lang', next);
      return next;
    });
  };

  // Real-time cross-tab sync (BroadcastChannel + localStorage events)
  useEffect(() => {
    const unsubscribe = subscribeSync((event) => {
      if (event.type === 'SHOP_UPDATED' && event.shop) {
        setShop(event.shop);
        setQrScannedShop((prev) =>
          prev && prev.shopId === event.shop.shopId ? event.shop : prev
        );
      } else if (event.type === 'ORDER_CREATED' && event.order) {
        setOrders((prev) => {
          if (prev.some((o) => o.id === event.order.id)) return prev;
          return [event.order, ...prev];
        });
        if (!prevOrderIdsRef.current.has(event.order.id)) {
          prevOrderIdsRef.current.add(event.order.id);
          if (!isCustomerWebMode) {
            if (soundEnabled) playNewOrderChime();
            showToast(`${t('newOrderAlert')} #${event.order.token}`, 'success');
          }
        }
      } else if (event.type === 'ORDER_UPDATED' && event.order) {
        setOrders((prev) =>
          prev.map((o) => (o.id === event.order.id ? event.order : o))
        );
        if (event.order.status === 'READY') {
          if (soundEnabled) playNewOrderChime();
          showToast(`#${event.order.token} — ${t('statusReady')}!`, 'success');
        }
      } else if (event.type === 'ORDER_DELETED') {
        setOrders((prev) => prev.filter((o) => o.id !== event.orderId));
      } else if (event.type === 'ORDERS_REPLACED' && Array.isArray(event.orders)) {
        setOrders(event.orders);
      }
    });
    return unsubscribe;
  }, [soundEnabled, showToast, t, isCustomerWebMode]);

  // Periodically auto-delete expired files from temporary local IndexedDB (60-min policy)
  useEffect(() => {
    const runCleanup = async () => {
      const { changed, orders: next } = await purgeExpiredLocalFiles();
      if (changed) {
        setOrders(next);
        showToast(t('fileExpiredBadge'), 'info');
      }
    };
    runCleanup();
    const timer = setInterval(runCleanup, 10000);
    return () => clearInterval(timer);
  }, [showToast, t]);

  // Load live shop rates & open/closed status from Supabase when customer scans QR link
  useEffect(() => {
    if (!qrScannedShop?.shopId || !isSupabaseConfigured) return;
    let active = true;
    fetchShopByCode(qrScannedShop.shopId).then((liveShop) => {
      if (active && liveShop) {
        setQrScannedShop((prev) => (prev ? { ...prev, ...liveShop } : liveShop));
      }
    });
    return () => {
      active = false;
    };
  }, [qrScannedShop?.shopId]);

  // Real-time cloud sync via Supabase Postgres Realtime (works across ANY 4G/5G/Wi-Fi!)
  useEffect(() => {
    const activeShopId = qrScannedShop?.shopId || shopSession?.shopId || shop.shopId || '';
    if (!isSupabaseConfigured || !activeShopId) return;

    const unsubSupa = subscribeSupabaseOrders(activeShopId, {
      onOrderCreated: (ord) => {
        setOrders((prev) => {
          if (prev.some((o) => o.id === ord.id)) return prev;
          const next = [ord, ...prev];
          saveOrders(next);
          return next;
        });
        if (!prevOrderIdsRef.current.has(ord.id)) {
          prevOrderIdsRef.current.add(ord.id);
          if (!isCustomerWebMode) {
            if (soundEnabled) playNewOrderChime();
            showToast(`${t('newOrderAlert')} #${ord.token}`, 'success');
          }
        }
      },
      onOrderUpdated: (ord) => {
        setOrders((prev) => {
          const next = prev.map((o) => (o.id === ord.id ? ord : o));
          saveOrders(next);
          return next;
        });
        if (ord.status === 'READY') {
          if (soundEnabled) playNewOrderChime();
          showToast(`#${ord.token} — ${t('statusReady')}!`, 'success');
        }
      },
      onDocExpired: (ord) => {
        setOrders((prev) => {
          const next = prev.map((o) => (o.id === ord.id ? ord : o));
          saveOrders(next);
          return next;
        });
        showToast(`#${ord.token} — ${t('fileExpiredBadge')}`, 'info');
      },
      onOrderDeleted: (orderId) => {
        setOrders((prev) => {
          const next = prev.filter((o) => o.id !== orderId);
          saveOrders(next);
          return next;
        });
      },
    });

    // Load initial cloud orders for logged-in shopkeeper
    if (!isCustomerWebMode && shopSession?.shopId) {
      fetchSupabaseOrders(shopSession.shopId).then((remote) => {
        if (remote) {
          remote.forEach((o) => prevOrderIdsRef.current.add(o.id));
          setOrders(remote);
          saveOrders(remote);
        }
      });
    }

    return unsubSupa;
  }, [qrScannedShop?.shopId, shopSession?.shopId, shop.shopId, isCustomerWebMode, soundEnabled, showToast, t]);

  // Real-time cloud SSE notifications (optional Node.js backend fallback)
  useEffect(() => {
    if (isSupabaseConfigured && shopSession?.viaSupabase) return;
    const activeServerUrl = resolveApiBaseUrl(qrScannedShop?.serverUrl || shop.serverUrl || '');
    if (activeServerUrl === null) return;

    const unsubscribeSse = subscribeServerEvents(activeServerUrl, {
      onOrderCreated: (ord) => {
        setOrders((prev) => {
          if (prev.some((o) => o.id === ord.id)) return prev;
          const next = [ord, ...prev];
          saveOrders(next);
          return next;
        });
        if (!prevOrderIdsRef.current.has(ord.id)) {
          prevOrderIdsRef.current.add(ord.id);
          if (!isCustomerWebMode) {
            if (soundEnabled) playNewOrderChime();
            showToast(`${t('newOrderAlert')} #${ord.token}`, 'success');
          }
        }
      },
      onOrderUpdated: (ord) => {
        setOrders((prev) => {
          const next = prev.map((o) => (o.id === ord.id ? ord : o));
          saveOrders(next);
          return next;
        });
        if (ord.status === 'READY') {
          if (soundEnabled) playNewOrderChime();
          showToast(`#${ord.token} — ${t('statusReady')}!`, 'success');
        }
      },
      onDocExpired: (ord) => {
        setOrders((prev) => {
          const next = prev.map((o) => (o.id === ord.id ? ord : o));
          saveOrders(next);
          return next;
        });
        showToast(`#${ord.token} — ${t('fileExpiredBadge')}`, 'info');
      },
      onOrderDeleted: (orderId) => {
        setOrders((prev) => {
          const next = prev.filter((o) => o.id !== orderId);
          saveOrders(next);
          return next;
        });
      },
    });

    let cancelled = false;
    const poll = async () => {
      if (isCustomerWebMode || !shopSession?.token) return;
      const remote = await fetchServerOrders(activeServerUrl, shopSession.token);
      if (cancelled || !remote) return;
      setOrders(remote);
      saveOrders(remote);
    };

    poll();
    const timer = setInterval(poll, 8000);
    return () => {
      cancelled = true;
      clearInterval(timer);
      unsubscribeSse();
    };
  }, [shop.serverUrl, qrScannedShop?.serverUrl, shopSession?.token, shopSession?.viaSupabase, isCustomerWebMode, soundEnabled, showToast, t]);

  const handleClosePreview = () => {
    if (previewFile?.isObjectUrl && previewFile?.url) {
      URL.revokeObjectURL(previewFile.url);
    }
    setPreviewFile(null);
  };

  const handleOrderCreated = (newOrder) => {
    prevOrderIdsRef.current.add(newOrder.id);
    setOrders((prev) => {
      if (prev.some((o) => o.id === newOrder.id)) return prev;
      return [newOrder, ...prev];
    });
  };

  const handleUpdateOrder = async (orderId, patch) => {
    const next = await updateOrderStatus(orderId, patch, {
      serverUrl: shop.serverUrl,
      authToken: shopSession?.token || '',
    });
    setOrders(next);
  };

  const handleCustomerCancel = async (orderId, reason) => {
    const next = await updateOrderStatus(
      orderId,
      { status: 'CANCELLED', statusReason: reason || '' },
      { serverUrl: qrScannedShop?.serverUrl || shop.serverUrl }
    );
    setOrders(next);
    showToast(t('statusCancelled'), 'info');
  };

  const handleDeleteOrderFiles = async (orderId) => {
    const next = await deleteOrderDocuments(orderId, {
      serverUrl: shop.serverUrl,
      authToken: shopSession?.token || '',
    });
    setOrders(next);
    showToast(t('fileExpiredBadge'), 'info');
  };

  const handleDeleteOrder = async (orderId) => {
    const next = await deleteOrderById(orderId, {
      serverUrl: shop.serverUrl,
      authToken: shopSession?.token || '',
    });
    setOrders(next);
    showToast('Order removed', 'info');
  };

  const handleSaveShopSettings = (updatedForm) => {
    const saved = saveShopConfig(updatedForm);
    setShop(saved);
  };

  const handleLoginSuccess = (session, shopPatch) => {
    setShopSession(session);
    if (shopPatch) {
      const updated = saveShopConfig({ ...shop, ...shopPatch });
      setShop(updated);
    }
    setView('shop-queue');
    showToast(`${t('loggedInAs')} ${session.ownerName}`, 'success');
  };

  const handleLogout = async () => {
    await clearSession(shop.serverUrl);
    setShopSession(null);
    setView('home');
    showToast(t('loggedOutToast'), 'info');
  };

  // ============================================================================
  // CUSTOMER NO-APP WEB PORTAL (Opens automatically when customer scans QR link)
  // ============================================================================
  if (isCustomerWebMode) {
    return (
      <div className="app-shell">
        <header className="top-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="brand-icon">
              <Printer size={19} />
            </div>
            <div>
              <div className="brand-name">{qrScannedShop.shopName}</div>
              <div className="brand-sub" style={{ display: 'block' }}>
                {t('customerWebBadge')}
              </div>
            </div>
          </div>

          <div className="header-actions">
            <button
              type="button"
              className="btn btn-soft btn-sm"
              onClick={() => setCustomerWebTab(customerWebTab === 'upload' ? 'orders' : 'upload')}
              style={{ borderRadius: 999, padding: '6px 11px' }}
            >
              <ClipboardList size={14} />
              <span>{customerWebTab === 'upload' ? t('navOrders') : t('menuSendPrint')}</span>
            </button>
            <button type="button" className="lang-btn" onClick={toggleLang} title="Switch Language">
              <Languages size={14} />
              <span>{t('switchLang')}</span>
            </button>
          </div>
        </header>

        <main className="main-content" style={{ paddingBottom: 32 }}>
          {customerWebTab === 'upload' ? (
            <CustomerFlow
              shop={qrScannedShop}
              onChangeShop={() => {
                setQrScannedShop(null);
                window.history.replaceState({}, '', window.location.pathname);
              }}
              onOrderCreated={handleOrderCreated}
              onViewOrders={() => setCustomerWebTab('orders')}
              onPreviewFile={setPreviewFile}
              showToast={showToast}
              lang={lang}
              t={t}
            />
          ) : (
            <CustomerOrders
              orders={orders}
              onGoScan={() => setCustomerWebTab('upload')}
              onCancelOrder={handleCustomerCancel}
              lang={lang}
              t={t}
            />
          )}
        </main>

        {previewFile && (
          <FilePreviewModal fileInfo={previewFile} onClose={handleClosePreview} t={t} />
        )}

        {toast && (
          <div className={`toast ${toast.type}`}>
            {toast.type === 'error' ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
            <span>{toast.message}</span>
          </div>
        )}
      </div>
    );
  }

  // ============================================================================
  // SHOPKEEPER-ONLY ANDROID APP & DASHBOARD
  // ============================================================================
  const isShopRoute = view === 'shop-queue' || view === 'shop-qr' || view === 'shop-settings';
  const activeView = isShopRoute && !shopSession ? 'shop-login' : view;
  const pendingBadgeCount = orders.filter((o) =>
    ['WAITING', 'PENDING'].includes(String(o.status).toUpperCase())
  ).length;

  return (
    <div className="app-shell">
      <header className="top-header no-print">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            className="hamburger-btn"
            onClick={() => setMenuOpen(true)}
            aria-label="Open menu"
          >
            <Menu size={22} />
            {pendingBadgeCount > 0 && <span className="hamburger-dot" />}
          </button>

          <button type="button" className="brand-btn" onClick={() => setView('home')}>
            <div className="brand-icon">
              <Printer size={19} />
            </div>
            <div>
              <div className="brand-name">{t('appName')}</div>
              <div className="brand-sub">{t('shopkeeperOnlySubtitle')}</div>
            </div>
          </button>
        </div>

        <div className="header-actions">
          <button type="button" className="lang-btn" onClick={toggleLang} title="Switch Language">
            <Languages size={14} />
            <span>{t('switchLang')}</span>
          </button>

          {!shopSession ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setView('shop-queue')}
              style={{ borderRadius: 999, padding: '6px 12px' }}
            >
              <LogIn size={14} />
              <span>{t('headerLoginBtn')}</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-danger-soft btn-sm"
              onClick={handleLogout}
              style={{ borderRadius: 999, padding: '6px 12px' }}
            >
              <LogOut size={14} />
              <span>{t('logoutBtn')}</span>
            </button>
          )}
        </div>
      </header>

      <SideMenuDrawer
        isOpen={menuOpen}
        onClose={() => setMenuOpen(false)}
        activeView={activeView}
        onNavigate={setView}
        shopSession={shopSession}
        pendingCount={pendingBadgeCount}
        onLogout={handleLogout}
        onToggleLang={toggleLang}
        t={t}
      />

      <main className="main-content" style={{ paddingBottom: 32 }}>
        {view === 'home' && (
          <HomeScreen orders={orders} t={t} onOpenMenu={() => setMenuOpen(true)} />
        )}

        {view === 'customer-preview' && (
          <div>
            <div className="row-between" style={{ marginBottom: 12 }}>
              <span className="badge badge-printing">{t('customerPreviewBanner')}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setView(shopSession ? 'shop-qr' : 'home')}
              >
                <ArrowLeft size={14} />
                Back to Shopkeeper App
              </button>
            </div>
            <CustomerFlow
              shop={shop}
              onChangeShop={() => setView('shop-qr')}
              onOrderCreated={(ord) => {
                handleOrderCreated(ord);
                showToast(`${t('orderSentTitle')} #${ord.token}`, 'success');
              }}
              onViewOrders={() => setView(shopSession ? 'shop-queue' : 'home')}
              onPreviewFile={setPreviewFile}
              showToast={showToast}
              lang={lang}
              t={t}
            />
          </div>
        )}

        {isShopRoute &&
          (!shopSession ? (
            <ShopkeeperLogin
              shop={shop}
              onLoginSuccess={handleLoginSuccess}
              onGoCustomer={() => setView('customer-preview')}
              t={t}
            />
          ) : (
            <>
              {view === 'shop-queue' && (
                <ShopkeeperDashboard
                  shop={shop}
                  session={shopSession}
                  orders={orders}
                  soundEnabled={soundEnabled}
                  onToggleSound={() => setSoundEnabled((s) => !s)}
                  onUpdateOrder={handleUpdateOrder}
                  onDeleteOrderFiles={handleDeleteOrderFiles}
                  onDeleteOrder={handleDeleteOrder}
                  onPreviewFile={setPreviewFile}
                  onLogout={handleLogout}
                  showToast={showToast}
                  lang={lang}
                  t={t}
                />
              )}

              {view === 'shop-qr' && (
                <ShopQRStandee shop={shop} showToast={showToast} t={t} />
              )}

              {view === 'shop-settings' && (
                <ShopSettings
                  shop={shop}
                  session={shopSession}
                  onSave={handleSaveShopSettings}
                  onLogout={handleLogout}
                  showToast={showToast}
                  t={t}
                />
              )}
            </>
          ))}
      </main>

      {previewFile && (
        <FilePreviewModal fileInfo={previewFile} onClose={handleClosePreview} t={t} />
      )}

      {toast && (
        <div className={`toast ${toast.type}`}>
          {toast.type === 'error' ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
