import { Subject } from 'rxjs';
import { ApiError, ApiErrorResponse } from '../interfaces/api';
import { AnalyticsEvent } from './analytics/events';
import { classifyApiFailure, trackEvent } from './analytics/trackEvent';
import { targetKeyFromUrl } from '../utils/hostIdentity';

/**
  * Login request matching API specification.
  * The token endpoint authenticates with exactly one factor:
  * email+password, or api_key (which takes precedence and ignores the password).
  */
interface LoginRequest {
  email?: string;
  password?: string;
  api_key?: string;
}

/**
 * Login response from API
 */
interface LoginResponse {
  token: string;
  email: string;
  expires_at: string;
}

/**
 * Token data stored for each host
 */
export interface TokenData {
  hostname: string;
  url: string;
  token: string;
  expires_at: string;
}

/**
 * Credentials configuration for a host
 */
export interface HostCredentials {
  url: string;
  username: string;
  password: string;
  email: string;
  api_key: string;
}

// API_BASE_URL is no longer needed as URLs are configured per host
const AUTH_STORAGE_KEY = 'auth_tokens';
const LOGIN_PATH = '/api/v1/auth/token';

export class AuthService {
  private tokens: Map<string, TokenData> = new Map();
  /** In-flight token refreshes per hostname — concurrent getAccessToken callers share one re-login. */
  private refreshPromises = new Map<string, Promise<boolean>>();
  private credentialsCache: Map<string, HostCredentials> = new Map();

  private logoutSubject = new Subject<void>();
  public readonly onLogout$ = this.logoutSubject.asObservable();

  private tokenRefreshedSubject = new Subject<{ hostname: string; token: string }>();
  public readonly onTokenRefreshed$ = this.tokenRefreshedSubject.asObservable();

  private _currentHostname: string | null = null;

  public get currentHostname(): string | null {
    return this._currentHostname;
  }

  public set currentHostname(value: string | null) {
    this._currentHostname = value;
  }

  constructor() {
    this.loadTokensFromStorage();
  }

  /**
   * Fetch credentials for a hostname from config service or storage service
   * Override this method or extend it to fetch from your config/storage service
   */
  private async fetchCredentialsForHost(hostname: string): Promise<HostCredentials> {
    // Check cache first
    if (this.credentialsCache.has(hostname)) {
      return this.credentialsCache.get(hostname)!;
    }

    // A caller may pass a full URL; match it against the canonical key under
    // which credentials are stored (scheme+host+port+path). Canonicalize rather
    // than extracting the bare hostname — two instances on one machine share a
    // hostname but not a port, and must never be served each other's credentials.
    if (hostname.includes('://')) {
      const canonical = targetKeyFromUrl(hostname);
      if (canonical !== hostname && this.credentialsCache.has(canonical)) {
        return this.credentialsCache.get(canonical)!;
      }
    }

    // Base URL resolution is delegated so a host that was never registered this
    // session still targets the real server instead of a hardcoded dev address.
    const url = this.resolveBaseUrl(hostname);
    const username = import.meta.env.VITE_DEVOPS_USERNAME || 'root';
    const password = import.meta.env.VITE_DEVOPS_PASSWORD || '';
    const api_key = import.meta.env.VITE_DEVOPS_API_KEY || '';
    const email = import.meta.env.VITE_DEVOPS_EMAIL || 'root';

    // Exactly one usable factor is required. The backend ignores the password
    // whenever api_key is non-empty, so defaulting both secrets to the same
    // value would make every fallback login silently authenticate as an API key.
    if (!api_key && (!username || !password)) {
      throw new Error(`Credentials not configured for hostname: ${hostname}. Please configure environment variables.`);
    }

    const credentials: HostCredentials = {
      url: url,
      username: username,
      password: password,
      email: email,
      api_key: api_key,
    };

    // Cache for future use
    this.credentialsCache.set(hostname, credentials);
    return credentials;
  }


