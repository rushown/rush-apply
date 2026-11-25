import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { User, Job, Application, ApplicationStatus, CV } from '../types';
import { api, ApiError, setUnauthorizedHandler } from '../utils/api';

// ─── Auth ─────────────────────────────────────────────────────────────────────

interface AuthStore {
  user: User | null;
  loading: boolean;
  /** True once the session has been verified with the server on this page load. */
  ready: boolean;
  setUser: (u: User | null) => void;
  login: (email: string, password: string, rememberMe: boolean) => Promise<void>;
  register: (email: string, password: string, fullName: string) => Promise<void>;
  logout: () => Promise<void>;
  fetchProfile: () => Promise<void>;
  saveProfile: (data: Partial<CV>) => Promise<User>;
}

export const useAuthStore = create<AuthStore>()(
  persist(
    (set) => ({
      user: null,
      loading: false,
      ready: false,
      setUser: (user) => set({ user }),

      login: async (email, password, rememberMe) => {
        set({ loading: true });
        try {
          await api.login({ email, password, rememberMe });
          const user = await api.getProfile();
          set({ user, loading: false, ready: true });
        } catch (e) {
          set({ loading: false });
          throw e;
        }
      },

      register: async (email, password, fullName) => {
        set({ loading: true });
        try {
          await api.register({ email, password, fullName });
          const user = await api.getProfile();
          set({ user, loading: false, ready: true });
        } catch (e) {
          set({ loading: false });
          throw e;
        }
      },

      logout: async () => {
        await api.logout().catch(() => {});
        set({ user: null });
        useAppStore.setState({ applications: [] });
      },

      fetchProfile: async () => {
        try {
          const user = await api.getProfile();
          set({ user, ready: true });
        } catch (e) {
          // Only a definite auth failure clears the cached user; network blips keep it.
          if (e instanceof ApiError && (e.status === 401 || e.status === 403)) set({ user: null });
          set({ ready: true });
        }
      },

      saveProfile: async (data) => {
        const user = await api.updateProfile(data);
        set({ user });
        return user;
      },
    }),
    { name: 'auth', partialize: (s) => ({ user: s.user }) }
  )
);

setUnauthorizedHandler(() => useAuthStore.setState({ user: null }));

// ─── Jobs ─────────────────────────────────────────────────────────────────────

interface JobStore {
  jobs: Job[];
  total: number;
  page: number;
  loading: boolean;
  error: string;
  search: string;
  source: string;
  remoteOnly: boolean;
  salaryMin: string;
  setSearch: (s: string) => void;
  setSource: (s: string) => void;
  setRemoteOnly: (v: boolean) => void;
  setSalaryMin: (v: string) => void;
  fetchJobs: (page?: number) => Promise<void>;
}

let jobsRequestId = 0;

export const useJobStore = create<JobStore>((set, get) => ({
  jobs: [],
  total: 0,
  page: 1,
  loading: false,
  error: '',
  search: '',
  source: '',
  remoteOnly: false,
  salaryMin: '',

  setSearch: (search) => set({ search }),
  setSource: (source) => set({ source }),
  setRemoteOnly: (remoteOnly) => set({ remoteOnly }),
  setSalaryMin: (salaryMin) => set({ salaryMin }),

  fetchJobs: async (page = 1) => {
    const reqId = ++jobsRequestId;
    set({ loading: true, error: '' });
    const { search, source, remoteOnly, salaryMin } = get();
    const params: Record<string, string | number> = { page, limit: 20 };
    if (search)     params.search    = search;
    if (source)     params.source    = source;
    if (remoteOnly) params.remote    = 'true';
    if (salaryMin)  params.salaryMin = salaryMin;
    try {
      const data = await api.getJobs(params);
      if (reqId !== jobsRequestId) return; // a newer search superseded this one
      set({ jobs: data.jobs, total: data.total, page, loading: false });
    } catch (e: any) {
      if (reqId !== jobsRequestId) return;
      set({ loading: false, error: e.message || 'Could not load jobs' });
    }
  },
}));

// ─── App (prefs, applications, auth modal) ────────────────────────────────────

interface AppStore {
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  cookieConsent: boolean | null;
  setCookieConsent: (v: boolean) => void;
  authOpen: boolean;
  setAuthOpen: (v: boolean) => void;
  applications: Application[];
  applicationsLoaded: boolean;
  fetchApplications: () => Promise<void>;
  upsertApplication: (a: Application) => void;
  setApplicationStatus: (id: string, status: ApplicationStatus) => Promise<void>;
  removeApplication: (id: string) => Promise<void>;
}

export const useAppStore = create<AppStore>()(
  persist(
    (set, get) => ({
      theme: 'dark',
      toggleTheme: () =>
        set((s) => {
          const next = s.theme === 'dark' ? 'light' : 'dark';
          document.documentElement.classList.toggle('dark', next === 'dark');
          return { theme: next };
        }),
      cookieConsent: null,
      setCookieConsent: (cookieConsent) => set({ cookieConsent }),
      authOpen: false,
      setAuthOpen: (authOpen) => set({ authOpen }),

      applications: [],
      applicationsLoaded: false,
      fetchApplications: async () => {
        try {
          const applications = await api.getApplications();
          set({ applications, applicationsLoaded: true });
        } catch {
          set({ applicationsLoaded: true });
        }
      },
      upsertApplication: (a) => {
        const others = get().applications.filter(x => x.id !== a.id);
        set({ applications: [a, ...others] });
      },
      setApplicationStatus: async (id, status) => {
        const prev = get().applications;
        set({ applications: prev.map(a => a.id === id ? { ...a, status } : a) }); // optimistic
        try {
          const updated = await api.updateApplication(id, { status });
          set({ applications: get().applications.map(a => a.id === id ? updated : a) });
        } catch (e) {
          set({ applications: prev });
          throw e;
        }
      },
      removeApplication: async (id) => {
        await api.deleteApplication(id);
        set({ applications: get().applications.filter(a => a.id !== id) });
      },
    }),
    { name: 'app-prefs', partialize: (s) => ({ theme: s.theme, cookieConsent: s.cookieConsent }) }
  )
);
