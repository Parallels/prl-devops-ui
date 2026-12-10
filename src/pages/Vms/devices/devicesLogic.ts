/**
 * Pure logic for the VM devices surface (v2 devices API).
 *
 * Client-side rules mirror the service validator in `models/vm_device.go` so
 * forms fail fast with field errors; the server stays authoritative. Error
 * mapping follows the documented contract: slug in `stack[0].error`, human
 * text in `message`, extra data in `stack[0].description`.
 */
import type {
  VmDevice,
  VmDeviceAddRequest,
  VmDeviceAdapterType,
  VmDeviceApiErrorResponse,
  VmDeviceCdromAdd,
  VmDeviceErrorSlug,
  VmDeviceHddAdd,
  VmDeviceMutationResponse,
  VmDeviceNetAdd,
  VmDeviceNetType,
  VmDevicePatchRequest,
  VmDeviceSerialAdd,
  VmDeviceSocketMode,
  VmDeviceType,
} from '@/interfaces/VmDevice';

export const VM_DEVICE_TYPES: readonly VmDeviceType[] = [
  'hdd',
  'cdrom',
  'net',
  'serial',
  'sound',
  'usb',
] as const;

/** sound and usb are singletons: adding a second one is always a 409. */
const SINGLETON_TYPES: readonly string[] = ['sound', 'usb'];

/** prlctl only supports connect/disconnect for these; net/sound/usb do not have it. */
const CONNECTABLE_TYPES: readonly string[] = ['hdd', 'cdrom', 'serial'];

const KNOWN_ERROR_SLUGS: readonly string[] = [
  'invalid_request',
  'prlctl_failed',
  'restart_required',
  'vm_running',
  'snapshot_in_use',
  'image_in_use',
  'already_exists',
  'not_found',
  'invalid_image',
];

/** Same pattern (and permissive separators) as the service-side regexp. */
const MAC_PATTERN = /^([0-9A-Fa-f]{2}[:-]?){5}[0-9A-Fa-f]{2}$/;

export function isSingletonDeviceType(type: string): boolean {
  return SINGLETON_TYPES.includes(type);
}

export function canToggleConnectivity(device: VmDevice): boolean {
  return CONNECTABLE_TYPES.includes(device.type);
}

/** prlctl device key → type, e.g. `hdd1` → `hdd`, `usb` → `usb`. */
export function deviceTypeFromName(name: string): string {
  return name.replace(/[0-9]+$/, '');
}

/** basename of a host path, for compact display of image files. */
function basename(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] || path;
}

/** One-line human summary of the type-specific fields of a device. */
export function deviceSummary(device: VmDevice): string {
  switch (device.type) {
    case 'hdd': {
      const bits: string[] = [];
      if (device.size_mb) bits.push(`${device.size_mb} MB`);
      if (device.disk_type) bits.push(device.disk_type);
      if (device.image) bits.push(basename(device.image));
      if (device.state) bits.push(device.state);
      return bits.join(' · ');
    }
    case 'cdrom': {
      const media = device.image ? basename(device.image) : 'no media';
      return device.state ? `${media} · ${device.state}` : media;
    }
    case 'net': {
      const bits: string[] = [];
      if (device.net_type) bits.push(device.net_type);
      if (device.mac) bits.push(device.mac);
      if (device.adapter_type) bits.push(device.adapter_type);
      return bits.join(' · ');
    }
    case 'serial': {
      if (device.socket) {
        return device.socket_mode ? `socket ${device.socket} (${device.socket_mode})` : `socket ${device.socket}`;
      }
      const bits = [device.output, device.state].filter(Boolean) as string[];
      return bits.join(' · ');
    }
    case 'sound':
      return [device.output, device.input].filter(Boolean).join(' · ');
    case 'usb':
      return '';
    default:
      return device.state ?? '';
  }
}

// ── validation (mirrors models/vm_device.go Validate()) ─────────────────────

export type ValidationErrors = Record<string, string>;

function addError(errors: ValidationErrors, field: string, message: string): void {
  if (!errors[field]) errors[field] = message;
}

/**
 * Free-form strings become one prlctl argv element each: reject values that
 * could masquerade as options (`--destroy-image-force`) or break argv.
 */
