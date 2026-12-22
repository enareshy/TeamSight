import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, type Me } from './api';
import { setLocale } from './format';

interface SessionValue { me: Me | null; loading: boolean; refresh: () => Promise<void>; logout: () => Promise<void>; can: (m: string) => boolean }
const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try {
      const m = await api<Me>('/me');
      setLocale(m.location.currency, m.location.timezone);
      setMe(m);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setMe(null);
    } finally { setLoading(false); }
  }, []);
  const logout = useCallback(async () => { await api('/auth/logout', { method: 'POST' }); setMe(null); }, []);
  useEffect(() => { refresh(); }, [refresh]);
  const can = (m: string) => !!me?.modules.includes(m);
  return <Ctx.Provider value={{ me, loading, refresh, logout, can }}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}
