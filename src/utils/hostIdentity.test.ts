import { describe, expect, it } from 'vitest';
import { findHostIndexByUrl, normalizeServerUrl, targetKeyFromUrl } from './hostIdentity';
import type { HostConfig } from '@/interfaces/Host';

const makeHost = (over: Partial<HostConfig>): HostConfig => ({
    id: over.id ?? 'id-1',
    hostname: over.hostname ?? 'localhost',
    baseUrl: over.baseUrl ?? 'http://localhost:5081',
    authType: 'credentials',
    username: 'root',
    keepLoggedIn: true,
    type: 'Orchestrator',
    ...over,
});

describe('normalizeServerUrl', () => {
    it('strips trailing slashes', () => {
        expect(normalizeServerUrl('http://localhost:5080/')).toBe('http://localhost:5080');
        expect(normalizeServerUrl('http://localhost:5080///')).toBe('http://localhost:5080');
        expect(normalizeServerUrl('http://localhost:5080')).toBe('http://localhost:5080');
    });
});

describe('targetKeyFromUrl', () => {
    it('keeps the port so instances on one machine get distinct keys', () => {
        expect(targetKeyFromUrl('http://localhost:5080')).toBe('http://localhost:5080');
        expect(targetKeyFromUrl('http://localhost:5081')).toBe('http://localhost:5081');
        expect(targetKeyFromUrl('http://localhost:5080')).not.toBe(targetKeyFromUrl('http://localhost:5081'));
    });

    it('keeps the scheme in the key', () => {
        expect(targetKeyFromUrl('https://mac-mini.local:5680')).toBe('https://mac-mini.local:5680');
        expect(targetKeyFromUrl('http://localhost:5081')).not.toBe(targetKeyFromUrl('https://localhost:5081'));
    });

    it('keeps the path so prefixes are distinct targets', () => {
        expect(targetKeyFromUrl('http://127.0.0.1:5080/api')).toBe('http://127.0.0.1:5080/api');
        expect(targetKeyFromUrl('http://127.0.0.1:5080/api')).not.toBe(targetKeyFromUrl('http://127.0.0.1:5080/v1'));
    });

    it('omits the default port for the scheme', () => {
        expect(targetKeyFromUrl('http://example.com:80')).toBe('http://example.com');
        expect(targetKeyFromUrl('https://example.com:443')).toBe('https://example.com');
    });

    it('normalizes case, trailing slashes and root paths', () => {
        expect(targetKeyFromUrl('HTTP://Localhost:5080/')).toBe('http://localhost:5080');
        expect(targetKeyFromUrl('http://localhost:5080/api/')).toBe('http://localhost:5080/api');
    });

    it('falls back to the normalized string for invalid URLs', () => {
        expect(targetKeyFromUrl('not a url/')).toBe('not a url');
    });
});

describe('findHostIndexByUrl', () => {
    it('matches an entry by exact baseUrl (ignoring trailing slash)', () => {
        const hosts = [makeHost({ id: 'a', baseUrl: 'http://localhost:5081/' })];
        expect(findHostIndexByUrl(hosts, 'http://localhost:5081')).toBe(0);
    });

    it('does not merge two localhost instances that differ by port', () => {
        const hosts = [makeHost({ id: 'a', baseUrl: 'http://localhost:5081' })];
        expect(findHostIndexByUrl(hosts, 'http://localhost:5080')).toBe(-1);
    });

    it('matches a legacy bare-hostname entry through its baseUrl', () => {
        // Entries created before port-aware keys stored hostname 'localhost'.
        const hosts = [makeHost({ id: 'legacy', hostname: 'localhost', baseUrl: 'http://localhost:5081' })];
        expect(findHostIndexByUrl(hosts, 'http://localhost:5081')).toBe(0);
    });

    it('matches an entry whose hostname already equals the full URL key', () => {
        const hosts = [makeHost({ id: 'b', hostname: 'http://localhost:5080', baseUrl: 'http://localhost:5080' })];
        expect(findHostIndexByUrl(hosts, 'http://localhost:5080')).toBe(0);
    });

    it('does not merge targets that differ only by path prefix', () => {
        const hosts = [makeHost({ id: 'a', baseUrl: 'http://127.0.0.1:5080/api' })];
        expect(findHostIndexByUrl(hosts, 'http://127.0.0.1:5080/v1')).toBe(-1);
    });

    it('returns -1 for an unknown server', () => {
        const hosts = [makeHost({ id: 'a', baseUrl: 'http://localhost:5081' })];
        expect(findHostIndexByUrl(hosts, 'http://10.0.4.3:5680')).toBe(-1);
    });
});
