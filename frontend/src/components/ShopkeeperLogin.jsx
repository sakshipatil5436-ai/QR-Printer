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
  Mail,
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
  // Default to Log In if any account exists locally OR on the central server; otherwise Register
  const [mode, setMode] = useState(() => (hasRegisteredShopkeeper() ? 'login' : 'register'));

  useEffect(() => {
    let active = true;
    checkServerAuthStatus(shop?.serverUrl || '').then((status) => {
      if (!active) return;
      setServerOnline(status.reachable);
      if (status.hasAccounts) {
        setRegisteredExists(true);
        setMode('login');
      }
    });
    return () => {
      active = false;
    };
  }, [shop?.serverUrl]);

  // Shared fields
  const [identifier, setIdentifier] = useState(''); // login: email or 10-digit mobile
  const [email, setEmail] = useState(''); // register: required email with extension
  const [phone, setPhone] = useState(''); // register: required 10-digit mobile
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [shopName, setShopName] = useState(shop?.shopName || '');
  const [remember, setRemember] = useState(true);
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const resolveErrorText = (code, fallback) => {
    const map = {
      ownerNameRequired: t('errOwnerNameRequired'),
      shopNameRequired: t('errShopNameRequired'),
      mobileRequired: t('errMobileRequired'),
      invalidMobile: t('errInvalidMobile'),
      mobileAlreadyExists: t('errMobileExists'),
      emailRequired: t('errEmailRequired'),
      invalidEmail: t('errInvalidEmail'),
      emailAlreadyExists: t('errEmailExists'),
      identifierRequired: t('errIdentifierRequired'),
      invalidEmailOrMobile: t('errInvalidEmailOrMobile'),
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
          identifier,
          password,
          remember,
          serverUrl: shop?.serverUrl || '',
        });
        if (!res.ok) {
          const msg = resolveErrorText(res.errorCode, res.error);
          if (res.field) {
            setFieldErrors({ [res.field]: msg });
          }
          setError(msg);
          if (res.errorCode === 'noAccountRegistered') {
            setMode('register');
          }
          return;
        }
        onLoginSuccess(res.session, res.shopPatch || null);
      } else {
        const res = await registerShopkeeper({
          ownerName,
          shopName,
          phone,
          email,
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

  return (
    <div style={{ maxWidth: 470, margin: '12px auto 0' }}>
      <div className="card" style={{ padding: '26px 22px' }}>
        {/* Header */}
        <div style={{ textAlign: 'center', marginBottom: 18 }}>
          <div
            style={{
              width: 58,
              height: 58,
              borderRadius: 18,
              background: 'linear-gradient(135deg, #6b4423 0%, #3e2412 100%)',
              color: '#fffaf3',
              display: 'inline-grid',
              placeItems: 'center',
              boxShadow: '0 8px 20px rgba(107, 68, 35, 0.25)',
              marginBottom: 12,
            }}
          >
            <Store size={28} />
          </div>
          <h2 style={{ margin: '0 0 5px', fontSize: '1.35rem', fontWeight: 800 }}>
            {mode === 'login' ? t('loginTitle') : t('registerTitle')}
          </h2>
          <p className="muted" style={{ margin: 0, fontSize: '0.84rem', lineHeight: 1.45 }}>
            {mode === 'login' ? t('loginSub') : t('registerSub')}
          </p>
        </div>

        {/* Mode Switch */}
        <div className="seg-group" style={{ marginBottom: 16 }}>
          <button
            type="button"
            className={`seg-btn ${mode === 'login' ? 'active' : ''}`}
            onClick={() => switchMode('login')}
          >
            <LogIn size={14} />
            <span>{t('tabSignIn')}</span>
          </button>
          <button
            type="button"
            className={`seg-btn ${mode === 'register' ? 'active' : ''}`}
            onClick={() => switchMode('register')}
          >
            <UserPlus size={14} />
            <span>{t('tabRegister')}</span>
          </button>
        </div>

        {/* Notice if static host (e.g. Vercel frontend-only) has no backend API yet */}
        {!serverOnline && (
          <div
            style={{
              background: '#fbefed',
              border: '1px solid #eac4be',
              color: '#873126',
              borderRadius: 11,
              padding: '10px 12px',
              fontSize: '0.8rem',
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              marginBottom: 12,
              lineHeight: 1.45,
            }}
          >
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              <strong>Backend server is not connected on this URL.</strong> Accounts registered on
              one device will not sync to another device until the <code>backend/</code> server is
              deployed (e.g. on Render) and linked via <code>VITE_API_URL</code> or Settings.
            </span>
          </div>
        )}

        {/* Mandatory register notice when no account exists yet */}
        {!registeredExists && (
          <div
            style={{
              background: '#fdf4e7',
              border: '1px solid #eed3aa',
              color: '#6e3c0d',
              borderRadius: 11,
              padding: '10px 12px',
              fontSize: '0.82rem',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginBottom: 14,
            }}
          >
            <Info size={16} style={{ flexShrink: 0 }} />
            <span>{t('mustRegisterNotice')}</span>
          </div>
        )}

        {error && (
          <div
            style={{
              background: '#fbefed',
              border: '1px solid #eac4be',
              color: '#873126',
              borderRadius: 11,
              padding: '10px 12px',
              fontSize: '0.83rem',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginBottom: 14,
            }}
          >
            <AlertCircle size={17} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {mode === 'register' ? (
            <>
              <div className="field">
                <label className="field-label">{t('ownerNameLabel')} *</label>
                <input
                  type="text"
                  className={`input ${fieldErrors.ownerName ? 'input-error' : ''}`}
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder={t('ownerNamePlaceholder')}
                />
                {fieldErrors.ownerName && <span className="error-text">{fieldErrors.ownerName}</span>}
              </div>

              <div className="field">
                <label className="field-label">{t('shopNameLabel')} *</label>
                <input
                  type="text"
                  className={`input ${fieldErrors.shopName ? 'input-error' : ''}`}
                  required
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  placeholder="e.g. Sai Digital Xerox"
                />
                {fieldErrors.shopName && <span className="error-text">{fieldErrors.shopName}</span>}
              </div>

              <div className="field">
                <label className="field-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 5 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Phone size={13} color="#6b4423" />
                    <span>{t('mobileLabel')} *</span>
                  </span>
                  <span style={{ fontSize: '0.72rem', color: phone.length === 10 ? '#3e6b48' : '#846d59', fontWeight: 700 }}>
                    {phone.length}/10
                  </span>
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  pattern="[0-9]{10}"
                  maxLength={10}
                  className={`input ${fieldErrors.phone ? 'input-error' : ''}`}
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder={t('mobilePlaceholder')}
                />
                {fieldErrors.phone && <span className="error-text">{fieldErrors.phone}</span>}
              </div>

              <div className="field">
                <label className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Mail size={13} color="#6b4423" />
                  <span>{t('emailLabel')} *</span>
                </label>
                <input
                  type="email"
                  autoComplete="email"
                  className={`input ${fieldErrors.email ? 'input-error' : ''}`}
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('emailPlaceholder')}
                />
                {fieldErrors.email && <span className="error-text">{fieldErrors.email}</span>}
              </div>
            </>
          ) : (
            <div className="field">
              <label className="field-label">{t('emailOrMobileLabel')} *</label>
              <input
                type="text"
                autoComplete="username"
                className={`input ${fieldErrors.identifier ? 'input-error' : ''}`}
                required
                value={identifier}
                onChange={(e) => {
                  const val = e.target.value;
                  // If user is entering only digits (mobile login), strictly limit to 10 digits
                  if (/^\d+$/.test(val)) {
                    setIdentifier(val.slice(0, 10));
                  } else {
                    setIdentifier(val);
                  }
                }}
                placeholder={t('emailOrMobilePlaceholder')}
              />
              {fieldErrors.identifier && <span className="error-text">{fieldErrors.identifier}</span>}
            </div>
          )}

          <div className="field">
            <label className="field-label">{t('passwordLabel')} *</label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPass ? 'text' : 'password'}
                className={`input ${fieldErrors.password ? 'input-error' : ''}`}
                required
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                style={{ paddingRight: 42 }}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'register' ? t('passwordMin6Placeholder') : t('passwordPlaceholder')}
              />
              <button
                type="button"
                onClick={() => setShowPass((s) => !s)}
                aria-label="Toggle password visibility"
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  border: 'none',
                  background: 'transparent',
                  color: '#846d59',
                  cursor: 'pointer',
                  padding: 4,
                  display: 'grid',
                  placeItems: 'center',
                }}
              >
                {showPass ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
            {fieldErrors.password && <span className="error-text">{fieldErrors.password}</span>}
          </div>

          {mode === 'register' && (
            <div className="field">
              <label className="field-label">{t('confirmPasswordLabel')} *</label>
              <input
                type={showPass ? 'text' : 'password'}
                className={`input ${fieldErrors.confirmPassword ? 'input-error' : ''}`}
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={t('passwordPlaceholder')}
              />
              {fieldErrors.confirmPassword && (
                <span className="error-text">{fieldErrors.confirmPassword}</span>
              )}
            </div>
          )}

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              cursor: 'pointer',
              fontSize: '0.82rem',
              color: '#5c4636',
              fontWeight: 500,
            }}
          >
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              style={{ width: 16, height: 16, accentColor: '#6b4423' }}
            />
            <span>{t('rememberMe')}</span>
          </label>

          <button
            type="submit"
            className="btn btn-primary btn-lg btn-full"
            disabled={loading}
            style={{ marginTop: 4 }}
          >
            <Lock size={17} />
            <span>
              {loading
                ? t('signingIn')
                : mode === 'login'
                ? t('signInBtn')
                : t('registerBtn')}
            </span>
          </button>
        </form>

        <div className="divider" />

        <button
          type="button"
          className="btn btn-secondary btn-full"
          onClick={onGoCustomer}
        >
          <QrCode size={16} />
          <span>{t('backToCustomer')}</span>
        </button>
      </div>
    </div>
  );
}
