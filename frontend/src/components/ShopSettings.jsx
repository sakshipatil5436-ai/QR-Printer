import { useState } from 'react';
import { Save, Store, IndianRupee, Wifi, CheckCircle2, AlertCircle, Lock, LogOut } from 'lucide-react';
import { testServerConnection } from '../utils/storage';
import { changeShopkeeperPassword } from '../utils/auth';

export default function ShopSettings({ shop, session, onSave, onLogout, showToast, t }) {
  const [form, setForm] = useState({
    shopId: shop.shopId,
    shopName: shop.shopName,
    address: shop.address || '',
    phone: shop.phone || '',
    isOpen: shop.isOpen !== false,
    defaultVisibilityMinutes: Number(shop.defaultVisibilityMinutes) || 15,
    serverUrl: shop.serverUrl || '',
    rates: { ...shop.rates },
  });
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passMsg, setPassMsg] = useState(null);

  const handlePasswordChange = async () => {
    setPassMsg(null);
    const res = await changeShopkeeperPassword({
      email: session?.email || '',
      currentPassword,
      newPassword,
      serverUrl: shop.serverUrl || '',
    });
    if (!res.ok) {
      setPassMsg({ ok: false, text: res.error });
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setPassMsg({ ok: true, text: t('passwordUpdatedToast') });
    showToast(t('passwordUpdatedToast'), 'success');
  };

  const updateRate = (key, value) => {
    const num = Math.max(0, Number(value) || 0);
    setForm((prev) => ({
      ...prev,
      rates: { ...prev.rates, [key]: num },
    }));
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    const res = await testServerConnection(form.serverUrl);
    setTestResult(res);
    setTesting(false);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    onSave(form);
    showToast(t('settingsSaved'), 'success');
  };

  return (
    <form onSubmit={handleSubmit}>
      <div className="card">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <h2 className="section-title">
            <Store size={19} color="#6b4423" />
            {t('shopProfile')}
          </h2>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.86rem', fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={form.isOpen}
              onChange={(e) => setForm((p) => ({ ...p, isOpen: e.target.checked }))}
              style={{ width: 17, height: 17, accentColor: '#3e6b48' }}
            />
            <span>{t('shopStatusLabel')}</span>
          </label>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label className="field-label">{t('shopNameLabel')}</label>
            <input
              type="text"
              className="input"
              required
              value={form.shopName}
              onChange={(e) => setForm((p) => ({ ...p, shopName: e.target.value }))}
            />
          </div>
          <div className="field">
            <label className="field-label">{t('shopCodeLabel')}</label>
            <input
              type="text"
              className="input"
              required
              value={form.shopId}
              onChange={(e) => setForm((p) => ({ ...p, shopId: e.target.value.toUpperCase() }))}
            />
          </div>
          <div className="field">
            <label className="field-label">{t('addressLabel')}</label>
            <input
              type="text"
              className="input"
              value={form.address}
              onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
            />
          </div>
          <div className="field">
            <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>{t('phoneLabel')}</span>
              <span style={{ fontSize: '0.72rem', color: form.phone.replace(/\D/g, '').length === 10 ? '#3e6b48' : '#846d59', fontWeight: 700 }}>
                {form.phone.replace(/\D/g, '').length}/10
              </span>
            </label>
            <input
              type="tel"
              inputMode="numeric"
              pattern="[0-9]{10}"
              maxLength={10}
              className="input"
              value={form.phone.replace(/\D/g, '').slice(0, 10)}
              onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
            />
          </div>
          <div className="field">
            <label className="field-label">{t('defaultVisibilityLabel')}</label>
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid #ddc7ae',
                background: '#f3eae0',
                color: '#2c1e14',
                fontSize: '0.84rem',
                fontWeight: 700,
              }}
            >
              60 {t('minutesShort')} (1 {t('hourShort')}) — Auto-Delete
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <h2 className="section-title" style={{ marginBottom: 14 }}>
          <IndianRupee size={19} color="#6b4423" />
          {t('rateCardTitle')}
        </h2>

        <div className="form-grid-2">
          <div className="field">
            <label className="field-label">{t('rateBwSingle')}</label>
            <input
              type="number"
              min={0}
              step="0.5"
              className="input"
              value={form.rates.bwSingle}
              onChange={(e) => updateRate('bwSingle', e.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label">{t('rateBwDuplex')}</label>
            <input
              type="number"
              min={0}
              step="0.5"
              className="input"
              value={form.rates.bwDuplex}
              onChange={(e) => updateRate('bwDuplex', e.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label">{t('rateColorSingle')}</label>
            <input
              type="number"
              min={0}
              step="0.5"
              className="input"
              value={form.rates.colorSingle}
              onChange={(e) => updateRate('colorSingle', e.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label">{t('rateColorDuplex')}</label>
            <input
              type="number"
              min={0}
              step="0.5"
              className="input"
              value={form.rates.colorDuplex}
              onChange={(e) => updateRate('colorDuplex', e.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label">{t('rateStaple')}</label>
            <input
              type="number"
              min={0}
              step="1"
              className="input"
              value={form.rates.stapleFee}
              onChange={(e) => updateRate('stapleFee', e.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label">{t('rateSpiral')}</label>
            <input
              type="number"
              min={0}
              step="1"
              className="input"
              value={form.rates.spiralFee}
              onChange={(e) => updateRate('spiralFee', e.target.value)}
            />
          </div>
        </div>
      </div>

      <div className="card">
        <h2 className="section-title" style={{ marginBottom: 6 }}>
          <Wifi size={19} color="#6b4423" />
          {t('lanServerTitle')}
        </h2>
        <p className="muted" style={{ margin: '0 0 12px', lineHeight: 1.5, fontSize: '0.82rem' }}>
          {t('lanServerDesc')}
        </p>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            type="url"
            className="input"
            style={{ flex: 1, minWidth: 220 }}
            value={form.serverUrl}
            onChange={(e) => setForm((p) => ({ ...p, serverUrl: e.target.value }))}
            placeholder={t('lanServerPlaceholder')}
          />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleTest}
            disabled={testing || !form.serverUrl.trim()}
          >
            {testing ? 'Checking…' : t('testConnection')}
          </button>
        </div>

        {testResult && (
          <div
            style={{
              marginTop: 10,
              padding: '8px 12px',
              borderRadius: 10,
              fontSize: '0.82rem',
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              background: testResult.ok ? '#eef5ef' : '#fbefed',
              border: `1px solid ${testResult.ok ? '#c1d8c5' : '#eac4be'}`,
              color: testResult.ok ? '#315639' : '#7f2d23',
            }}
          >
            {testResult.ok ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
            <span>
              {testResult.ok
                ? `Connected! Server active (${testResult.data?.ordersCount ?? 0} orders)`
                : `Could not reach server: ${testResult.error}`}
            </span>
          </div>
        )}
      </div>

      <div style={{ marginTop: 14 }}>
        <button type="submit" className="btn btn-primary btn-lg btn-full">
          <Save size={18} />
          {t('saveSettings')}
        </button>
      </div>

      {/* Account Security & Change Password */}
      <div className="card" style={{ marginTop: 16 }}>
        <div className="row-between" style={{ marginBottom: 12 }}>
          <h2 className="section-title">
            <Lock size={19} color="#6b4423" />
            {t('securityTitle')}
          </h2>
          {onLogout && (
            <button type="button" className="btn btn-danger-soft btn-sm" onClick={onLogout}>
              <LogOut size={14} />
              {t('logoutBtn')}
            </button>
          )}
        </div>

        {session && (
          <p className="muted" style={{ margin: '0 0 12px', fontSize: '0.84rem' }}>
            {t('loggedInAs')} <strong>{session.ownerName}</strong> ({session.email} • {session.phone})
          </p>
        )}

        <div className="form-grid-2">
          <div className="field">
            <label className="field-label">{t('currentPassLabel')}</label>
            <input
              type="password"
              className="input"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="••••"
            />
          </div>
          <div className="field">
            <label className="field-label">{t('newPassLabel')}</label>
            <input
              type="password"
              className="input"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Min 4 chars"
            />
          </div>
        </div>

        {passMsg && (
          <div
            style={{
              marginTop: 10,
              padding: '8px 12px',
              borderRadius: 10,
              fontSize: '0.82rem',
              background: passMsg.ok ? '#eef5ef' : '#fbefed',
              border: `1px solid ${passMsg.ok ? '#c1d8c5' : '#eac4be'}`,
              color: passMsg.ok ? '#315639' : '#7f2d23',
            }}
          >
            {passMsg.text}
          </div>
        )}

        <div style={{ marginTop: 12 }}>
          <button
            type="button"
            className="btn btn-soft"
            onClick={handlePasswordChange}
            disabled={!currentPassword || !newPassword}
          >
            <Lock size={15} />
            {t('updatePasswordBtn')}
          </button>
        </div>
      </div>
    </form>
  );
}