function validateFreeString(value: string | undefined, field: string, errors: ValidationErrors): void {
  if (value === undefined || value === '') return;
  if (value.startsWith('-')) {
    addError(errors, field, `${field} must not start with '-'`);
  } else if (/[\x00-\x1f\x7f]/.test(value)) {
    addError(errors, field, `${field} must not contain control characters`);
  }
}

/** Syntax only — existence/containment is the service's job. */
function validatePath(value: string | undefined, field: string, errors: ValidationErrors, required: boolean): void {
  if (!value) {
    if (required) addError(errors, field, `${field} is required`);
    return;
  }
  validateFreeString(value, field, errors);
  if (errors[field]) return;
  if (!value.startsWith('/')) {
    addError(errors, field, `${field} must be an absolute path on the host`);
  }
}

function validateEnum(
  value: string | undefined,
  field: string,
  allowed: readonly string[],
  errors: ValidationErrors,
  required = false,
): void {
  if (value === undefined || value === '') {
    if (required) addError(errors, field, `${field} is required`);
    return;
  }
  if (!allowed.includes(value)) {
    addError(errors, field, `${field} must be one of ${allowed.join('|')}`);
  }
}

function validatePosition(position: number | undefined, field: string, errors: ValidationErrors): void {
  if (position !== undefined && position < 0) {
    addError(errors, field, `${field} must be >= 0`);
  }
}

const HDD_IFACES = ['ide', 'scsi', 'sata', 'nvme'] as const;
const CDROM_IFACES = ['ide', 'scsi', 'sata'] as const;
const SUBTYPES = ['buslogic', 'lsi-spi', 'lsi-sas'] as const;
const NET_TYPES = ['shared', 'bridged', 'host_only'] as const;
const ADAPTER_TYPES = ['virtio', 'e1000', 'rtl'] as const;
const SOCKET_MODES = ['server', 'client'] as const;

function validateHddAdd(hdd: VmDeviceAddRequest['hdd'], errors: ValidationErrors): void {
  if (!hdd) {
    addError(errors, 'hdd', 'a hdd object is required for type hdd');
    return;
  }
  const hasSize = (hdd.size_mb ?? 0) > 0;
  const hasImage = Boolean(hdd.image);
  if (hasSize === hasImage) {
    addError(errors, hasImage ? 'hdd.image' : 'hdd.size_mb', 'exactly one of size_mb / image is required');
  }
  if (hasImage) {
    // Attaching an existing image: geometry is recovered from the image.
    if (hasSize) addError(errors, 'hdd.size_mb', 'size_mb is not allowed with image');
    if (hdd.disk_type) addError(errors, 'hdd.disk_type', 'disk_type is not allowed with image');
    if (hdd.split) addError(errors, 'hdd.split', 'split is not allowed with image');
    if (hdd.alloc_policy) addError(errors, 'hdd.alloc_policy', 'alloc_policy is not allowed with image');
    validatePath(hdd.image, 'hdd.image', errors, true);
  } else if (hasSize) {
    validateEnum(hdd.disk_type, 'hdd.disk_type', ['expand', 'plain'], errors);
    validateEnum(hdd.alloc_policy, 'hdd.alloc_policy', ['prealloc', 'sparse'], errors);
  }
  validateEnum(hdd.iface, 'hdd.iface', HDD_IFACES, errors);
  validateEnum(hdd.subtype, 'hdd.subtype', SUBTYPES, errors);
  validatePosition(hdd.position, 'hdd.position', errors);
}

function validateCdromAdd(cdrom: VmDeviceAddRequest['cdrom'], errors: ValidationErrors): void {
  if (!cdrom) {
    addError(errors, 'cdrom', 'a cdrom object is required for type cdrom');
    return;
  }
  validatePath(cdrom.image, 'cdrom.image', errors, true);
  validateEnum(cdrom.iface, 'cdrom.iface', CDROM_IFACES, errors);
  validateEnum(cdrom.subtype, 'cdrom.subtype', SUBTYPES, errors);
  validatePosition(cdrom.position, 'cdrom.position', errors);
}

