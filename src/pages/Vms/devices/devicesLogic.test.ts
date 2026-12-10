import { describe, expect, it } from 'vitest';
import type {
  VmDevice,
  VmDeviceAddRequest,
  VmDeviceApiErrorResponse,
  VmDevicePatchRequest,
} from '@/interfaces/VmDevice';
import {
  canToggleConnectivity,
  connectivityAction,
  describeDeviceError,
  describeMutationResult,
  deviceSummary,
  deviceTypeFromName,
  isSingletonDeviceType,
  isUnsupportedDevicesApi,
  mapDeviceError,
  validateAddRequest,
  validatePatchRequest,
} from './devicesLogic';
import {
  buildAddRequest,
  buildPatchRequest,
  editFormStateFromDevice,
  emptyAddDeviceFormState,
  isDeviceTypeAddable,
  isDeviceTypeEditable,
} from './deviceForms';

function deviceWith(overrides: Partial<VmDevice> & { name: string; type: string }): VmDevice {
  return { enabled: true, ...overrides };
}

/** Validation tests deliberately feed shapes the types forbid. */
function addRequestWith(request: Record<string, unknown>): VmDeviceAddRequest {
  return request as unknown as VmDeviceAddRequest;
}

function patchRequestWith(request: Record<string, unknown>): VmDevicePatchRequest {
  return request as unknown as VmDevicePatchRequest;
}

/** Mirrors what apiService throws: message + statusCode + raw body in details. */
function apiErrorWith(statusCode: number, body?: VmDeviceApiErrorResponse, message = 'operation failed'): unknown {
  return { message, statusCode, details: body };
}

describe('deviceSummary', () => {
  it('summarises hdd with size, type and image basename', () => {
    expect(
      deviceSummary(deviceWith({ name: 'hdd1', type: 'hdd', size_mb: 128, disk_type: 'expand', image: '/a/b/harddisk4.hdd' })),
    ).toBe('128 MB · expand · harddisk4.hdd');
  });

  it('marks cdrom without media', () => {
    expect(deviceSummary(deviceWith({ name: 'cdrom0', type: 'cdrom' }))).toBe('no media');
    expect(deviceSummary(deviceWith({ name: 'cdrom0', type: 'cdrom', image: '/x/ubuntu.iso', state: 'connected' })))
      .toBe('ubuntu.iso · connected');
  });

  it('summarises net, serial and usb', () => {
    expect(deviceSummary(deviceWith({ name: 'net0', type: 'net', net_type: 'host_only', mac: '00:1C:42:00:00:24', adapter_type: 'virtio' })))
      .toBe('host_only · 00:1C:42:00:00:24 · virtio');
    expect(deviceSummary(deviceWith({ name: 'serial0', type: 'serial', socket: '/tmp/s', socket_mode: 'server' })))
      .toBe('socket /tmp/s (server)');
    expect(deviceSummary(deviceWith({ name: 'usb', type: 'usb' }))).toBe('');
  });
});

describe('type helpers', () => {
  it('singletons are sound and usb only', () => {
    expect(isSingletonDeviceType('sound')).toBe(true);
    expect(isSingletonDeviceType('usb')).toBe(true);
    expect(isSingletonDeviceType('hdd')).toBe(false);
  });

  it('connect/disconnect offered for hdd, cdrom and serial only', () => {
    expect(canToggleConnectivity(deviceWith({ name: 'hdd1', type: 'hdd' }))).toBe(true);
    expect(canToggleConnectivity(deviceWith({ name: 'cdrom0', type: 'cdrom' }))).toBe(true);
    expect(canToggleConnectivity(deviceWith({ name: 'serial0', type: 'serial' }))).toBe(true);
    expect(canToggleConnectivity(deviceWith({ name: 'net0', type: 'net' }))).toBe(false);
    expect(canToggleConnectivity(deviceWith({ name: 'usb', type: 'usb' }))).toBe(false);
  });

  it('offers Disconnect for an hdd without state — state only appears when pending', () => {
    // models/vm_device.go: hdd state is set "only when pending"; absent = connected.
    expect(connectivityAction(deviceWith({ name: 'hdd0', type: 'hdd' }))).toBe('disconnect');
    expect(connectivityAction(deviceWith({ name: 'hdd0', type: 'hdd', state: 'connected' }))).toBe('disconnect');
    expect(connectivityAction(deviceWith({ name: 'hdd0', type: 'hdd', state: 'disconnected' }))).toBe('connect');
  });

  it('derives cdrom/serial actions from their always-present state', () => {
    expect(connectivityAction(deviceWith({ name: 'cdrom0', type: 'cdrom', state: 'connected' }))).toBe('disconnect');
    expect(connectivityAction(deviceWith({ name: 'cdrom0', type: 'cdrom', state: 'disconnected' }))).toBe('connect');
    expect(connectivityAction(deviceWith({ name: 'serial0', type: 'serial' }))).toBe('connect');
    expect(connectivityAction(deviceWith({ name: 'net0', type: 'net', state: 'connected' }))).toBeNull();
  });

  it('deviceTypeFromName strips the index', () => {
    expect(deviceTypeFromName('hdd1')).toBe('hdd');
    expect(deviceTypeFromName('cdrom12')).toBe('cdrom');
    expect(deviceTypeFromName('net0')).toBe('net');
    expect(deviceTypeFromName('usb')).toBe('usb');
  });
});

