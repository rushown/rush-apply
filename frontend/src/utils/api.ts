import type {
  ApplicationPackage, Application, CV, JobsResponse, User, ApplicationStatus, AutopilotStatus, AutopilotOptions,
  DocumentKind, UserDocument,
} from '../types';

const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(public status: number, message: string, public data: Record<string, any> = {}) {
    super(message);
  }
}

/** Called when any request returns 401 — lets the auth store drop a stale session. */
let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

/**
 * Typed fetch wrapper. Only idempotent GETs are retried on 5xx/network errors —
 * retrying a POST could create duplicate applications or AI calls.
 */
async function apiFetch<T>(path: string, options: RequestInit = {}, retries = 2): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...options,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...options.headers },
    });
  } catch {
    if (method === 'GET' && retries > 0) {
      await new Promise(r => setTimeout(r, 1000));
      return apiFetch(path, options, retries - 1);
    }
    throw new ApiError(0, 'Network error — check your connection');
  }

  if (!res.ok) {
    if (res.status >= 500 && method === 'GET' && retries > 0) {
      await new Promise(r => setTimeout(r, 1000));
      return apiFetch(path, options, retries - 1);
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !path.startsWith('/api/auth/')) onUnauthorized?.();
    throw new ApiError(res.status, data.error || `Request failed (${res.status})`, data);
  }
  return res.json();
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const api = {
  /** Auth */
  register: (data: { email: string; password: string; fullName: string }) =>
    apiFetch<User>('/api/auth/register', json('POST', data)),
  login: (data: { email: string; password: string; rememberMe: boolean }) =>
    apiFetch<User>('/api/auth/login', json('POST', data)),
  logout: () => apiFetch('/api/auth/logout', json('POST')),

  /** Jobs */
  getJobs: (params: Record<string, string | number>) => {
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    return apiFetch<JobsResponse>(`/api/jobs?${q}`);
  },
  getSources: () => apiFetch<string[]>('/api/jobs/sources'),

  /** Profile / CV builder */
  getProfile: () => apiFetch<User>('/api/user/profile'),
  updateProfile: (data: Partial<CV>) => apiFetch<User>('/api/user/profile', json('PUT', data)),

  /** Applications */
  prepareApplication: (jobId: string, regenerate = false) =>
    apiFetch<ApplicationPackage>('/api/applications/prepare', json('POST', { jobId, regenerate })),
  getApplications: () => apiFetch<Application[]>('/api/applications'),
  getApplication: (id: string) => apiFetch<ApplicationPackage>(`/api/applications/${encodeURIComponent(id)}`),
  updateApplication: (id: string, data: { status?: ApplicationStatus; notes?: string; coverLetter?: string; cv?: CV }) =>
    apiFetch<ApplicationPackage>(`/api/applications/${encodeURIComponent(id)}`, json('PATCH', data)),
  deleteApplication: (id: string) =>
    apiFetch<{ ok: true }>(`/api/applications/${encodeURIComponent(id)}`, json('DELETE')),

  /** Your own CV / cover letter — stored on the server, used by the AI when tailoring */
  listDocuments: () => apiFetch<UserDocument[]>('/api/user/documents'),
  uploadDocument: (kind: DocumentKind, file: File) =>
    apiFetch<UserDocument & { text: string }>(`/api/user/documents/${kind}`, {
      method: 'PUT',
      body: file,
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) },
    }),
  getDocumentText: (kind: DocumentKind) => apiFetch<{ text: string }>(`/api/user/documents/${kind}/text`),
  deleteDocument: (kind: DocumentKind) => apiFetch<{ ok: true }>(`/api/user/documents/${kind}`, json('DELETE')),
  documentFileUrl: (kind: DocumentKind) => `${BASE}/api/user/documents/${kind}/file`,

  /** Autopilot — batch-prepare drafts with the server's local AI */
  getAutopilot: () => apiFetch<AutopilotStatus>('/api/autopilot', {}, 0),
  startAutopilot: (opts: AutopilotOptions) => apiFetch<{ runId: string }>('/api/autopilot/runs', json('POST', opts)),
  cancelAutopilot: () => apiFetch<{ ok: true }>('/api/autopilot/cancel', json('POST')),
};