function validateMac(mac: string | undefined, field: string, errors: ValidationErrors): void {
  if (mac === undefined || mac === '') return;
  if (mac !== 'auto' && !MAC_PATTERN.test(mac)) {
    addError(errors, field, `${field} must be auto or a MAC address`);
  }
}

function validateNetAdd(net: VmDeviceAddRequest['net'], errors: ValidationErrors): void {
  if (!net) {
    addError(errors, 'net', 'a net object is required for type net');
    return;
  }
  validateEnum(net.net_type, 'net.net_type', NET_TYPES, errors, true);
  validateEnum(net.adapter_type, 'net.adapter_type', ADAPTER_TYPES, errors);
  validateMac(net.mac, 'net.mac', errors);
  validateFreeString(net.iface, 'net.iface', errors);
}

function validateSerialOutputSocket(
  serial: { output?: string; socket?: string; socket_mode?: string } | undefined,
  errors: ValidationErrors,
): void {
  if (!serial) {
    addError(errors, 'serial', 'a serial object is required for type serial');
    return;
  }
  const hasOutput = Boolean(serial.output);
  const hasSocket = Boolean(serial.socket);
  if (hasOutput === hasSocket) {
    addError(errors, hasSocket ? 'serial.socket' : 'serial.output', 'exactly one of output / socket is required');
  }
  if (hasOutput) {
    validatePath(serial.output, 'serial.output', errors, true);
    if (serial.socket_mode) {
      addError(errors, 'serial.socket_mode', 'socket_mode is only allowed with socket');
    }
  } else if (hasSocket) {
    validateFreeString(serial.socket, 'serial.socket', errors);
    validateEnum(serial.socket_mode, 'serial.socket_mode', SOCKET_MODES, errors);
  }
}

function validateSoundAdd(sound: VmDeviceAddRequest['sound'], errors: ValidationErrors): void {
  if (!sound) {
    addError(errors, 'sound', 'a sound object is required for type sound');
    return;
  }
  validateFreeString(sound.output, 'sound.output', errors);
  validateFreeString(sound.input, 'sound.input', errors);
}

/**
 * Mirrors `VmDeviceAddRequest.Validate()`. Returns a field → message map;
 * an empty object means the request is valid.
 */
export function validateAddRequest(request: VmDeviceAddRequest): ValidationErrors {
  const errors: ValidationErrors = {};

  switch (request.type) {
    case 'hdd':
      validateHddAdd(request.hdd, errors);
      break;
    case 'cdrom':
      validateCdromAdd(request.cdrom, errors);
      break;
    case 'net':
      validateNetAdd(request.net, errors);
      break;
    case 'serial':
      validateSerialOutputSocket(request.serial, errors);
      break;
    case 'sound':
      validateSoundAdd(request.sound, errors);
      break;
    case 'usb':
      break; // singleton, no body object
    default:
      addError(errors, 'type', `type must be one of ${VM_DEVICE_TYPES.join('|')}`);
      return errors;
  }

  // Only the sub-object matching `type` may be set (unknown extras → error).
  const setObjects = (['hdd', 'cdrom', 'net', 'serial', 'sound'] as const).filter(
    (key) => request[key] !== undefined,
  );
  if (setObjects.length > 1 || (setObjects.length === 1 && setObjects[0] !== request.type)) {
    addError(errors, 'type', `only the ${request.type} object may be set for type ${request.type}`);
  }

  return errors;
}

// ── add-device form ─────────────────────────────────────────────────────────

/** Raw form values for the add-device form (all inputs are strings). */
export interface AddDeviceFormState {
  type: VmDeviceType;
  /** hdd, as MB */
  size_mb: string;
  /** hdd / cdrom — absolute path on the Parallels host */
  image: string;
  disk_type: string;
  /** hdd / cdrom bus */
  iface: string;
  net_type: string;
  mac: string;
  adapter_type: string;
  /** net bridge name */
  net_iface: string;
  socket: string;
  socket_mode: string;
  serial_output: string;
  sound_output: string;
  sound_input: string;
}

export function emptyAddDeviceFormState(): AddDeviceFormState {
  return {
    type: 'hdd',
    size_mb: '',
    image: '',
    disk_type: '',
    iface: '',
    net_type: '',
    mac: '',
    adapter_type: '',
    net_iface: '',
    socket: '',
    socket_mode: '',
    serial_output: '',
    sound_output: '',
    sound_input: '',
  };
}

