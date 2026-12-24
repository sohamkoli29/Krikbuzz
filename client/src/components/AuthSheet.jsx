// Sign in / create account, as a bottom sheet on phones and a dialog on desktop.
import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { useAuth } from '../lib/auth.jsx';
import { api } from '../lib/api.js';

export default function AuthSheet({ onClose, reason }) {
  const { login, signup } = useAuth();
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const firstField = useRef(null);
  const [demo, setDemo] = useState(null); // { email, password } when the server has a demo fan

  useEffect(() => {
    api('/api/demo-account').then(setDemo).catch(() => setDemo(null));
  }, []);

  useEffect(() => {
    firstField.current?.focus();
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, mode]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function useDemo() {
    setForm({ ...form, email: demo.email, password: demo.password });
    setBusy(true);
    setError(null);
    try {
      await login(demo.email, demo.password);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') await login(form.email, form.password);
      else await signup(form.name, form.email, form.password);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="scrim" onClick={onClose}>
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        className="sheet"
        onClick={(e) => e.stopPropagation()}
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 320, damping: 30 }}
      >
        <h2 id="auth-title">{mode === 'login' ? 'Sign in' : 'Create your account'}</h2>
        {reason && <p className="muted">{reason}</p>}
        {mode === 'login' && demo && (
          <div className="demo" aria-label="Demo account">
            <p className="demo-title">Reviewing? Use the demo account</p>
            <p className="demo-cred">
              <span className="muted">Email</span> <code>{demo.email}</code>
            </p>
            <p className="demo-cred">
              <span className="muted">Password</span> <code>{demo.password}</code>
            </p>
            <button type="button" className="btn btn-demo" onClick={useDemo} disabled={busy}>
              Sign in as demo fan
            </button>
          </div>
        )}
        <form onSubmit={submit} className="auth-form">
          {mode === 'signup' && (
            <label>
              Name
              <input ref={firstField} value={form.name} onChange={set('name')} autoComplete="name" required maxLength={40} />
            </label>
          )}
          <label>
            Email
            <input
              ref={mode === 'login' ? firstField : undefined}
              type="email"
              value={form.email}
              onChange={set('email')}
              autoComplete="email"
              placeholder={demo ? demo.email : 'you@example.com'}
              required
            />
          </label>
          <label>
            Password
            <input
              type="password"
              value={form.password}
              onChange={set('password')}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder={mode === 'login' && demo ? demo.password : 'At least 8 characters'}
              minLength={mode === 'signup' ? 8 : undefined}
              required
            />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>
        <button className="btn-link" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(null); }}>
          {mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'}
        </button>
      </motion.div>
    </div>
  );
}