describe('validateAddRequest', () => {
  it('accepts a plain new hdd', () => {
    const req: VmDeviceAddRequest = { type: 'hdd', hdd: { size_mb: 4096, disk_type: 'plain', iface: 'sata' } };
    expect(validateAddRequest(req)).toEqual({});
  });

  it('accepts attaching an existing hdd image without geometry fields', () => {
    expect(validateAddRequest({ type: 'hdd', hdd: { image: '/Users/me/disk.hdd' } })).toEqual({});
  });

  it('accepts usb with no body object', () => {
    expect(validateAddRequest({ type: 'usb' })).toEqual({});
  });

  it('rejects hdd with both size_mb and image', () => {
    const errors = validateAddRequest({ type: 'hdd', hdd: { size_mb: 100, image: '/a/b.hdd' } });
    expect(Object.keys(errors).length).toBeGreaterThan(0);
  });

  it('rejects hdd with neither size_mb nor image', () => {
    expect(validateAddRequest({ type: 'hdd', hdd: {} })).toHaveProperty('hdd.size_mb');
  });

  it('forbids geometry fields alongside an attached image', () => {
    const errors = validateAddRequest({ type: 'hdd', hdd: { image: '/a/b.hdd', disk_type: 'expand', split: true } });
    expect(errors['hdd.disk_type']).toMatch(/not allowed with image/);
    expect(errors['hdd.split']).toMatch(/not allowed with image/);
  });

  it('rejects unknown hdd enums and negative position', () => {
    const errors = validateAddRequest(addRequestWith({ type: 'hdd', hdd: { size_mb: 10, disk_type: 'thin', iface: 'scuzzy', position: -1 } }));
    expect(errors['hdd.disk_type']).toMatch(/must be one of/);
    expect(errors['hdd.iface']).toMatch(/must be one of/);
    expect(errors['hdd.position']).toMatch(/>= 0/);
  });

  it('requires an absolute cdrom image path', () => {
    expect(validateAddRequest(addRequestWith({ type: 'cdrom', cdrom: {} }))['cdrom.image']).toMatch(/required/);
    expect(validateAddRequest({ type: 'cdrom', cdrom: { image: 'ubuntu.iso' } })['cdrom.image']).toMatch(/absolute/);
  });

  it('requires net_type and validates mac and adapter_type', () => {
    expect(validateAddRequest(addRequestWith({ type: 'net', net: {} }))['net.net_type']).toMatch(/required/);
    expect(validateAddRequest({ type: 'net', net: { net_type: 'shared', mac: 'zz:zz' } })['net.mac']).toMatch(/auto or a MAC/);
    expect(validateAddRequest({ type: 'net', net: { net_type: 'host_only', mac: 'auto', adapter_type: 'virtio' } })).toEqual({});
  });

  it('serial needs exactly one of output / socket and socket_mode only with socket', () => {
    expect(validateAddRequest({ type: 'serial', serial: { output: '/tmp/o', socket: '/tmp/s' } })['serial.socket']).toMatch(/exactly one/);
    expect(validateAddRequest({ type: 'serial', serial: { output: '/tmp/o', socket_mode: 'server' } })['serial.socket_mode']).toMatch(/only allowed with socket/);
    expect(validateAddRequest({ type: 'serial', serial: { socket: '/tmp/s', socket_mode: 'client' } })).toEqual({});
  });

  it('rejects values that could smuggle a prlctl flag or break argv', () => {
    const errors = validateAddRequest({ type: 'sound', sound: { output: '--destroy-image-force' } });
    expect(errors['sound.output']).toMatch(/must not start with '-'/);
    const multiline = validateAddRequest({ type: 'sound', sound: { input: 'a\nb' } });
    expect(multiline['sound.input']).toMatch(/control characters/);
  });

  it('rejects an unknown type and mismatched sub-objects', () => {
    expect(validateAddRequest(addRequestWith({ type: 'floppy' }))).toHaveProperty('type');
    expect(validateAddRequest({ type: 'usb', hdd: { size_mb: 10 } })).toHaveProperty('type');
    expect(validateAddRequest({ type: 'hdd', hdd: { size_mb: 10 }, net: { net_type: 'shared' } })).toHaveProperty('type');
  });

  it('requires the matching sub-object for the type', () => {
    expect(validateAddRequest({ type: 'cdrom' })).toHaveProperty('cdrom');
  });
});

