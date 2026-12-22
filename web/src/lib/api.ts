export class ApiError extends Error {
  constructor(public status: number, message: string, public fields?: Record<string, string[]>) {
    super(message);
  }
}

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const offline = 'Could not reach TeamSight. Check your connection and try again.';
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
      credentials: 'same-origin',
      headers: init.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError(0, offline);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? (res.status >= 500 ? offline : `Request failed (${res.status})`), data.fields);
  return data as T;
}

export const del = (path: string) => api(path, { method: 'DELETE' });
export const patch = (path: string, body: unknown) => api(path, { method: 'PATCH', body });
export const put = (path: string, body: unknown) => api(path, { method: 'PUT', body });

export interface Me {
  user: { id: number; email: string; name: string; phone: string | null };
  location: { id: number; public_id: string; name: string; email: string | null; phone: string | null; website: string | null; address: string | null; city: string | null; state: string | null; country: string | null; timezone: string; currency: string; logo_url: string | null; google_review_url: string | null; settings: Record<string, any> };
  locations: { id: number; name: string; city: string | null }[];
  menuLinks: { id: number; name: string; url: string; icon: string; open_mode: 'new_tab' | 'embed' | 'same_tab' }[];
  role: 'admin' | 'user';
  agencyAdmin: boolean;
  onlyAssigned: boolean;
  modules: string[];
  unreadNotifications: number;
  businessViewUrl: string;
  publicOrigin: string;
}