  /**
   * Main entry point for getting access token
   * This handles everything: authentication check, login, token refresh, and returns the token
   * 
   * @param hostname - The hostname/identifier for the API endpoint
   * @returns Promise<string> - The access token ready to use in API calls
   * 
   * Usage:
   *   const token = await authService.getAccessToken('my-api-host');
   *   fetch('/api/data', { headers: { Authorization: `Bearer ${token}` } });
   */
  async getAccessToken(hostname: string): Promise<string> {
    // Normalize: if a full URL was passed, extract the hostname
    hostname = this.normalizeHostname(hostname);

    try {
      // Check if we have a valid token
      const tokenData = this.tokens.get(hostname);

      if (tokenData?.token) {
        // Check if token is expired using expires_at from response
        if (this.isTokenExpired(tokenData)) {
          // Re-authenticate
          const refreshed = await this.refreshTokenInternal(hostname);
          if (refreshed) {
            const newTokenData = this.tokens.get(hostname);
            return newTokenData!.token;
          }

          // Re-auth failed
          console.error(`Re-authentication failed for ${hostname}`);
        } else if (this.shouldRefreshToken(tokenData)) {
          // Token is about to expire, re-authenticate proactively in background
          void this.refreshTokenInternal(hostname); // Don't wait for this
          return tokenData.token; // Return current token while re-authenticating
        } else {
          // Token is valid, return it
          return tokenData.token;
        }
      }

      // No valid token, perform login
      const credentials = await this.fetchCredentialsForHost(hostname);
      return this.performLogin(hostname, credentials);
    } catch (error) {
      console.error(`Failed to get access token for ${hostname}:`, error);
      throw error;
    }
  }

