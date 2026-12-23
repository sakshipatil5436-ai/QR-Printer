import { useEffect, useState } from 'react';
import {
  Lock,
  LogIn,
  UserPlus,
  Eye,
  EyeOff,
  Store,
  AlertCircle,
  QrCode,
  Phone,
  Info,
} from 'lucide-react';
import {
  hasRegisteredShopkeeper,
  checkServerAuthStatus,
  loginShopkeeper,
  registerShopkeeper,
} from '../utils/auth';

export default function ShopkeeperLogin({
  shop,
  onLoginSuccess,
  onGoCustomer,
  t,
}) {
  const [registeredExists, setRegisteredExists] = useState(() => hasRegisteredShopkeeper());
  const [serverOnline, setServerOnline] = useState(true);
  const [needsSchema, setNeedsSchema] = useState(false);
  const [mode, setMode] = useState(() => (hasRegisteredShopkeeper() ? 'login' : 'register'));

  // Exact fields: Shop Name, Shopkeeper Name, Mobile Number (10 digits), Password, Confirm Password
  const [shopName, setShopName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  useEffect(() => {
    let active = true;
    checkServerAuthStatus(shop?.serverUrl || '').then((status) => {
      if (!active) return;
      setServerOnline(status.reachable);
      setNeedsSchema(Boolean(status.needsSchema));
      if (status.hasAccounts) {
        setRegisteredExists(true);
        setMode('login');
      }
    });
    return () => {
      active = false;
    };
  }, [shop?.serverUrl]);

  const resolveErrorText = (code, fallback) => {
    const map = {
      shopNameRequired: t('errShopNameRequired'),
      ownerNameRequired: t('errOwnerNameRequired'),
      mobileRequired: t('errMobileRequired'),
      invalidMobile: t('errInvalidMobile'),
      mobileAlreadyExists: t('errMobileExists'),
      passwordRequired: t('errPasswordRequired'),
      passwordMin6: t('errPasswordMin6'),
      passwordMismatch: t('passwordMismatch'),
      noAccountRegistered: t('errNoAccountRegistered'),
      notRegistered: t('errNotRegistered'),
      wrongPassword: t('errWrongPassword'),
      invalidCredentials: t('errInvalidCredentials'),
    };
    return map[code] || fallback || code;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setFieldErrors({});
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await loginShopkeeper({
          phone,
          password,
          remember,
          serverUrl: shop?.serverUrl || '',
        });
        if (!res.ok) {
          const msg = resolveErrorText(res.errorCode, res.error);
          if (res.field) setFieldErrors({ [res.field]: msg });
          setError(msg);
          if (res.errorCode === 'noAccountRegistered') setMode('register');
          return;
        }
        onLoginSuccess(res.session, res.shopPatch || null);
      } else {
        const res = await registerShopkeeper({
          shopName,
          ownerName,
          phone,
          password,
          confirmPassword,
          remember,
          serverUrl: shop?.serverUrl || '',
        });
        if (!res.ok) {
          if (res.fieldErrors) {
            const mapped = {};
            for (const [k, code] of Object.entries(res.fieldErrors)) {
              mapped[k] = resolveErrorText(code);
            }
            setFieldErrors(mapped);
            setError(Object.values(mapped)[0]);
          } else {
            setError(resolveErrorText(res.errorCode, res.error));
          }
          return;
        }
        onLoginSuccess(res.session, res.shopPatch);
      }
    } finally {
      setLoading(false);
    }
  };

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError('');
    setFieldErrors({});
  };

  const compactInput = { padding: '8px 10px', fontSize: '0.86rem' };

  return (
    <div style={{ maxWidth: 460, margin: '4px auto 0' }}>
      <div className="card" style={{ padding: '16px 18px' }}>
        {/* Compact Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, marginBottom: 10 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              background: 'linear-gradient(135deg, #6b4423 0%, #3e2412 100%)',
              color: '#fffaf3',
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
            }}
          >
            <Store size={20} />
          </div>
          <div style={{ textAlign: 'left' }}>
            <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, lineHeight: 1.15 }}>
              {mode === 'login' ? t('loginTitle') : t('registerTitle')}
            </h2>
            <p className="muted" style={{ margin: '1px 0 0', fontSize: '0.75rem' }}>
              {mode === 'login' ? t('loginSub') : t('registerSub')}
            </p>
          </div>
        </div>

        {/* Mode Toggle */}
        <div className="seg-group" style={{ marginBottom: 10, padding: 3 }}>
          <button
            type="button"
            className={`seg-btn ${mode === 'login' ? 'active' : ''}`}
            style={{ padding: '6px 10px', fontSize: '0.82rem' }}
            onClick={() => switchMode('login')}
          >
            <LogIn size={14} />
            <span>{t('tabSignIn')}</span>
          </button>
          <button
            type="button"
            className={`seg-btn ${mode === 'register' ? 'active' : ''}`}
            style={{ padding: '6px 10px', fontSize: '0.82rem' }}
            onClick={() => switchMode('register')}
          >
            <UserPlus size={14} />
            <span>{t('tabRegister')}</span>
          </button>
        </div>

        {!serverOnline && (
          <div
            style={{
              background: '#fbefed',
              border: '1px solid #eac4be',
              color: '#873126',
              borderRadius: 9,
              padding: '6px 10px',
              fontSize: '0.74rem',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              marginBottom: 8,
            }}
          >
            <AlertCircle size={14} style={{ flexShrink: 0 }} />
            <span>
              {needsSchema
                ? 'Supabase table missing: run supabase/schema.sql once in Supabase SQL Editor.'
                : 'Offline/local mode: check Supabase SQL setup or server URL.'}
            </span>
          </div>
        )}

        {!registeredExists && serverOnline && (
          <div
            style={{
              background: '#fdf4e7',
              border: '1px solid #eed3aa',
              color: '#6e3c0d',
              borderRadius: 9,
              padding: '6px 10px',
              fontSize: '0.74rem',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              marginBottom: 8,
            }}
          >
            <Info size={14} style={{ flexShrink: 0 }} />
            <span>{t('mustRegisterNotice')}</span>
          </div>
        )}

        {error && (
          <div
            style={{
              background: '#fbefed',
              border: '1px solid #eac4be',
              color: '#873126',
              borderRadius: 9,
              padding: '6px 10px',
              fontSize: '0.76rem',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              marginBottom: 8,
            }}
          >
            <AlertCircle size={14} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {mode === 'register' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {/* 1. Shop Name */}
              <div className="field" style={{ gap: 3 }}>
                <label className="field-label" style={{ fontSize: '0.74rem' }}>{t('shopNameLabel')} *</label>
                <input
                  type="text"
                  className={`input ${fieldErrors.shopName ? 'input-error' : ''}`}
                  style={compactInput}
                  required
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  placeholder="Sai Xerox"
                />
                {fieldErrors.shopName && <span className="error-text" style={{ fontSize: '0.7rem' }}>{fieldErrors.shopName}</span>}
              </div>

              {/* 2. Shopkeeper Name */}
              <div className="field" style={{ gap: 3 }}>
                <label className="field-label" style={{ fontSize: '0.74rem' }}>{t('ownerNameLabel')} *</label>
                <input
                  type="text"
                  className={`input ${fieldErrors.ownerName ? 'input-error' : ''}`}
                  style={compactInput}
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder={t('ownerNamePlaceholder')}
                />
                {fieldErrors.ownerName && <span className="error-text" style={{ fontSize: '0.7rem' }}>{fieldErrors.ownerName}</span>}
              </div>
            </div>
          )}

          {/* 3. Mobile Number (strict 10 digits) */}
          <div className="field" style={{ gap: 3 }}>
            <label
              className="field-label"
              style={{ fontSize: '0.74rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <Phone size={12} color="#6b4423" />
                <span>{t('mobileLabel')} *</span>
              </span>
              <span
                style={{
                  fontSize: '0.7rem',
                  color: phone.length === 10 ? '#3e6b48' : '#846d59',
                  fontWeight: 700,
                }}
              >
                {phone.length}/10
              </span>
            </label>
            <input
              type="tel"
              inputMode="numeric"
              pattern="[0-9]{10}"
              maxLength={10}
              autoComplete="tel"
              className={`input ${fieldErrors.phone ? 'input-error' : ''}`}
              style={compactInput}
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
              placeholder={t('mobilePlaceholder')}
            />
            {fieldErrors.phone && <span className="error-text" style={{ fontSize: '0.7rem' }}>{fieldErrors.phone}</span>}
          </div>

          {/* 4 & 5. Password (+ Confirm Password side-by-side in Register) */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: mode === 'register' ? '1fr 1fr' : '1fr',
              gap: 8,
            }}
          >
            <div className="field" style={{ gap: 3 }}>
              <label className="field-label" style={{ fontSize: '0.74rem' }}>{t('passwordLabel')} *</label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showPass ? 'text' : 'password'}
                  className={`input ${fieldErrors.password ? 'input-error' : ''}`}
                  required
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  style={{ ...compactInput, paddingRight: 34 }}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Min 6 chars' : t('passwordPlaceholder')}
                />
                <button
                  type="button"
                  onClick={() => setShowPass((s) => !s)}
                  aria-label="Toggle password visibility"
                  style={{
                    position: 'absolute',
                    right: 7,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    border: 'none',
                    background: 'transparent',
                    color: '#846d59',
                    cursor: 'pointer',
                    padding: 2,
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              {fieldErrors.password && <span className="error-text" style={{ fontSize: '0.7rem' }}>{fieldErrors.password}</span>}
            </div>

            {mode === 'register' && (
              <div className="field" style={{ gap: 3 }}>
                <label className="field-label" style={{ fontSize: '0.74rem' }}>{t('confirmPasswordLabel')} *</label>
                <input
                  type={showPass ? 'text' : 'password'}
                  className={`input ${fieldErrors.confirmPassword ? 'input-error' : ''}`}
                  style={compactInput}
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={t('passwordPlaceholder')}
                />
                {fieldErrors.confirmPassword && (
                  <span className="error-text" style={{ fontSize: '0.7rem' }}>{fieldErrors.confirmPassword}</span>
                )}
              </div>
            )}
          </div>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              cursor: 'pointer',
              fontSize: '0.78rem',
              color: '#5c4636',
              fontWeight: 500,
              marginTop: 2,
            }}
          >
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              style={{ width: 15, height: 15, accentColor: '#6b4423' }}
            />
            <span>{t('rememberMe')}</span>
          </label>

          <button
            type="submit"
            className="btn btn-primary btn-full"
            disabled={loading}
            style={{ padding: '10px 14px', fontSize: '0.88rem', marginTop: 2 }}
          >
            <Lock size={15} />
            <span>
              {loading
                ? t('signingIn')
                : mode === 'login'
                ? t('signInBtn')
                : t('registerBtn')}
            </span>
          </button>
        </form>

        <div className="divider" style={{ margin: '10px 0' }} />

        <button
          type="button"
          className="btn btn-secondary btn-sm btn-full"
          onClick={onGoCustomer}
        >
          <QrCode size={14} />
          <span>{t('backToCustomer')}</span>
        </button>
      </div>
    </div>
  );
}
