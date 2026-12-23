import { useMemo, useState } from 'react';
import {
  Search,
  Volume2,
  VolumeX,
  Inbox,
  Wifi,
  HardDrive,
  LogOut,
  UserCheck,
} from 'lucide-react';
import OrderCard from './OrderCard';
import { formatINR } from '../utils/pricing';
import { resolveDocumentUrl } from '../utils/storage';

export default function ShopkeeperDashboard({
  shop,
  session,
  orders,
  soundEnabled,
  onToggleSound,
  onUpdateOrder,
  onDeleteOrderFiles,
  onDeleteOrder,
  onPreviewFile,
  onLogout,
  showToast,
  lang,
  t,
}) {
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  const stats = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const todayOrders = orders.filter((o) => o.createdAt >= startOfDay.getTime());
    return {
      todayCount: todayOrders.length,
      pendingCount: orders.filter((o) => ['WAITING', 'ACCEPTED', 'PRINTING'].includes(String(o.status).toUpperCase())).length,
      readyCount: orders.filter((o) => String(o.status).toUpperCase() === 'READY').length,
      revenue: todayOrders.filter((o) => o.isPaid).reduce((sum, o) => sum + (Number(o.totalAmount) || 0), 0),
    };
  }, [orders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((ord) => {
      const st = String(ord.status || 'WAITING').toUpperCase();
      if (filter === 'CLOSED') {
        if (st !== 'REJECTED' && st !== 'CANCELLED') return false;
      } else if (filter !== 'ALL' && st !== filter) {
        return false;
      }
      if (!q) return true;
      return (
        ord.token.toLowerCase().includes(q) ||
        ord.customerName.toLowerCase().includes(q) ||
        (ord.customerPhone || '').toLowerCase().includes(q) ||
        ord.items.some((i) => i.name.toLowerCase().includes(q))
      );
    });
  }, [orders, filter, search]);

  const handleOpenDoc = async (docItem) => {
    const resolved = await resolveDocumentUrl(docItem, {
      serverUrl: shop.serverUrl,
      authToken: session?.token || '',
      download: false,
    });
    if (!resolved || resolved.expired) {
      showToast(t('fileExpiredMsg'), 'error');
      return;
    }
    onPreviewFile(resolved);
  };

  const handleDownloadDoc = async (docItem) => {
    const resolved = await resolveDocumentUrl(docItem, {
      serverUrl: shop.serverUrl,
      authToken: session?.token || '',
      download: true,
    });
    if (!resolved || resolved.expired) {
      showToast(t('fileExpiredMsg'), 'error');
      return;
    }
    const a = document.createElement('a');
    a.href = resolved.url;
    a.download = resolved.name || docItem.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast(t('downloadedCopyDisclaimer'), 'info');
    if (resolved.isObjectUrl) {
      setTimeout(() => URL.revokeObjectURL(resolved.url), 10000);
    }
  };

  const counts = useMemo(() => {
    const byStatus = (s) => orders.filter((o) => String(o.status).toUpperCase() === s).length;
    return {
      ALL: orders.length,
      WAITING: byStatus('WAITING'),
      ACCEPTED: byStatus('ACCEPTED'),
      PRINTING: byStatus('PRINTING'),
      READY: byStatus('READY'),
      COMPLETED: byStatus('COMPLETED'),
      CLOSED: byStatus('REJECTED') + byStatus('CANCELLED'),
    };
  }, [orders]);

  return (
    <div>
      {/* Status & Controls Bar */}
      <div className="row-between" style={{ marginBottom: 12 }}>
        <div className="row-gap">
          <span className={`badge ${shop.serverUrl ? 'badge-printing' : 'badge-single'}`}>
            {shop.serverUrl ? <Wifi size={12} /> : <HardDrive size={12} />}
            {shop.serverUrl ? t('wifiConnected') : t('localMode')}
          </span>
          <span className={`badge ${shop.isOpen !== false ? 'badge-open' : 'badge-closed'}`}>
            {shop.isOpen !== false ? t('shopOpen') : t('shopClosed')}
          </span>
          {session?.ownerName && (
            <span className="badge badge-single">
              <UserCheck size={12} /> {session.ownerName}
            </span>
          )}
        </div>

        <div className="row-gap">
          <button
            type="button"
            className={`btn btn-sm ${soundEnabled ? 'btn-soft' : 'btn-secondary'}`}
            onClick={onToggleSound}
          >
            {soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
            {soundEnabled ? t('soundOn') : t('soundOff')}
          </button>
          {onLogout && (
            <button type="button" className="btn btn-danger-soft btn-sm" onClick={onLogout}>
              <LogOut size={14} />
              {t('logoutBtn')}
            </button>
          )}
        </div>
      </div>

      {/* Stats Grid */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">{t('statToday')}</div>
          <div className="stat-value">{stats.todayCount}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{t('statPending')}</div>
          <div className="stat-value" style={{ color: '#a15c17' }}>
            {stats.pendingCount}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{t('statReady')}</div>
          <div className="stat-value" style={{ color: '#3e6b48' }}>
            {stats.readyCount}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{t('statRevenue')}</div>
          <div className="stat-value" style={{ color: '#6b4423' }}>
            {formatINR(stats.revenue)}
          </div>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="card" style={{ padding: 14, marginBottom: 14 }}>
        <div style={{ position: 'relative', marginBottom: 10 }}>
          <Search
            size={16}
            color="#846d59"
            style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            type="text"
            className="input"
            style={{ paddingLeft: 36 }}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('searchPlaceholder')}
          />
        </div>

        <div className="filter-row" style={{ marginBottom: 0 }}>
          {[
            ['ALL', t('filterAll')],
            ['WAITING', t('filterWaiting')],
            ['ACCEPTED', t('filterAccepted')],
            ['PRINTING', t('filterPrinting')],
            ['READY', t('filterReady')],
            ['COMPLETED', t('filterCompleted')],
            ['CLOSED', t('filterClosed')],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`filter-chip ${filter === key ? 'active' : ''}`}
              onClick={() => setFilter(key)}
            >
              <span>{label}</span>
              <span style={{ opacity: 0.8 }}>({counts[key]})</span>
            </button>
          ))}
        </div>
      </div>

      {/* Order Cards */}
      {filtered.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '44px 20px' }}>
          <Inbox size={44} color="#a6917d" />
          <h3 style={{ margin: '10px 0 6px', fontWeight: 700 }}>{t('noOrdersYet')}</h3>
          <p className="muted" style={{ margin: '0 auto', maxWidth: 380 }}>
            {t('noOrdersHint')}
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {filtered.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              onUpdateStatus={(id, patch) => onUpdateOrder(id, patch)}
              onTogglePaid={(id, isPaid) => onUpdateOrder(id, { isPaid })}
              onDeleteFiles={onDeleteOrderFiles}
              onDelete={onDeleteOrder}
              onOpenDoc={handleOpenDoc}
              onDownloadDoc={handleDownloadDoc}
              lang={lang}
              t={t}
            />
          ))}
        </div>
      )}
    </div>
  );
}
