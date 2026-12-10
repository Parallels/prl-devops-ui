/**
 * Form-state helpers for the device add/edit panels. Split out from
 * devicesLogic so the pure validation/error module stays focused; these
 * functions only assemble request bodies from raw form values.
 */
import type {
  VmDevice,
  VmDeviceAddRequest,
  VmDeviceAdapterType,
  VmDeviceCdromAdd,
  VmDeviceHddAdd,
  VmDeviceNetAdd,
  VmDeviceNetType,
  VmDevicePatchRequest,
  VmDeviceSerialAdd,
  VmDeviceSocketMode,
  VmDeviceType,
} from '@/interfaces/VmDevice';
import { isSingletonDeviceType } from './devicesLogic';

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

