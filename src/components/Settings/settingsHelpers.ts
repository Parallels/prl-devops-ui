import type { ThemeColor } from '@prl/ui-kit';
import type {
  SettingAppliesTo,
  SettingDefinition,
  SettingSource,
  SettingSyncStatus,
} from '@/interfaces/Settings';

/**
 * Shared labels, tones and client-side validation for the settings domain.
 * Validation mirrors the server rules in devops-service src/settings/main.go
 * (validateValue): 4096-byte ceiling, no control characters, bool/int parse
 * and the optional allow-list — the server stays authoritative and its 400
 * diagnostics are surfaced verbatim.
 */

/** Max value length accepted by the service (maxSettingValueBytes). */
export const MAX_SETTING_VALUE_BYTES = 4096;

/** Friendly label for the layer a setting's effective value comes from. */
export function settingSourceLabel(source: SettingSource | string | undefined): string {
  switch (source) {
    case 'managed_db': return 'Managed';
    case 'orchestrator_db': return 'Orchestrator';
    case 'hosts_db': return 'Hosts global';
    case 'host_db': return 'Host';
    case 'local_db': return 'Local';
    case 'env': return 'Environment';
    case 'config_file': return 'Config file';
    case 'default': return 'Default';
    default: return source ?? 'Default';
  }
}

/** Pill tone for the effective-value source layer. */
export function settingSourceTone(source: SettingSource | string | undefined): ThemeColor {
  switch (source) {
    case 'managed_db': return 'violet';
    case 'orchestrator_db': return 'blue';
    case 'hosts_db': return 'cyan';
    case 'host_db': return 'teal';
    case 'local_db': return 'emerald';
    case 'env': return 'amber';
    case 'config_file': return 'orange';
    default: return 'neutral';
  }
}

/** Pill tone for a per-host drift status. */
export function settingSyncStatusTone(status: SettingSyncStatus | string | undefined): ThemeColor {
  switch (status) {
    case 'synced': return 'emerald';
    case 'pending': return 'amber';
    case 'error': return 'rose';
    default: return 'neutral';
  }
}

/** Human label for the applies_to marker. */
export function settingAppliesToLabel(appliesTo: SettingAppliesTo | string | undefined): string {
  switch (appliesTo) {
    case 'host': return 'Hosts only';
    case 'orchestrator': return 'Orchestrator only';
    default: return 'All nodes';
  }
}

/** Which console a stored override is written from. */
export type SettingsScopeKind = 'local' | 'orchestrator' | 'hosts' | 'host' | 'node';

/**
 * Whether a definition may be stored at the given scope. Mirrors
 * checkScopeAllowed on the server: the orchestrator scope refuses host-only
 * keys, the hosts/per-host scopes refuse orchestrator-only keys, a replica's
 * own layer refuses host-only keys. The local layer accepts every catalogued
 * key (it is always "us").
 */
export function isDefinitionAllowedAtScope(def: SettingDefinition, scopeKind: SettingsScopeKind): boolean {
  switch (scopeKind) {
    case 'orchestrator':
    case 'node':
      return def.applies_to !== 'host';
    case 'hosts':
    case 'host':
      return def.applies_to !== 'orchestrator';
    default:
      return true;
  }
}

/** Values strconv.ParseBool accepts (Go): 1, t, T, TRUE, true, True, 0, f, F, FALSE, false, False. */
const TRUTHY = new Set(['1', 't', 'T', 'TRUE', 'true', 'True']);
const FALSY = new Set(['0', 'f', 'F', 'FALSE', 'false', 'False']);

/** Control-character pattern: C0 range plus DEL (mirrors the server check). */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = new RegExp('[\\u0000-\\u001f\\u007f]');

/** Outcome of client-side pre-validation: normalized value or a message. */
export type SettingValidationResult =
  | { ok: true; normalized: string }
  | { ok: false; message: string };

/**
 * Client-side pre-validation mirroring the server's validateValue: returns
 * the normalized value the store would keep, or the reason it would refuse.
 * The server remains the authority — its 400 message still wins if it
 * disagrees.
 */
export function validateSettingValue(def: SettingDefinition, rawValue: string): SettingValidationResult {
  if (new TextEncoder().encode(rawValue).length > MAX_SETTING_VALUE_BYTES) {
    return { ok: false, message: `Value for ${def.key} exceeds ${MAX_SETTING_VALUE_BYTES} bytes` };
  }
  if (CONTROL_CHARS.test(rawValue)) {
    return { ok: false, message: `Value for ${def.key} contains control characters` };
  }

  const trimmed = rawValue.trim();

  if (def.type === 'bool') {
    if (TRUTHY.has(trimmed)) return { ok: true, normalized: 'true' };
    if (FALSY.has(trimmed)) return { ok: true, normalized: 'false' };
    return { ok: false, message: `Value "${rawValue}" for ${def.key} is not a boolean` };
  }

  if (def.type === 'int') {
    if (!/^[+-]?\d+$/.test(trimmed)) {
      return { ok: false, message: `Value "${rawValue}" for ${def.key} is not an integer` };
    }
    return { ok: true, normalized: trimmed };
  }

  if (def.valid_values) {
    const options = def.valid_values.split(',').map((v) => v.trim());
    const match = options.find((v) => v.toLowerCase() === trimmed.toLowerCase());
    if (!match) {
      return { ok: false, message: `Value "${rawValue}" for ${def.key} must be one of ${def.valid_values}` };
    }
    return { ok: true, normalized: match };
  }

  return { ok: true, normalized: trimmed };
}

/** Splits a valid_values list into options. */
export function parseValidValues(validValues?: string): string[] {
  if (!validValues) return [];
  return validValues.split(',').map((v) => v.trim()).filter(Boolean);
}

/** Formats an ISO timestamp for display; empty/invalid renders as an em dash. */
export function formatSettingTimestamp(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}