function trimmed(value: string): string | undefined {
  const v = value.trim();
  return v === '' ? undefined : v;
}

/**
 * Assemble the POST body from raw form values: only the sub-object matching
 * `type` is set, empty fields are dropped. The result is still run through
 * `validateAddRequest` — this function does not second-guess the user.
 */
export function buildAddRequest(form: AddDeviceFormState): VmDeviceAddRequest {
  const type = form.type;
  const request: VmDeviceAddRequest = { type };

  if (type === 'hdd') {
    const size = Number(form.size_mb);
    const sizeMb = form.size_mb.trim() !== '' && Number.isFinite(size) && size > 0 ? size : undefined;
    const image = trimmed(form.image);
    request.hdd = {
      size_mb: sizeMb,
      image,
      disk_type: (trimmed(form.disk_type) as VmDeviceHddAdd['disk_type']) || undefined,
      iface: (trimmed(form.iface) as VmDeviceHddAdd['iface']) || undefined,
    };
  } else if (type === 'cdrom') {
    request.cdrom = {
      image: trimmed(form.image) ?? '',
      iface: (trimmed(form.iface) as VmDeviceCdromAdd['iface']) || undefined,
    };
  } else if (type === 'net') {
    request.net = {
      net_type: (trimmed(form.net_type) as VmDeviceNetAdd['net_type']) ?? '',
      mac: trimmed(form.mac),
      adapter_type: (trimmed(form.adapter_type) as VmDeviceNetAdd['adapter_type']) || undefined,
      iface: trimmed(form.net_iface),
    };
  } else if (type === 'serial') {
    request.serial = {
      socket: trimmed(form.socket),
      socket_mode: (trimmed(form.socket_mode) as VmDeviceSerialAdd['socket_mode']) || undefined,
      output: trimmed(form.serial_output),
    };
  } else if (type === 'sound') {
    request.sound = {
      output: trimmed(form.sound_output),
      input: trimmed(form.sound_input),
    };
  }
  // usb: singleton, no body object.

  return request;
}

/** sound and usb are singletons: adding them when one exists is a no-op. */
export function isDeviceTypeAddable(type: VmDeviceType, existingTypes: string[]): boolean {
  return isSingletonDeviceType(type) ? !existingTypes.includes(type) : true;
}

// ── edit-device form ────────────────────────────────────────────────────────

/** Types whose configuration is PATCHable beyond `enabled`. */
export function isDeviceTypeEditable(type: string): boolean {
  return ['hdd', 'net', 'serial', 'sound'].includes(type);
}

/** Raw form values for the edit-device form (all inputs are strings). */
export interface EditDeviceFormState {
  size_mb: string;
  no_fs_resize: boolean;
  online_compact: boolean;
  net_type: string;
  mac: string;
  adapter_type: string;
  net_iface: string;
  socket: string;
  socket_mode: string;
  output: string;
}

/** Only fields the user actually changed are sent; the server merges them. */
export function buildPatchRequest(
  device: VmDevice,
  form: EditDeviceFormState,
  original: EditDeviceFormState,
): VmDevicePatchRequest {
  const request: VmDevicePatchRequest = {};

  if (device.type === 'hdd') {
    const hdd: NonNullable<VmDevicePatchRequest['hdd']> = {};
    if (form.size_mb.trim() !== '' && form.size_mb !== original.size_mb) {
      const size = Number(form.size_mb);
      if (Number.isFinite(size) && size > 0) hdd.size_mb = size;
    }
    if (form.no_fs_resize) hdd.no_fs_resize = true;
    if (form.online_compact !== original.online_compact) hdd.online_compact = form.online_compact;
    request.hdd = hdd;
  } else if (device.type === 'net') {
    const net: NonNullable<VmDevicePatchRequest['net']> = {};
    const netType = trimmed(form.net_type);
    const mac = trimmed(form.mac);
    const adapterType = trimmed(form.adapter_type);
    const iface = trimmed(form.net_iface);
    if (netType && netType !== (device.net_type ?? '')) net.net_type = netType as VmDeviceNetType;
    if (mac && mac !== (device.mac ?? '')) net.mac = mac;
    if (adapterType && adapterType !== (device.adapter_type ?? '')) {
      net.adapter_type = adapterType as VmDeviceAdapterType;
    }
    if (iface) net.iface = iface; // bridge name is not echoed back by prlctl
    request.net = net;
  } else if (device.type === 'serial') {
    const serial: NonNullable<VmDevicePatchRequest['serial']> = {};
    const socket = trimmed(form.socket);
    const output = trimmed(form.output);
    if (socket && socket !== (device.socket ?? '')) {
      serial.socket = socket;
      const mode = trimmed(form.socket_mode) as VmDeviceSocketMode | undefined;
      if (mode && mode !== (device.socket_mode ?? '')) serial.socket_mode = mode;
    } else if (output && output !== (device.output ?? '')) {
      serial.output = output;
    }
    request.serial = serial;
  } else if (device.type === 'sound') {
    const sound: NonNullable<VmDevicePatchRequest['sound']> = {};
    const output = trimmed(form.output);
    // The input source is not echoed back by prlctl, so it is left untouched.
    if (output && output !== (device.output ?? '')) sound.output = output;
    request.sound = sound;
  }

  return request;
}