  /**
   * Perform actual login to the host
   */
  private async performLogin(hostname: string, credentials: HostCredentials): Promise<string> {
    const loginUrl = this.buildLoginUrl(credentials.url);
    const startedAt = Date.now();

    // Send exactly one authentication factor. A non-empty api_key on the server
    // takes precedence and the password is never checked, so sending both
    // either shadows the password or leaks it alongside an unused secret.
    const loginCredentials: LoginRequest = credentials.api_key
      ? { api_key: credentials.api_key }
      : { email: credentials.email, password: credentials.password };

    try {
      const response = await fetch(loginUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(loginCredentials),
      });

      if (!response.ok) {
        const errorText = await response.text();
        let errorMessage = `Login failed: ${response.statusText}`;

        try {
          const errorData = JSON.parse(errorText) as ApiErrorResponse;
          if (errorData.error?.message) {
            errorMessage = errorData.error.message;
          } else if (errorData.message) {
            errorMessage = errorData.message;
          }
        } catch (e) {
          // JSON parsing failed, use default error message
        }

        const apiError: ApiError = {
          message: errorMessage,
          statusCode: response.status,
          details: errorText
        };
        trackEvent(AnalyticsEvent.AUTH_LOGIN_FAILED, {
          failure_reason: classifyApiFailure({ statusCode: response.status }),
        });
        throw apiError;
      }

      const data = await response.json() as LoginResponse;

      const tokenData: TokenData = {
        hostname: hostname,
        url: this.normalizeBaseUrl(credentials.url),
        token: data.token,
        expires_at: data.expires_at,
      };

      this.saveTokenToStorage(hostname, tokenData);
      trackEvent(AnalyticsEvent.AUTH_LOGIN_SUCCEEDED, {
        login_duration_ms: Date.now() - startedAt,
      });
      return tokenData.token;
    } catch (error) {
      // If it's already an ApiError, re-throw it — the failure was already tracked
      if (this.isApiError(error)) {
        throw error;
      }

      trackEvent(AnalyticsEvent.AUTH_LOGIN_FAILED, { failure_reason: 'network' });

      // Convert to ApiError
      const apiError: ApiError = {
        message: error instanceof Error ? error.message : 'Login failed. Please check your credentials.',
        details: error
      };
      throw apiError;
    }
  }

  /**
   * Normalise a candidate base URL: trim whitespace, drop any trailing slashes,
   * and undo the legacy form where the full login URL was persisted.
   */
  private normalizeBaseUrl(value?: string): string {
    if (!value) return '';
    let url = value.trim();
    if (!url) return '';
    if (url.endsWith(LOGIN_PATH)) url = url.slice(0, -LOGIN_PATH.length);
    return url.replace(/\/+$/, '');
  }

  /**
   * Resolve the base URL that requests for `hostname` should target.
   *
   * Order, most specific first:
   *   1. credentials registered for this host during this session;
   *   2. the base URL persisted with the last successful login for this host,
   *      which survives a page reload when the in-memory cache is gone;
   *   3. runtime configuration (env-config.js served by the Docker image, i.e.
   *      Helm `runtimeEnv.defaultHostUrl`), covering a locked host whose
   *      credentials were never registered in this browser;
   *   4. the build-time VITE_DEVOPS_API_URL override.
   *
   * In dev, requests stay same-origin so the Vite proxy owns /api — using
   * window.location.hostname there was wrong, it would be false when connecting
   * remotely, bypassing the proxy (no CORS handling, no WS Origin rewrite, and
   * "localhost" resolving on the client).
   *
   * A production build must never invent an address: previously the fallback was
   * a hardcoded http://localhost:5680, so any unresolvable hostname silently
   * sent the browser a request to the visitor's own machine, which surfaced as
   * an opaque backend failure rather than a configuration error.
   */
  private resolveBaseUrl(hostname: string): string {
    const key = this.normalizeHostname(hostname);
    const runtimeEnv = typeof window !== 'undefined' ? window.__ENV__ : undefined;
    const candidates = [
      this.credentialsCache.get(key)?.url,
      this.tokens.get(key)?.url,
      runtimeEnv?.VITE_DEFAULT_HOST_URL,
      import.meta.env.VITE_DEVOPS_API_URL,
    ];

    for (const candidate of candidates) {
      const normalized = this.normalizeBaseUrl(candidate);
      if (normalized) return normalized;
    }

    if (import.meta.env.DEV) return '';

    throw new Error(
      `No base URL configured for host "${key}". Refusing to fall back to a local address. ` +
      'Set runtimeEnv.defaultHostUrl (Helm values) or register the host before making API calls.'
    );
  }

  /**
   * Build login URL from base URL
   */
  private buildLoginUrl(baseUrl: string): string {
    let url = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
    return `${url}${LOGIN_PATH}`;
  }

  /**
   * Refresh token by re-authenticating (API doesn't support token refresh)
   *
   * Single-flight: concurrent callers (e.g. a burst of API requests hitting
   * getAccessToken() at page mount) share one re-login. Without this, each
   * caller performed its own login, and the backend revokes prior tokens on
   * a new login — so tokens already handed out to in-flight requests died
   * mid-request, leaving pages stuck.
   */
  private async refreshTokenInternal(hostname: string): Promise<boolean> {
    const inFlight = this.refreshPromises.get(hostname);
    if (inFlight) {
      return inFlight;
    }
    const flight = this.performTokenRefresh(hostname);
    this.refreshPromises.set(hostname, flight);
    try {
      return await flight;
    } finally {
      this.refreshPromises.delete(hostname);
    }
  }

  private async performTokenRefresh(hostname: string): Promise<boolean> {
    try {
      const credentials = await this.fetchCredentialsForHost(hostname);
      const newToken = await this.performLogin(hostname, credentials);
      // saveTokenToStorage inside performLogin replaced the token atomically —
      // the previous token stays readable/usable until that moment, so callers
      // that read it concurrently never observe a missing token.
      this.tokenRefreshedSubject.next({ hostname, token: newToken });
      return true;
    } catch (error) {
      console.error(`Re-authentication failed for ${hostname}:`, error);
      // The old token is only dropped once a replacement definitely failed —
      // clearing it before the re-login attempt is what created the race.
      this.clearTokenByHost(hostname);
      return false;
    }
  }

  // Token storage management
  private saveTokenToStorage(hostname: string, tokenData: TokenData): void {
    this.tokens.set(hostname, tokenData);
    const allTokens = Array.from(this.tokens.entries());
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(allTokens));
  }

  private loadTokensFromStorage(): void {
    try {
      const stored = localStorage.getItem(AUTH_STORAGE_KEY);
      if (stored) {
        const allTokens = JSON.parse(stored) as [string, TokenData][];
        this.tokens = new Map(allTokens);
      }
    } catch (error) {
      console.error('Failed to load tokens from storage:', error);
      this.clearAllTokens();
    }
  }

  private clearAllTokens(): void {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    this.tokens.clear();
  }

  private clearTokenByHost(hostname: string): void {
    this.tokens.delete(hostname);
    const allTokens = Array.from(this.tokens.entries());
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(allTokens));
  }

  // Check if token is expired using expires_at from API response
  private isTokenExpired(tokenData: TokenData): boolean {
    const expiresAt = typeof tokenData.expires_at === 'number'
      ? tokenData.expires_at * 1000
      : parseInt(tokenData.expires_at) * 1000;

    return Date.now() >= expiresAt;
  }

  // Check if token should be refreshed proactively (1 minute before expiry)
  private shouldRefreshToken(tokenData: TokenData): boolean {
    const expiresAt = typeof tokenData.expires_at === 'number'
      ? tokenData.expires_at * 1000
      : parseInt(tokenData.expires_at) * 1000;

    const oneMinuteInMs = 60 * 1000;
    return expiresAt < Date.now() + oneMinuteInMs;
  }

  /**
   * Logout from specific hostname or all hosts
   */
  logout(hostname?: string): void {
    trackEvent(AnalyticsEvent.AUTH_LOGOUT);
    this.logoutSubject.next();

    if (hostname) {
      this.clearTokenByHost(hostname);
      this.credentialsCache.delete(hostname);
      console.log(`Logged out from ${hostname}`);
    } else {
      this.clearAllTokens();
      this.credentialsCache.clear();
      this._currentHostname = null;
      console.log('Logged out from all hosts');
    }
  }

  /**
   * Manually set credentials for a hostname (optional - for testing or manual config)
   */
  setCredentials(hostname: string, credentials: HostCredentials): void {
    const key = this.normalizeHostname(hostname);
    // Stored canonical so every consumer — including the cache-hit fast path in
    // fetchCredentialsForHost — sees the same base URL.
    this.credentialsCache.set(key, { ...credentials, url: this.normalizeBaseUrl(credentials.url) });
    console.log(`Credentials set for ${key}`);
  }

  /**
   * Refresh the session token for a hostname and emit onTokenRefreshed$ so that
   * SessionContext updates its claims/roles without a full logout.
   * Use this when an auth event indicates the current user's permissions changed
   * (e.g. USER_UPDATED, ROLE_CLAIM_ADDED/REMOVED on a role the user holds).
   *
   * @param hostname      The hostname whose session should be refreshed.
   * @param serverUrl     Optional URL override (pass session.serverUrl to ensure
   *                      the request targets the real host in dev proxy setups).
   */
  async refreshSession(hostname: string, serverUrl?: string): Promise<void> {
    hostname = this.normalizeHostname(hostname);
    if (serverUrl) {
      const existing = this.credentialsCache.get(hostname);
      if (existing) {
        this.credentialsCache.set(hostname, { ...existing, url: this.normalizeBaseUrl(serverUrl) });
      }
    }
    await this.refreshTokenInternal(hostname);
  }

  /**
   * Force re-authentication for a hostname.
   * Clears the cached token, performs a fresh login, and emits tokenRefreshed$
   * so that SessionContext updates its claims/roles without requiring a full
   * page reload.
   *
   * @param serverUrlOverride  When provided, the credential cache entry for this
   *   hostname is updated to use this URL before logging in.  Pass the session's
   *   `serverUrl` to guarantee the request goes to the real host rather than
   *   whatever URL was stored (e.g. an empty string used for the Vite dev proxy).
   */
  async forceReauth(hostname: string, serverUrlOverride?: string): Promise<string> {
    hostname = this.normalizeHostname(hostname);

    // If a URL override is supplied, refresh the cached credentials so the login
    // request targets the correct server.  We keep all other credential fields
    // (username, password, api_key) unchanged.
    if (serverUrlOverride) {
      const existing = this.credentialsCache.get(hostname);
      if (existing) {
        this.credentialsCache.set(hostname, { ...existing, url: serverUrlOverride });
      }
    }

    this.clearTokenByHost(hostname);
    // Use getAccessToken rather than emitting tokenRefreshedSubject here.
    // tokenRefreshedSubject is intentionally reserved for the background proactive
    // refresh path (refreshTokenInternal) so that SessionContext re-renders only
    // when the background refresh fires — not on every WS reconnect, which would
    // cause an infinite session-change → reconnect → session-change loop.
    return this.getAccessToken(hostname);
  }

  /**
   * Get the base URL for a hostname
   * This is used by API services to determine which server to connect to
   */
  async getHostUrl(hostname: string): Promise<string> {
    // URL resolution only — no secrets needed, so this must not go through
    // fetchCredentialsForHost, which requires a login factor and would cache
    // fallback credentials for hosts that were never registered this session.
    return this.resolveBaseUrl(this.normalizeHostname(hostname));
  }

  /**
   * Canonicalize the identity key that indexes credentials, tokens and base
   * URLs for a target.
   *
   * When a bare hostname is passed it is returned untouched (this is the
   * legacy/env/locked-host form, and keeps env-configured hosts stable).
   * When a full URL is passed it is canonicalized through targetKeyFromUrl —
   * scheme + host + port + path, trailing slash dropped — NOT collapsed to
   * the bare hostname. The port must survive: two instances on one machine
   * (http://localhost:5080 vs http://localhost:5081) are different API
   * servers with independent auth, and keying both as "localhost" made them
   * fight over a single credentials/token/base-URL slot — so whichever was
   * logged into last silently answered the other's requests.
   */
  private normalizeHostname(hostname: string): string {
    if (hostname.includes('://')) {
      return targetKeyFromUrl(hostname);
    }
    return hostname;
  }

  /**
   * Get the raw token string for a hostname
   * @param hostname - Optional hostname, uses currentHostname if not provided
   * @returns The token string or null if not found
   */
  getToken(hostname?: string): string | null {
    const targetHostname = hostname ? this.normalizeHostname(hostname) : this._currentHostname;
    if (!targetHostname) {
      return null;
    }

    const tokenData = this.tokens.get(targetHostname);
    return tokenData?.token ?? null;
  }

  /**
   * Check if an object is an ApiError
   */
  private isApiError(error: unknown): error is ApiError {
    return (
      typeof error === 'object' &&
      error !== null &&
      'message' in error &&
      typeof (error as ApiError).message === 'string'
    );
  }
}

export const authService = new AuthService();
export default authService;