describe('validatePatchRequest', () => {
  it('requires at least one field', () => {
    expect(validatePatchRequest({})).toHaveProperty('body');
  });

  it('accepts a plain enable toggle', () => {
    expect(validatePatchRequest({ enabled: true })).toEqual({});
  });

  it('rejects an empty hdd patch and a non-positive size', () => {
    expect(validatePatchRequest({ hdd: {} })['hdd']).toMatch(/empty/);
    expect(validatePatchRequest({ hdd: { size_mb: 0 } })['hdd.size_mb']).toMatch(/> 0/);
  });

  it('validates net patch fields like add', () => {
    expect(validatePatchRequest({ net: {} })['net']).toMatch(/empty/);
    expect(validatePatchRequest({ net: { net_type: 'bridged' } })).toEqual({});
    expect(validatePatchRequest(patchRequestWith({ net: { adapter_type: 'ne2000' } }))['net.adapter_type']).toMatch(/must be one of/);
  });

  it('serial patch keeps the output/socket exclusivity', () => {
    expect(validatePatchRequest({ serial: {} })['serial.output']).toMatch(/exactly one/);
    expect(validatePatchRequest({ serial: { socket: '/tmp/s' } })).toEqual({});
  });

  it('sound patch needs at least one direction', () => {
    expect(validatePatchRequest({ sound: {} })['sound']).toMatch(/empty/);
    expect(validatePatchRequest({ sound: { output: '/tmp/o' } })).toEqual({});
  });
});

describe('mapDeviceError / describeDeviceError', () => {
  it('extracts slug and detail from the error stack', () => {
    const error = apiErrorWith(409, {
      message: 'This disk is in use by the following snapshots: clean, pre-app',
      code: 409,
      stack: [{ error: 'snapshot_in_use', description: 'clean, pre-app' }],
    });
    expect(mapDeviceError(error)).toMatchObject({
      statusCode: 409,
      slug: 'snapshot_in_use',
      detail: 'clean, pre-app',
    });
    expect(describeDeviceError(error)).toContain('clean, pre-app');
  });

  it('falls back to the plain message without a stack', () => {
    const error = apiErrorWith(500, undefined, 'Failed to add device: boom');
    const ui = mapDeviceError(error);
    expect(ui.slug).toBeUndefined();
    expect(ui.message).toBe('Failed to add device: boom');
  });

  it('reads the body when the thrown object itself is the payload', () => {
    const error = { statusCode: 400, message: 'bad', stack: [{ error: 'invalid_request' }] };
    expect(mapDeviceError(error).slug).toBe('invalid_request');
  });

  it('gives dedicated copy to the common conflicts', () => {
    expect(describeDeviceError(apiErrorWith(409, { stack: [{ error: 'vm_running' }] }))).toMatch(/stopped/);
    expect(describeDeviceError(apiErrorWith(409, { stack: [{ error: 'restart_required' }] }))).toMatch(/restarted/);
    expect(describeDeviceError(apiErrorWith(409, { stack: [{ error: 'image_in_use' }] }))).toMatch(/another virtual machine/);
    expect(describeDeviceError(apiErrorWith(409, { stack: [{ error: 'already_exists' }] }))).toMatch(/already has/);
  });
});

