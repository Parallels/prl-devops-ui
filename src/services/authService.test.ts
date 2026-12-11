import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./analytics/trackEvent', () => ({ trackEvent: vi.fn(), classifyApiFailure: vi.fn() }));

import { AuthService } from './authService';

const AUTH_STORAGE_KEY = 'auth_tokens';
const HOST = 'prl-devops-orchestrator.myparallels.com';
const RUNTIME_URL = 'https://prl-devops-orchestrator.myparallels.com';

/** Seed the persisted token store the way a completed login leaves it. */
const seedStoredToken = (url: string) => {
  localStorage.setItem(
    AUTH_STORAGE_KEY,
    JSON.stringify([[HOST, { hostname: HOST, url, token: 't', expires_at: String(Date.now() + 3_600_000) }]])
  );
};

describe('AuthService base URL resolution', () => {
  beforeEach(() => {
    localStorage.clear();
    delete window.__ENV__;
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_DEVOPS_API_URL', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    localStorage.clear();
    delete window.__ENV__;
  });

  it('uses the credentials registered for the host during this session', async () => {
    window.__ENV__ = { VITE_DEFAULT_HOST_URL: 'https://should-not-be-used.example' };
    const service = new AuthService();

    service.setCredentials(HOST, { url: `${RUNTIME_URL}/`, username: 'u', password: 'p', email: 'u', api_key: '' });

    await expect(service.getHostUrl(HOST)).resolves.toBe(RUNTIME_URL);
  });

  it('reuses the base URL persisted with the last login after a reload', async () => {
    seedStoredToken(RUNTIME_URL);
    // A brand new instance models a page reload: the in-memory cache is empty.
    const service = new AuthService();

    await expect(service.getHostUrl(HOST)).resolves.toBe(RUNTIME_URL);
  });

  it('repairs the legacy form where the login URL was stored instead of the base URL', async () => {
    seedStoredToken(`${RUNTIME_URL}/api/v1/auth/token`);
    const service = new AuthService();

    await expect(service.getHostUrl(HOST)).resolves.toBe(RUNTIME_URL);
  });

  it('falls back to the runtime configured host when the host is unknown to this browser', async () => {
    // The staging case: Helm runtimeEnv.defaultHostUrl, no prior login stored.
    window.__ENV__ = { VITE_DEFAULT_HOST_URL: RUNTIME_URL };
    const service = new AuthService();

    await expect(service.getHostUrl(HOST)).resolves.toBe(RUNTIME_URL);
  });

  it('keeps requests same-origin in dev so the Vite proxy owns /api', async () => {
    vi.stubEnv('DEV', true);
    const service = new AuthService();

    await expect(service.getHostUrl(HOST)).resolves.toBe('');
  });

  it('refuses to invent an address instead of calling the visitor’s own localhost', async () => {
    const service = new AuthService();

    await expect(service.getHostUrl('never-seen-host.example')).rejects.toThrow(/Refusing to fall back to a local address/);
  });

  it('keeps two instances on one machine (different ports) as separate identities', async () => {
    // Regression: normalizeHostname used to strip the port, so
    // http://localhost:5080 and http://localhost:5081 shared one auth slot and
    // whichever was registered last answered the other's requests — which made
    // the catalog (no /settings routes) be probed against the orchestrator and
    // wrongly mark the Settings nav item available.
    const service = new AuthService();
    service.setCredentials('http://localhost:5080', { url: 'http://localhost:5080', username: 'u', password: 'p', email: 'u', api_key: '' });
    service.setCredentials('http://localhost:5081', { url: 'http://localhost:5081', username: 'u', password: 'p', email: 'u', api_key: '' });

    await expect(service.getHostUrl('http://localhost:5080')).resolves.toBe('http://localhost:5080');
    await expect(service.getHostUrl('http://localhost:5081')).resolves.toBe('http://localhost:5081');
  });

  it('does not answer one localhost port with the other port’s base URL', async () => {
    // Only :5081 is registered. A request keyed to :5080 must NOT reuse the
    // :5081 entry (the old port-stripping bug). Unregistered + no env → refuse.
    const service = new AuthService();
    service.setCredentials('http://localhost:5081', { url: 'http://localhost:5081', username: 'u', password: 'p', email: 'u', api_key: '' });

    await expect(service.getHostUrl('http://localhost:5080')).rejects.toThrow(/No base URL configured/);
  });
});

