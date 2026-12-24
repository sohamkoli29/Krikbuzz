import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { api } from './api.js';

const AuthContext = createContext(null);
const KEY = 'krikbuzz.session';

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(load); // { token, user } | null

  const save = useCallback((s) => {
    setSession(s);
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  }, []);

  const value = useMemo(
    () => ({
      user: session?.user ?? null,
      token: session?.token ?? null,
      login: async (email, password) => save(await api('/api/auth/login', { method: 'POST', body: { email, password } })),
      signup: async (name, email, password) => save(await api('/api/auth/signup', { method: 'POST', body: { name, email, password } })),
      logout: () => save(null),
    }),
    [session, save],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