/** Seed the edit form from the device's current values. */
export function editFormStateFromDevice(device: VmDevice): EditDeviceFormState {
  return {
    size_mb: device.size_mb ? String(device.size_mb) : '',
    no_fs_resize: false,
    online_compact: Boolean(device.online_compact),
    net_type: device.net_type ?? '',
    mac: device.mac ?? '',
    adapter_type: device.adapter_type ?? '',
    net_iface: '',
    socket: device.socket ?? '',
    socket_mode: device.socket_mode ?? '',
    output: device.output ?? '',
  };
}

/** Mirrors `VmDevicePatchRequest.Validate()`: at least one populated field. */
export function validatePatchRequest(request: VmDevicePatchRequest): ValidationErrors {
  const errors: ValidationErrors = {};
  let fields = 0;

  if (request.enabled !== undefined) fields += 1;

  if (request.hdd) {
    fields += 1;
    const { size_mb, no_fs_resize, online_compact } = request.hdd;
    if (size_mb === undefined && no_fs_resize === undefined && online_compact === undefined) {
      addError(errors, 'hdd', 'hdd patch is empty');
    }
    if (size_mb !== undefined && size_mb <= 0) {
      addError(errors, 'hdd.size_mb', 'size_mb must be > 0');
    }
  }

  if (request.net) {
    fields += 1;
    const { net_type, iface, mac, adapter_type } = request.net;
    if (!net_type && !iface && !mac && !adapter_type) {
      addError(errors, 'net', 'net patch is empty');
    }
    validateEnum(net_type, 'net.net_type', NET_TYPES, errors);
    validateEnum(adapter_type, 'net.adapter_type', ADAPTER_TYPES, errors);
    validateMac(mac, 'net.mac', errors);
    validateFreeString(iface, 'net.iface', errors);
  }

  if (request.serial) {
    fields += 1;
    validateSerialOutputSocket(request.serial, errors);
  }

  if (request.sound) {
    fields += 1;
    if (!request.sound.output && !request.sound.input) {
      addError(errors, 'sound', 'sound patch is empty');
    }
    validateFreeString(request.sound.output, 'sound.output', errors);
    validateFreeString(request.sound.input, 'sound.input', errors);
  }

  if (fields === 0) {
    addError(errors, 'body', 'at least one field is required');
  }
  return errors;
}

// ── error mapping ───────────────────────────────────────────────────────────

export interface DeviceUiError {
  message: string;
  statusCode?: number;
  slug?: VmDeviceErrorSlug;
  /** stack[0].description — snapshot names, image path, stderr text. */
  detail?: string;
}

interface ApiErrorLike {
  message?: string;
  statusCode?: number;
  details?: unknown;
}

function readDeviceError(error: unknown): { apiError: ApiErrorLike; body?: VmDeviceApiErrorResponse } {
  const apiError = (typeof error === 'object' && error !== null ? error : {}) as ApiErrorLike;
  const details = apiError.details as VmDeviceApiErrorResponse | undefined;
  // The api client keeps the raw body in `details` and sometimes mirrors the
  // error object itself as the body.
  const body = details && (details.stack || details.message || details.code !== undefined)
    ? details
    : (apiError as VmDeviceApiErrorResponse);
  return { apiError, body };
}