describe('describeMutationResult', () => {
  const base = { operation: 'set', vm_id: 'vm-1', vm_state: 'stopped', requires_restart: false };

  it('reports enable/disable as success', () => {
    const ui = describeMutationResult('enable', 'net0', { ...base, operation: 'set' });
    expect(ui).toEqual({ tone: 'success', text: 'net0 enabled', warnings: [] });
  });

  it('switches to warning tone and appends the restart note when prlctl asked for one', () => {
    const ui = describeMutationResult('connect', 'cdrom0', {
      ...base,
      operation: 'connect',
      requires_restart: true,
      warnings: ['The changes will take effect after you restart the virtual machine.'],
    });
    expect(ui.tone).toBe('warning');
    expect(ui.text).toBe('cdrom0 connected Changes take effect after the virtual machine restarts.');
    expect(ui.warnings).toHaveLength(1);
  });

  it('tells the caller the image path was kept on a hdd detach', () => {
    const ui = describeMutationResult('remove', 'hdd1', {
      ...base,
      operation: 'remove',
      removed: { name: 'hdd1', type: 'hdd', image: '/a/harddisk4.hdd', image_deleted: false },
    });
    expect(ui.text).toBe('Device hdd1 detached — image kept at /a/harddisk4.hdd');
  });

  it('says removed (not detached) when the image was destroyed', () => {
    const ui = describeMutationResult('remove', 'hdd1', {
      ...base,
      operation: 'remove',
      removed: { name: 'hdd1', type: 'hdd', image: '/a/harddisk4.hdd', image_deleted: true },
    });
    expect(ui.text).toBe('Device hdd1 removed');
  });

  it('reports update', () => {
    const ui = describeMutationResult('update', 'net0', { ...base, operation: 'set' });
    expect(ui).toEqual({ tone: 'success', text: 'net0 updated', warnings: [] });
  });

  it('reports the prlctl-assigned name on add', () => {
    const ui = describeMutationResult('add', 'hdd1', {
      ...base,
      operation: 'add',
      device: deviceWith({ name: 'hdd1', type: 'hdd' }),
    });
    expect(ui.text).toBe('Device hdd1 added');
  });
});

describe('buildAddRequest', () => {
  it('assembles a hdd size request and drops empty fields', () => {
    const req = buildAddRequest({ ...emptyAddDeviceFormState(), type: 'hdd', size_mb: '40960', disk_type: 'expand' });
    expect(req).toEqual({ type: 'hdd', hdd: { size_mb: 40960, disk_type: 'expand' } });
    expect(validateAddRequest(req)).toEqual({});
  });

  it('drops a non-numeric size so the validator reports the missing size', () => {
    const req = buildAddRequest({ ...emptyAddDeviceFormState(), type: 'hdd', size_mb: 'abc' });
    expect(req.hdd).toEqual({});
    expect(validateAddRequest(req)['hdd.size_mb']).toBeDefined();
  });

  it('assembles cdrom, net, serial and sound sub-objects, trimming inputs', () => {
    expect(
      buildAddRequest({ ...emptyAddDeviceFormState(), type: 'cdrom', image: ' /x/ubuntu.iso ', iface: 'scsi' }),
    ).toEqual({ type: 'cdrom', cdrom: { image: '/x/ubuntu.iso', iface: 'scsi' } });

    expect(
      buildAddRequest({ ...emptyAddDeviceFormState(), type: 'net', net_type: 'shared', mac: ' 00:1C:42:00:00:01 ' }),
    ).toEqual({ type: 'net', net: { net_type: 'shared', mac: '00:1C:42:00:00:01' } });

    expect(
      buildAddRequest({ ...emptyAddDeviceFormState(), type: 'serial', socket: '/tmp/com1.sock', socket_mode: 'server' }),
    ).toEqual({ type: 'serial', serial: { socket: '/tmp/com1.sock', socket_mode: 'server' } });

    expect(
      buildAddRequest({ ...emptyAddDeviceFormState(), type: 'sound', sound_output: 'coreaudio' }),
    ).toEqual({ type: 'sound', sound: { output: 'coreaudio' } });
  });

  it('sends usb with no body object', () => {
    const req = buildAddRequest({ ...emptyAddDeviceFormState(), type: 'usb' });
    expect(Object.keys(req)).toEqual(['type']);
    expect(validateAddRequest(req)).toEqual({});
  });
});

