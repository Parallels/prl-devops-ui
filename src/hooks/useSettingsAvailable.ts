import { useEffect, useState } from 'react';
import { devopsService } from '@/services/devops';

export type SettingsAvailability = 'unknown' | 'available' | 'unavailable';

/**
 * Module-level cache per target hostname: the settings domain answers
 * 404 on service builds that do not register the routes and 503 in legacy
 * JSON-DB mode — both mean "this node does not serve settings". Any other
 * failure keeps the item visible so the pages can show their own error
 * states (the probe must not hide UI on transient errors).
 */
const cache = new Map<string, SettingsAvailability>();
const inFlight = new Set<string>();
const listeners = new Set<() => void>();

const notify = () => listeners.forEach((listener) => listener());

/** 404 (routes not registered) or 503 (settings domain inert) → not served. */
export function isSettingsUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { statusCode?: unknown; code?: unknown };
  // Prefer the HTTP status that actually failed the request. The backend also
  // writes the same status as an int `code` in its response body — but that
  // spelling only counts when there is no status (the parse-error path drops it).
  if (typeof record.statusCode === 'number') {
    return record.statusCode === 404 || record.statusCode === 503;
  }
  if (typeof record.code === 'number') return record.code === 404 || record.code === 503;
  if (typeof record.code === 'string') return record.code === '404' || record.code === '503';
  return false;
}

function probe(hostname: string): void {
  if (cache.has(hostname) || inFlight.has(hostname)) return;
  inFlight.add(hostname);
  devopsService.settings
    .getDefinitions(hostname)
    .then(() => {
      cache.set(hostname, 'available');
    })
    .catch((error: unknown) => {
      cache.set(hostname, isSettingsUnavailableError(error) ? 'unavailable' : 'available');
    })
    .finally(() => {
      inFlight.delete(hostname);
      notify();
    });
}

/** Drops the cached verdict and probes the target again. */
export function recheckSettingsAvailability(hostname: string): void {
  if (!hostname) return;
  cache.delete(hostname);
  probe(hostname);
}

/** Drops every cached verdict (logout / full reset). All consumers re-probe on mount. */
export function clearSettingsAvailability(): void {
  cache.clear();
  notify();
}

/**
 * Drops the verdict for one target and fires the probe immediately — the
 * deterministic gate the nav/hosts tabs need after a login or a host switch,
 * so a stale "available" from an earlier target can never keep the Settings
 * entry point visible against a node that 404s.
 */
export function activateSettingsAvailability(hostname: string): void {
  if (!hostname) return;
  cache.delete(hostname);
  probe(hostname);
}

/**
 * Records a verdict observed by real traffic (the Settings page or a host
 * panel hit 404/503 on a settings route) so the nav item and host tabs hide
 * immediately, without waiting for the dedicated probe.
 */
export function markSettingsUnavailable(hostname: string): void {
  if (!hostname) return;
  cache.set(hostname, 'unavailable');
  notify();
}

/** Records that a real request succeeded — the domain is served. */
export function markSettingsAvailable(hostname: string): void {
  if (!hostname) return;
  cache.set(hostname, 'available');
  notify();
}

/**
 * Whether the connected node serves the settings domain. Probes once per
 * hostname (cheap GET /settings/definitions) and shares the verdict across
 * all consumers — nav item, host tabs, the Settings page.
 *
 * @param enabled - skip the probe entirely when the caller could not use
 *                  settings anyway (e.g. missing LIST_SETTINGS claim)
 */
export function useSettingsAvailable(hostname: string, enabled = true): SettingsAvailability {
  const [status, setStatus] = useState<SettingsAvailability>(() =>
    enabled && hostname ? cache.get(hostname) ?? 'unknown' : 'unknown',
  );

  useEffect(() => {
    if (!enabled || !hostname) {
      setStatus('unknown');
      return;
    }
    setStatus(cache.get(hostname) ?? 'unknown');
    const listener = () => setStatus(cache.get(hostname) ?? 'unknown');
    listeners.add(listener);
    probe(hostname);
    return () => {
      listeners.delete(listener);
    };
  }, [hostname, enabled]);

  return status;
}

export default useSettingsAvailable;
