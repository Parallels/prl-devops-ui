import type { HostConfig } from '@/interfaces/Host';

/** Trailing-slash-insensitive comparison of server URLs. */
export const normalizeServerUrl = (url: string): string => url.replace(/\/+$/, '');

/**
 * Identity key of a target server — the full normalized URL
 * (scheme://host[:port][/path], trailing slash removed).
 *
 * This value keys stored credentials, tokens and secrets (authService,
 * secretKeys), so it must be unique per API server. The bare hostname is
 * not enough: two instances on one machine (http://localhost:5080 vs
 * http://localhost:5081) share a hostname but are different servers with
 * their own auth — keying by hostname made every later add overwrite the
 * previous entry and its credentials. The scheme and path are part of the
 * identity as well: http and https on one port, or two prefixes such as
 * /api vs /v1, are different targets.
 */
export function targetKeyFromUrl(url: string): string {
    try {
        return normalizeServerUrl(new URL(url).href);
    } catch {
        return normalizeServerUrl(url);
    }
}

/**
 * Index of the entry representing the same server — matched by exact
 * baseUrl or by the port-aware identity key. Entries created before
 * port-aware keys existed (bare hostname) are adopted and their key is
 * upgraded on the next save.
 */
export function findHostIndexByUrl(hosts: HostConfig[], normalizedUrl: string): number {
    const key = targetKeyFromUrl(normalizedUrl);
    return hosts.findIndex(
        (h) => (!!h.baseUrl && normalizeServerUrl(h.baseUrl) === normalizedUrl) || h.hostname === key,
    );
}
