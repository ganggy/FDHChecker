import { useEffect, useState } from 'react';
import { login, register, type AuthSession } from '../services/authService';
import {
  clearSavedApiBaseUrl,
  getEffectiveApiBaseUrl,
  getSavedApiBaseUrl,
  saveApiBaseUrl,
} from '../services/apiEndpointService';

const REMEMBERED_USERNAME_KEY = 'fdh_remembered_username';

const readRememberedUsername = () => {
  try {
    return window.localStorage.getItem(REMEMBERED_USERNAME_KEY) || '';
  } catch {
    return '';
  }
};

type Props = {
  onAuthenticated: (session: AuthSession) => void;
};

export const LoginPage = ({ onAuthenticated }: Props) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState(() => readRememberedUsername());
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [rememberUsername, setRememberUsername] = useState(() => Boolean(readRememberedUsername()));
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [serverPanelOpen, setServerPanelOpen] = useState(false);
  const [apiBaseUrl, setApiBaseUrl] = useState(() => getEffectiveApiBaseUrl());
  const [serverTesting, setServerTesting] = useState(false);
  const [serverMessage, setServerMessage] = useState('');
  const [serverError, setServerError] = useState('');

  const [hospitalName, setHospitalName] = useState('');

  const effectiveApiBaseUrl = getEffectiveApiBaseUrl();

  useEffect(() => {
    let active = true;
    fetch('/api/public/site')
      .then((response) => response.json())
      .then((json) => { if (active) setHospitalName(String(json?.data?.name || '')); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [effectiveApiBaseUrl]);
  const serverLabel = effectiveApiBaseUrl
    ? effectiveApiBaseUrl.replace(/^https?:\/\//, '')
    : 'เซิร์ฟเวอร์เดียวกับหน้าเว็บ';

  const handleServerTest = async () => {
    setServerError('');
    setServerMessage('');
    setServerTesting(true);
    try {
      const normalized = saveApiBaseUrl(apiBaseUrl);
      setApiBaseUrl(normalized);
      const response = await fetch('/api/health', { cache: 'no-store' });
      if (!response.ok) throw new Error(`เซิร์ฟเวอร์ตอบกลับ ${response.status}`);
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) throw new Error('ปลายทางนี้ไม่ใช่ FDH Checker API');
      setServerMessage('เชื่อมต่อเซิร์ฟเวอร์สำเร็จ');
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์');
    } finally {
      setServerTesting(false);
    }
  };

  const handleClearServer = () => {
    clearSavedApiBaseUrl();
    setApiBaseUrl('');
    setServerMessage('');
    setServerError('');
  };

  const switchMode = (nextMode: 'login' | 'register') => {
    setMode(nextMode);
    setError('');
    setMessage('');
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setMessage('');
    setLoading(true);
    try {
      if (mode === 'login') {
        try {
          if (rememberUsername && username.trim()) {
            window.localStorage.setItem(REMEMBERED_USERNAME_KEY, username.trim());
          } else {
            window.localStorage.removeItem(REMEMBERED_USERNAME_KEY);
          }
        } catch {
          // Ignore storage restrictions in private browsing mode.
        }
        const session = await login(username, password);
        onAuthenticated(session);
      } else {
        if (password !== confirmPassword) {
          throw new Error('ยืนยันรหัสผ่านไม่ตรงกัน');
        }
        const result = await register({ username, password, displayName });
        setMessage(result.message || 'สมัครสมาชิกแล้ว กรุณารอ admin อนุมัติ');
        setMode('login');
        setPassword('');
        setConfirmPassword('');
        setShowPassword(false);
        setShowConfirmPassword(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาด');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page auth-page--split">
      <div className="auth-split">
        <div className="auth-card auth-card--login">
          <div className="auth-brand">
            <div className="auth-logo-tile">
              <img src="/moph_logo-192.webp" alt={hospitalName || 'กระทรวงสาธารณสุข'} />
            </div>
            <div>
              <div className="auth-brand-title">ระบบตรวจสอบสิทธิ์และเคลม FDH</div>
              {hospitalName && <p>{hospitalName}</p>}
            </div>
          </div>

          <h1 className="auth-heading">{mode === 'login' ? 'เข้าสู่ระบบ' : 'สมัครสมาชิก'}</h1>

          <form className="auth-form" onSubmit={handleSubmit}>
            {mode === 'register' && (
              <label>
                ชื่อ-สกุล
                <input
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="ชื่อที่แสดงในระบบ"
                  required
                />
              </label>
            )}

            <label>
              ชื่อผู้ใช้ (Username)
              <input
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="กรุณากรอกชื่อผู้ใช้"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                inputMode="text"
                required
              />
            </label>

            <label>
              รหัสผ่าน (Password)
              <div className="auth-password-field">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="กรุณากรอกรหัสผ่าน"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  required
                />
                <button
                  type="button"
                  className="auth-eye-btn"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  title={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                >
                  {showPassword ? (
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.8 21.8 0 0 1 5.06-5.94" />
                      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a21.86 21.86 0 0 1-2.16 3.19" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>
            </label>

            {mode === 'register' && (
              <label>
                ยืนยันรหัสผ่าน
                <div className="auth-password-field">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder="กรอกรหัสผ่านอีกครั้ง"
                    autoComplete="new-password"
                    required
                  />
                  <button
                    type="button"
                    className="auth-eye-btn"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                    title={showConfirmPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  >
                    {showConfirmPassword ? (
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.8 21.8 0 0 1 5.06-5.94" />
                        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a21.86 21.86 0 0 1-2.16 3.19" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </label>
            )}

            {mode === 'login' && (
              <label className="auth-remember">
                <input
                  type="checkbox"
                  checked={rememberUsername}
                  onChange={(event) => setRememberUsername(event.target.checked)}
                />
                <span>จดจำชื่อผู้ใช้ไว้ในเครื่องนี้</span>
              </label>
            )}

            {error && <div className="auth-alert auth-alert--error" role="alert">{error}</div>}
            {message && <div className="auth-alert auth-alert--success" role="status">{message}</div>}

            <button className="auth-submit" type="submit" disabled={loading}>
              {loading ? 'กำลังดำเนินการ...' : mode === 'login' ? 'เข้าสู่ระบบ' : 'สมัครและรออนุมัติ'}
            </button>
          </form>

          <div className="auth-divider">
            <span>หรือ</span>
          </div>

          <button
            type="button"
            className="auth-secondary-btn"
            onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}
          >
            {mode === 'login' ? '📝 สมัครสมาชิกใหม่ (รออนุมัติ)' : '← กลับไปหน้าเข้าสู่ระบบ'}
          </button>

          <div className="auth-server-footer">
            <div className="auth-server-meta">
              <span className="auth-server-dot" aria-hidden="true" />
              <span title={serverLabel}>{serverLabel}</span>
            </div>
            <button type="button" className="auth-server-toggle" onClick={() => setServerPanelOpen((open) => !open)}>
              {serverPanelOpen ? 'ปิดตั้งค่า' : 'ตั้งค่าเซิร์ฟเวอร์'}
            </button>
          </div>

          {serverPanelOpen && (
            <div className="auth-server-panel">
              <label>
                HTTPS URL ของ API
                <input
                  type="url"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  value={apiBaseUrl}
                  onChange={(event) => setApiBaseUrl(event.target.value)}
                  placeholder="https://fdh-api.example.go.th"
                />
              </label>
              <p>กรอกเฉพาะโดเมน ไม่ต้องต่อท้าย <code>/api</code></p>
              {serverError && <div className="auth-alert auth-alert--error" role="alert">{serverError}</div>}
              {serverMessage && <div className="auth-alert auth-alert--success" role="status">{serverMessage}</div>}
              <div className="auth-server-actions">
                {getSavedApiBaseUrl() && <button type="button" onClick={handleClearServer}>ล้างค่า</button>}
                <button type="button" className="is-primary" onClick={() => void handleServerTest()} disabled={serverTesting}>
                  {serverTesting ? 'กำลังทดสอบ…' : 'บันทึกและทดสอบ'}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="auth-hero" aria-hidden="true">
          <img
            src="/login-hero-1024.webp"
            srcSet="/login-hero-640.webp 640w, /login-hero-1024.webp 1024w"
            sizes="(max-width: 900px) 360px, 560px"
            alt=""
            className="auth-hero-img"
          />
        </div>
      </div>
    </div>
  );
};