describe('isDeviceTypeAddable', () => {
  it('hides sound and usb only when one already exists', () => {
    expect(isDeviceTypeAddable('sound', ['sound'])).toBe(false);
    expect(isDeviceTypeAddable('usb', ['usb'])).toBe(false);
    expect(isDeviceTypeAddable('sound', ['hdd'])).toBe(true);
    expect(isDeviceTypeAddable('usb', [])).toBe(true);
  });

  it('never blocks repeatable types', () => {
    expect(isDeviceTypeAddable('hdd', ['hdd', 'hdd'])).toBe(true);
    expect(isDeviceTypeAddable('net', ['net'])).toBe(true);
  });
});

describe('buildPatchRequest', () => {
  it('sends only changed hdd fields and validates clean', () => {
    const device = deviceWith({ name: 'hdd0', type: 'hdd', size_mb: 40960, online_compact: false });
    const original = editFormStateFromDevice(device);
    const req = buildPatchRequest(device, { ...original, size_mb: '81920', no_fs_resize: true }, original);
    expect(req).toEqual({ hdd: { size_mb: 81920, no_fs_resize: true } });
    expect(validatePatchRequest(req)).toEqual({});
  });

  it('sends an empty hdd object when size is unchanged or invalid', () => {
    const device = deviceWith({ name: 'hdd0', type: 'hdd', size_mb: 40960 });
    const original = editFormStateFromDevice(device);
    expect(buildPatchRequest(device, { ...original, size_mb: '40960' }, original).hdd).toEqual({});
    expect(buildPatchRequest(device, { ...original, size_mb: 'abc' }, original).hdd).toEqual({});
  });

  it('sends only changed net fields; bridge iface is always taken', () => {
    const device = deviceWith({
      name: 'net0', type: 'net', net_type: 'shared', mac: '00:1C:42:00:00:01', adapter_type: 'virtio',
    });
    const original = editFormStateFromDevice(device);
    const req = buildPatchRequest(
      device,
      { ...original, net_type: 'bridged', mac: '00:1C:42:00:00:01', net_iface: 'en0' },
      original,
    );
    expect(req).toEqual({ net: { net_type: 'bridged', iface: 'en0' } });
  });

  it('prefers serial socket over output and skips unchanged socket mode', () => {
    const device = deviceWith({ name: 'serial0', type: 'serial', socket: '/tmp/a', socket_mode: 'server' });
    const original = editFormStateFromDevice(device);
    const req = buildPatchRequest(
      device,
      { ...original, socket: '/tmp/b', socket_mode: 'client', output: '/var/log/x.log' },
      original,
    );
    expect(req).toEqual({ serial: { socket: '/tmp/b', socket_mode: 'client' } });
    expect(validatePatchRequest(req)).toEqual({});

    const kept = buildPatchRequest(device, original, original);
    expect(kept.serial).toEqual({});
  });

  it('sends sound output only when changed', () => {
    const device = deviceWith({ name: 'sound', type: 'sound', output: 'coreaudio' });
    const original = editFormStateFromDevice(device);
    expect(buildPatchRequest(device, original, original).sound).toEqual({});
    expect(buildPatchRequest(device, { ...original, output: 'null' }, original))
      .toEqual({ sound: { output: 'null' } });
  });
});

describe('isDeviceTypeEditable', () => {
  it('allows config patches for hdd, net, serial and sound only', () => {
    expect(['hdd', 'net', 'serial', 'sound'].map(isDeviceTypeEditable)).toEqual([true, true, true, true]);
    expect(['cdrom', 'usb', 'fdd', ''].map(isDeviceTypeEditable)).toEqual([false, false, false, false]);
  });
});

describe('isUnsupportedDevicesApi (v2 capability detection)', () => {
  it('a bare 404 from a service without the v2 routes is "unsupported"', () => {
    expect(isUnsupportedDevicesApi(apiErrorWith(404, { message: 'not found' }))).toBe(true);
    expect(isUnsupportedDevicesApi({ message: 'not found', statusCode: 404 })).toBe(true);
  });

  it('a 404 carrying a device slug is a real not-found, not missing support', () => {
    const error = apiErrorWith(404, { message: 'not found', stack: [{ error: 'not_found' }] });
    expect(isUnsupportedDevicesApi(error)).toBe(false);
  });

  it('other statuses are never treated as missing support', () => {
    expect(isUnsupportedDevicesApi(apiErrorWith(409, { stack: [{ error: 'vm_running' }] }))).toBe(false);
    expect(isUnsupportedDevicesApi(new Error('network down'))).toBe(false);
  });
});