describe('AuthService login request', () => {
  const LOGIN_PATH = '/api/v1/auth/token';

  /** Stub fetch with a successful token response and return the mock for body assertions. */
  const mockLoginFetch = () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ token: 't', email: 'root', expires_at: String(Date.now() + 3_600_000) }),
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  const loginBodyOf = (fetchMock: ReturnType<typeof mockLoginFetch>) =>
    JSON.parse(fetchMock.mock.calls[0][1].body as string);

  beforeEach(() => {
    localStorage.clear();
    delete window.__ENV__;
    // Dev mode: with no registered URL, requests stay same-origin and the
    // login lands on the relative token path — enough to assert on the body.
    vi.stubEnv('DEV', true);
    for (const key of ['VITE_DEVOPS_API_URL', 'VITE_DEVOPS_USERNAME', 'VITE_DEVOPS_PASSWORD', 'VITE_DEVOPS_API_KEY', 'VITE_DEVOPS_EMAIL']) {
      vi.stubEnv(key, '');
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    localStorage.clear();
    delete window.__ENV__;
  });

  it('sends only email+password for a credentials host, never an api_key', async () => {
    const fetchMock = mockLoginFetch();
    const service = new AuthService();

    service.setCredentials(HOST, { url: RUNTIME_URL, username: 'root', password: 'sup3r-s3cret', email: 'root', api_key: '' });
    await service.getAccessToken(HOST);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(`${RUNTIME_URL}${LOGIN_PATH}`);
    expect(loginBodyOf(fetchMock)).toEqual({ email: 'root', password: 'sup3r-s3cret' });
  });

  it('sends only the api_key for an api-key host, never the password', async () => {
    const fetchMock = mockLoginFetch();
    const service = new AuthService();

    service.setCredentials(HOST, { url: RUNTIME_URL, username: '', password: '', email: '', api_key: 'key-123' });
    await service.getAccessToken(HOST);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(loginBodyOf(fetchMock)).toEqual({ api_key: 'key-123' });
  });

  it('still sends only the api_key when both factors are present in the cache', async () => {
    // Guards against a stale cache holding a leftover password: the backend
    // ignores passwords beside a non-empty api_key, so the key must be sent alone.
    const fetchMock = mockLoginFetch();
    const service = new AuthService();

    service.setCredentials(HOST, { url: RUNTIME_URL, username: 'root', password: 'leftover', email: 'root', api_key: 'key-123' });
    await service.getAccessToken(HOST);

    expect(loginBodyOf(fetchMock)).toEqual({ api_key: 'key-123' });
  });

  it('falls back to env-provided api_key alone for an unregistered host', async () => {
    vi.stubEnv('VITE_DEVOPS_API_KEY', 'env-key');
    const fetchMock = mockLoginFetch();
    const service = new AuthService();

    await service.getAccessToken(HOST);

    expect(loginBodyOf(fetchMock)).toEqual({ api_key: 'env-key' });
  });

  it('falls back to env-provided password with the default email for an unregistered host', async () => {
    vi.stubEnv('VITE_DEVOPS_PASSWORD', 'env-pw');
    const fetchMock = mockLoginFetch();
    const service = new AuthService();

    await service.getAccessToken(HOST);

    expect(loginBodyOf(fetchMock)).toEqual({ email: 'root', password: 'env-pw' });
  });

  it('refuses to log in with fabricated secrets when no factor is configured', async () => {
    const fetchMock = mockLoginFetch();
    const service = new AuthService();

    await expect(service.getAccessToken(HOST)).rejects.toThrow(/Credentials not configured/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