/** Flatten an unknown-thrown error into the display fields the devices UI needs. */
export function mapDeviceError(error: unknown): DeviceUiError {
  const { apiError, body } = readDeviceError(error);
  const stack = Array.isArray(body?.stack) ? body.stack : [];
  const slug = stack.map((entry) => entry?.error).find((value): value is string =>
    Boolean(value && KNOWN_ERROR_SLUGS.includes(value)),
  );
  const detail = stack.map((entry) => entry?.description).find((value) => Boolean(value));
  const message =
    apiError.message ||
    body?.message ||
    'The device operation failed';
  return {
    message,
    statusCode: typeof apiError.statusCode === 'number' ? apiError.statusCode : undefined,
    slug: slug as VmDeviceErrorSlug | undefined,
    detail,
  };
}

/**
 * Capability detection: this is the first `/v2` route family in the UI, so an
 * old service build answers the device routes with a bare 404 (the service
 * itself never registered them), while a current build only 404s *with* the
 * `not_found` slug from the devices service.
 */
export function isUnsupportedDevicesApi(error: unknown): boolean {
  const { apiError, body } = readDeviceError(error);
  if (apiError.statusCode !== 404) return false;
  const stack = Array.isArray(body?.stack) ? body.stack : [];
  return !stack.some((entry) => Boolean(entry?.error && KNOWN_ERROR_SLUGS.includes(entry.error)));
}

/** Human copy per slug; falls back to the backend message. */
export function describeDeviceError(error: unknown): string {  const ui = mapDeviceError(error);
  switch (ui.slug) {
    case 'snapshot_in_use':
      return ui.detail
        ? `A snapshot references this disk (${ui.detail}). The virtual machine configuration was not changed.`
        : 'A snapshot references this disk. The virtual machine configuration was not changed.';
    case 'vm_running':
      return 'The virtual machine must be stopped to change this device. The configuration was not changed.';
    case 'restart_required':
      return 'The virtual machine must be restarted before this device can be connected or disconnected.';
    case 'image_in_use':
      return 'That disk image is already attached to another virtual machine on this host.';
    case 'already_exists':
      return 'This virtual machine already has a device of that type.';
    case 'not_found':
      return ui.message || 'The virtual machine or device was not found.';
    case 'invalid_image':
    case 'invalid_request':
    case 'prlctl_failed':
    default:
      return ui.detail ? `${ui.message} (${ui.detail})` : ui.message;
  }
}

// ── mutation results ────────────────────────────────────────────────────────

export type DeviceAction = 'enable' | 'disable' | 'connect' | 'disconnect' | 'add' | 'update' | 'remove';

export interface MutationUiResult {
  tone: 'success' | 'warning';
  text: string;
  /** prlctl's own notices, including the restart notice (F10). */
  warnings: string[];
}

/**
 * Flatten a mutation response for the tab banner. `requires_restart` only
 * ever comes from prlctl's own notice; never inferred from silence.
 */
export function describeMutationResult(
  action: DeviceAction,
  deviceName: string,
  response: VmDeviceMutationResponse,
): MutationUiResult {
  const labels: Record<DeviceAction, string> = {
    enable: `${deviceName} enabled`,
    disable: `${deviceName} disabled`,
    connect: `${deviceName} connected`,
    disconnect: `${deviceName} disconnected`,
    add: response.device?.name
      ? `Device ${response.device.name} added`
      : 'Device added',
    update: `${deviceName} updated`,
    remove: response.removed
      ? response.removed.image && !response.removed.image_deleted
        ? `Device ${deviceName} detached — image kept at ${response.removed.image}`
        : `Device ${deviceName} removed`
      : `Device ${deviceName} removed`,
  };
  const restartNote = response.requires_restart
    ? ' Changes take effect after the virtual machine restarts.'
    : '';
  return {
    tone: response.requires_restart ? 'warning' : 'success',
    text: labels[action] + restartNote,
    warnings: response.warnings ?? [],
  };
}
