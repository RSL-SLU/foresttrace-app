import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import GoogleSignInButton from './GoogleSignInButton';
import TurnstileWidget from './TurnstileWidget';
import '../styles/auth.css';

function AuthModal() {
  const {
    authModalOpen,
    closeAuthModal,
    authModalMode,
    setAuthModalMode,
    isInitialized,
    login,
    loginWithGoogle,
    googleClientId,
    turnstileSiteKey,
    register,
    requestPasswordReset,
    bootstrapAdmin,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');

  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  // Forgot password: the API's "check your inbox" message once a link is requested
  const [resetSent, setResetSent] = useState(null);

  // Sign-up and forgot-password bot checks (api/_botGuard.js): the Turnstile
  // token, and a honeypot field that people never see or fill.
  const [turnstileToken, setTurnstileToken] = useState(null);
  const [honeypot, setHoneypot] = useState('');
  const turnstileRef = useRef(null);

  // If the database has no admin user, default to bootstrap mode
  const isBootstrap = !isInitialized || authModalMode === 'bootstrap';
  const isRegister = !isBootstrap && authModalMode === 'register';
  const isForgot = !isBootstrap && authModalMode === 'forgot';
  const hasBotCheck = isRegister || isForgot;

  // Start clean whenever the modal opens or switches mode. The Turnstile
  // widget remounts per form, and its old token isn't for this one.
  useEffect(() => {
    setError(null);
    setResetSent(null);
    setTurnstileToken(null);
  }, [authModalMode, authModalOpen]);

  if (!authModalOpen) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (isForgot) {
        setResetSent(await requestPasswordReset(email, { turnstileToken, website: honeypot }));
        return;
      }
      if (isBootstrap) {
        await bootstrapAdmin(email, password, name);
      } else if (isRegister) {
        await register(email, password, name, username, { turnstileToken, website: honeypot });
      } else {
        await login(email, password);
      }
      setEmail('');
      setPassword('');
      setName('');
      setUsername('');
    } catch (err) {
      setError(err.message || 'Operation failed');
      // A Turnstile token works once; get a fresh one for the retry.
      if (hasBotCheck) turnstileRef.current?.reset();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogleCredential(credential) {
    setError(null);
    setSubmitting(true);
    try {
      await loginWithGoogle(credential);
    } catch (err) {
      setError(err.message || 'Google sign-in failed');
    } finally {
      setSubmitting(false);
    }
  }

  function switchMode(mode) {
    setAuthModalMode(mode);
    setError(null);
  }

  return (
    <div className="auth-backdrop" onClick={closeAuthModal}>
      <div className="auth-modal" onClick={(e) => e.stopPropagation()}>
        <button
          className="auth-close-btn"
          type="button"
          onClick={closeAuthModal}
          aria-label="Close dialog"
        >
          &times;
        </button>

        <div className="auth-header">
          <div className="auth-logo-badge">🌲</div>
          {isBootstrap ? (
            <>
              <span className="auth-badge-admin-setup">Initial Setup</span>
              <h2 className="auth-title">Create Admin Account</h2>
              <p className="auth-subtitle">
                Set up the master administrator credentials for ForestTrace.
              </p>
            </>
          ) : isForgot ? (
            <>
              <h2 className="auth-title">Reset your password</h2>
              <p className="auth-subtitle">
                Enter your account’s email and we’ll send you a link to choose a new password.
              </p>
            </>
          ) : (
            <>
              <h2 className="auth-title">
                {isRegister ? 'Join ForestTrace' : 'Sign in to ForestTrace'}
              </h2>
              <p className="auth-subtitle">
                {isRegister
                  ? 'Create an account to monitor forests and save insights'
                  : 'Access your geospatial monitoring workspace'}
              </p>
            </>
          )}
        </div>

        {/* Mode Tabs (Sign In / Sign Up) */}
        {!isBootstrap && !isForgot && (
          <div className="auth-tabs">
            <button
              type="button"
              className={`auth-tab ${authModalMode === 'login' ? 'auth-tab--active' : ''}`}
              onClick={() => switchMode('login')}
            >
              Sign In
            </button>
            <button
              type="button"
              className={`auth-tab ${authModalMode === 'register' ? 'auth-tab--active' : ''}`}
              onClick={() => switchMode('register')}
            >
              Sign Up
            </button>
          </div>
        )}

        {resetSent ? (
          <div className="auth-form">
            <div className="auth-success-box" role="status">
              <p>{resetSent}</p>
              <p>The link works once, for an hour. If it doesn’t arrive in a few minutes, check your spam folder.</p>
            </div>
            <button className="auth-submit-btn" type="button" onClick={() => switchMode('login')}>
              Back to sign in
            </button>
          </div>
        ) : (
          <form className="auth-form" onSubmit={handleSubmit}>
            {error && <div className="auth-error-box">{error}</div>}

            {/* Google first, then the email form (not for the first-admin setup,
                which must have a password, or for a password reset) */}
            {!isBootstrap && !isForgot && googleClientId && (
              <>
                <GoogleSignInButton
                  clientId={googleClientId}
                  text={isRegister ? 'signup_with' : 'continue_with'}
                  disabled={submitting}
                  onCredential={handleGoogleCredential}
                />
                <div className="auth-divider" role="separator"><span>or with email</span></div>
              </>
            )}


            {/* Name Field (Sign Up & Bootstrap) */}
            {(isBootstrap || isRegister) && (
              <div className="auth-form-group">
                <label htmlFor="auth-name">Full Name</label>
                <input
                  id="auth-name"
                  className="auth-input"
                  type="text"
                  placeholder="e.g. Dr. Jane Doe"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  required={isBootstrap}
                />
              </div>
            )}

            {isRegister && (
              <div className="auth-form-group">
                <label htmlFor="auth-username">Username</label>
                <input
                  id="auth-username"
                  className="auth-input"
                  type="text"
                  placeholder="e.g. jane-doe"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  pattern="[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){2,29}"
                  title="3–30 characters: lowercase letters, numbers and single hyphens"
                  required
                />
                <span className="auth-hint">
                  Appears in your story map links: /stories/{username || 'your-name'}/…
                </span>
              </div>
            )}

            <div className="auth-form-group">
              <label htmlFor="auth-email">Email Address</label>
              <input
                id="auth-email"
                className="auth-input"
                type="email"
                placeholder="name@university.edu"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete={isBootstrap || isRegister ? 'email' : 'username'}
                required
              />
            </div>

            {!isForgot && (
              <div className="auth-form-group">
                <label htmlFor="auth-password">Password</label>
                <input
                  id="auth-password"
                  className="auth-input"
                  type="password"
                  placeholder={
                    isBootstrap
                      ? 'Choose strong master password (min 6 chars)'
                      : isRegister
                      ? 'Choose a password (min 6 chars)'
                      : 'Enter your password'
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={isBootstrap || isRegister ? 'new-password' : 'current-password'}
                  minLength={isBootstrap || isRegister ? 6 : undefined}
                  required
                />
                {!isBootstrap && !isRegister && (
                  <button type="button" className="auth-link-btn auth-forgot-link" onClick={() => switchMode('forgot')}>
                    Forgot password?
                  </button>
                )}
              </div>
            )}

            {hasBotCheck && (
              <>
                {/* Honeypot: off-screen and skipped by keyboard and autofill, so
                    only bots fill it. Named like a real field to tempt them. */}
                <div className="auth-hp" aria-hidden="true">
                  <label htmlFor="auth-website">Website</label>
                  <input
                    id="auth-website"
                    name="website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </div>
                <TurnstileWidget
                  ref={turnstileRef}
                  siteKey={turnstileSiteKey}
                  onToken={setTurnstileToken}
                  onError={(err) => setError(err.message)}
                />
              </>
            )}

            <button
              className="auth-submit-btn"
              type="submit"
              disabled={submitting || (hasBotCheck && Boolean(turnstileSiteKey) && !turnstileToken)}
            >
              {submitting
                ? 'Please wait…'
                : isForgot
                ? 'Send reset link'
                : isBootstrap
                ? 'Create Administrator Account'
                : isRegister
                ? 'Create Account'
                : 'Sign In'}
            </button>

            {isForgot && (
              <button type="button" className="auth-link-btn" onClick={() => switchMode('login')}>
                Back to sign in
              </button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}

export default AuthModal;
