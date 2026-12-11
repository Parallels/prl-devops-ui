import { describe, expect, it } from 'vitest';
import type { SettingDefinition } from '@/interfaces/Settings';
import {
  isDefinitionAllowedAtScope,
  parseValidValues,
  settingSourceLabel,
  validateSettingValue,
} from './settingsHelpers';

const def = (over: Partial<SettingDefinition> = {}): SettingDefinition => ({
  key: 'LOG_LEVEL',
  type: 'string',
  default_value: 'info',
  description: '',
  applies_to: 'all',
  requires_restart: false,
  ...over,
});

describe('validateSettingValue — mirrors the server rules', () => {
  it('trims plain string values', () => {
    const result = validateSettingValue(def({ key: 'CATALOG_LOCAL_PATH' }), '  /opt/catalog  ');
    expect(result).toEqual({ ok: true, normalized: '/opt/catalog' });
  });

  it('accepts every Go ParseBool spelling and normalizes to true/false', () => {
    expect(validateSettingValue(def({ type: 'bool' }), 'True')).toEqual({ ok: true, normalized: 'true' });
    expect(validateSettingValue(def({ type: 'bool' }), '1')).toEqual({ ok: true, normalized: 'true' });
    expect(validateSettingValue(def({ type: 'bool' }), ' F ')).toEqual({ ok: true, normalized: 'false' });
    expect(validateSettingValue(def({ type: 'bool' }), '0')).toEqual({ ok: true, normalized: 'false' });
  });

  it('rejects non-boolean values for bool keys', () => {
    const result = validateSettingValue(def({ type: 'bool' }), 'yes');
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toMatch(/is not a boolean/);
  });

  it('accepts signed integers and rejects decimals', () => {
    expect(validateSettingValue(def({ type: 'int' }), ' -12 ')).toEqual({ ok: true, normalized: '-12' });
    expect(validateSettingValue(def({ type: 'int' }), '1.5').ok).toBe(false);
    expect(validateSettingValue(def({ type: 'int' }), '').ok).toBe(false);
  });

  it('enforces the allow-list case-insensitively and normalizes to the canonical option', () => {
    expect(validateSettingValue(def({ valid_values: 'debug,info,warn,error' }), ' INFO ')).toEqual({ ok: true, normalized: 'info' });
    const bad = validateSettingValue(def({ valid_values: 'debug,info,warn,error' }), 'verbose');
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.message).toMatch(/must be one of debug,info,warn,error/);
  });

  it('rejects values over the 4096-byte ceiling and control characters', () => {
    const big = 'x'.repeat(4097);
    expect(validateSettingValue(def(), big).ok).toBe(false);
    expect(validateSettingValue(def(), 'a\u0001b').ok).toBe(false);
    expect(validateSettingValue(def(), 'a\u007fb').ok).toBe(false);
  });

  it('allows an empty string for plain string keys (the store keeps it)', () => {
    expect(validateSettingValue(def(), '')).toEqual({ ok: true, normalized: '' });
  });
});

describe('isDefinitionAllowedAtScope — mirrors checkScopeAllowed', () => {
  it('refuses host-only keys on the orchestrator and replica layers', () => {
    const hostOnly = def({ applies_to: 'host' });
    expect(isDefinitionAllowedAtScope(hostOnly, 'orchestrator')).toBe(false);
    expect(isDefinitionAllowedAtScope(hostOnly, 'node')).toBe(false);
  });

  it('refuses orchestrator-only keys on the hosts and per-host layers', () => {
    const orchOnly = def({ applies_to: 'orchestrator' });
    expect(isDefinitionAllowedAtScope(orchOnly, 'hosts')).toBe(false);
    expect(isDefinitionAllowedAtScope(orchOnly, 'host')).toBe(false);
  });

  it('accepts every catalogued key on the local layer', () => {
    expect(isDefinitionAllowedAtScope(def({ applies_to: 'orchestrator' }), 'local')).toBe(true);
    expect(isDefinitionAllowedAtScope(def({ applies_to: 'host' }), 'local')).toBe(true);
  });
});

describe('labels and parsing', () => {
  it('names the source layers', () => {
    expect(settingSourceLabel('orchestrator_db')).toBe('Orchestrator');
    expect(settingSourceLabel('local_db')).toBe('Local');
    expect(settingSourceLabel(undefined)).toBe('Default');
  });

  it('splits valid_values with spaces', () => {
    expect(parseValidValues('best_speed, balanced ,best_compression')).toEqual(['best_speed', 'balanced', 'best_compression']);
    expect(parseValidValues(undefined)).toEqual([]);
  });
});
