/**
 * DTOs for the v2 device management API of prl-devops-service
 * (src/models/vm_device.go on the service side).
 *
 * Requests and responses both use the *request spellings* (`host_only`,
 * `adapter_type`, `expand`); the service maps them to/from prlctl's read-back
 * spellings. Device names (`hdd1`, `net0`, `usb`, ...) are recycled by prlctl
 * after a delete, so identity-sensitive UI also shows `image` / `mac`.
 */

/** Device types creatable through POST /v2/.../devices. */
export type VmDeviceType = 'hdd' | 'cdrom' | 'net' | 'serial' | 'sound' | 'usb';

/**
 * Type of a device coming back from the read path. `fdd` is readable
 * (legacy v1 Hardware) but not creatable through v2.
 */
export type VmDeviceReadType = VmDeviceType | 'fdd';

export type VmDeviceHddDiskType = 'expand' | 'plain';
export type VmDeviceAllocPolicy = 'prealloc' | 'sparse';
export type VmDeviceHddIface = 'ide' | 'scsi' | 'sata' | 'nvme';
export type VmDeviceCdromIface = 'ide' | 'scsi' | 'sata';
export type VmDeviceSubtype = 'buslogic' | 'lsi-spi' | 'lsi-sas';
export type VmDeviceNetType = 'shared' | 'bridged' | 'host_only';
export type VmDeviceAdapterType = 'virtio' | 'e1000' | 'rtl';
export type VmDeviceSocketMode = 'server' | 'client';
export type VmDeviceRemoveImageMode = 'detach' | 'destroy' | 'destroy_force';
export type VmDeviceOperation = 'add' | 'set' | 'remove' | 'connect' | 'disconnect';

/**
 * Error slugs carried by the v2 devices API. The shared error DTO has no
 * string-code field, so the slug travels in `stack[0].error`, the human text
 * in `message` and extra data (snapshot names, image path, stderr) in
 * `stack[0].description`.
 */
export type VmDeviceErrorSlug =
  | 'invalid_request'
  | 'prlctl_failed'
  | 'restart_required'
  | 'vm_running'
  | 'snapshot_in_use'
  | 'image_in_use'
  | 'already_exists'
  | 'not_found'
  | 'invalid_image';

/** One normalised device (GET /devices, GET /devices/{name}, mutation `device`). */
export interface VmDevice {
  name: string;
  /** `VmDeviceReadType` in practice; kept wide so unknown future types do not break rendering. */
  type: string;
  enabled: boolean;
  /** hdd, cdrom, fdd */
  port?: string;
  /** hdd, cdrom, fdd — path on the Parallels *host*, not the operator machine */
  image?: string;
  /** hdd: expand | plain */
  disk_type?: string;
  /** hdd */
  size_mb?: number;
  /** hdd */
  online_compact?: boolean;
  /** net: shared | bridged | host_only */
  net_type?: string;
  /** net */
  mac?: string;
  /** net (read back from prlctl's `card`) */
  adapter_type?: string;
  /** serial, sound */
  output?: string;
  /** sound */
  input?: string;
  /** serial */
  socket?: string;
  /** serial: server | client */
  socket_mode?: string;
  /** hdd (only when pending), cdrom, serial, fdd */
  state?: string;
}

/** Body of GET /v2/machines/{id}/devices. */
export interface VmDeviceList {
  devices: VmDevice[];
  boot_order?: string;
  vm_state?: string;
}

/** DELETE echo of what disappeared. */
export interface RemovedDevice {
  name: string;
  type: string;
  image?: string;
  image_deleted: boolean;
}

/** Body of POST / PATCH / DELETE / connect / disconnect. */
export interface VmDeviceMutationResponse {
  /** `VmDeviceOperation` in practice. */
  operation: string;
  vm_id: string;
  vm_state: string;
  /** null on remove */
  device?: VmDevice | null;
  /** remove only */
  removed?: RemovedDevice;
  /** actual boot order *after* the operation */
  boot_order?: string;
  /** only ever set from prlctl's own restart notice */
  requires_restart: boolean;
  warnings?: string[];
}

// ── requests ────────────────────────────────────────────────────────────────

/** Exactly one of `size_mb` / `image`; with `image`, geometry fields are forbidden. */
export interface VmDeviceHddAdd {
  size_mb?: number;
  image?: string;
  disk_type?: VmDeviceHddDiskType;
  split?: boolean;
  iface?: VmDeviceHddIface;
  position?: number;
  subtype?: VmDeviceSubtype;
  online_compact?: boolean;
  alloc_policy?: VmDeviceAllocPolicy;
}

/** `image` is required; extensions: .iso .cue .ccd .dmg. */
export interface VmDeviceCdromAdd {
  image: string;
  iface?: VmDeviceCdromIface;
  position?: number;
  subtype?: VmDeviceSubtype;
}

/** `net_type` is required; `mac` is `auto` or a MAC address. */
export interface VmDeviceNetAdd {
  net_type: VmDeviceNetType;
  iface?: string;
  mac?: string;
  adapter_type?: VmDeviceAdapterType;
}

/** Exactly one of `output` / `socket`; `socket_mode` only with `socket`. */
export interface VmDeviceSerialAdd {
  output?: string;
  socket?: string;
  socket_mode?: VmDeviceSocketMode;
}

export interface VmDeviceSoundAdd {
  output?: string;
  input?: string;
}

/**
 * POST body: `type` selects the one sub-object that may be set; `usb` has
 * none (singleton; identity is the literal `usb`).
 */
export interface VmDeviceAddRequest {
  type: VmDeviceType;
  hdd?: VmDeviceHddAdd;
  cdrom?: VmDeviceCdromAdd;
  net?: VmDeviceNetAdd;
  serial?: VmDeviceSerialAdd;
  sound?: VmDeviceSoundAdd;
}

/** `size_mb` is grow-only and needs the VM stopped. */
export interface VmDeviceHddPatch {
  size_mb?: number;
  no_fs_resize?: boolean;
  online_compact?: boolean;
}

export interface VmDeviceNetPatch {
  net_type?: VmDeviceNetType;
  iface?: string;
  mac?: string;
  adapter_type?: VmDeviceAdapterType;
}

/** Exactly one of `output` / `socket`. */
export interface VmDeviceSerialPatch {
  output?: string;
  socket?: string;
  socket_mode?: VmDeviceSocketMode;
}

export interface VmDeviceSoundPatch {
  output?: string;
  input?: string;
}

/**
 * PATCH body: `enabled` for any type, plus the partial sub-object matching
 * the device named in the path (the service rejects a mismatched sub-object).
 */
export interface VmDevicePatchRequest {
  enabled?: boolean;
  hdd?: VmDeviceHddPatch;
  net?: VmDeviceNetPatch;
  serial?: VmDeviceSerialPatch;
  sound?: VmDeviceSoundPatch;
}

/** DELETE query. `image` is hdd-only; `destroy_force` requires `confirm === name`. */
export interface VmDeviceRemoveQuery {
  image?: VmDeviceRemoveImageMode;
  confirm?: string;
}

// ── error response ──────────────────────────────────────────────────────────

/** One entry of the error stack; only the fields the devices API fills in. */
export interface VmDeviceApiErrorStack {
  error?: string;
  description?: string;
}

/**
 * `models.ApiErrorResponse` as produced by the v2 devices handlers.
 * The shared UI `ApiErrorResponse` does not model `stack`, so device errors
 * are decoded with this shape.
 */
export interface VmDeviceApiErrorResponse {
  message?: string;
  /** HTTP status */
  code?: number;
  stack?: VmDeviceApiErrorStack[];
}
