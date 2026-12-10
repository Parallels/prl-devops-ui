/**
 * Inline "add device" panel for the Devices tab (InlinePanel pattern from
 * SnapshotsTab).
 *
 * Image / socket / output fields are paths on the Parallels *host*, not on
 * the operator machine, so they are plain text inputs with hints — never
 * file pickers. Validation mirrors the service (see devicesLogic); the
 * server stays authoritative.
 */
import { useMemo, useState } from 'react';
import { Button, FormField, InlinePanel, Input, Select } from '@prl/ui-kit';
import type { ThemeColor } from '@prl/ui-kit';
import type { VmDeviceAddRequest, VmDeviceType } from '@/interfaces/VmDevice';
import {
  validateAddRequest,
  VM_DEVICE_TYPES,
  type ValidationErrors,
} from './devicesLogic';
import {
  buildAddRequest,
  emptyAddDeviceFormState,
  isDeviceTypeAddable,
  type AddDeviceFormState,
} from './deviceForms';

export interface AddDeviceFormProps {
  /** Types already present on the VM — hides sound/usb (singletons). */
  existingTypes: string[];
  themeColor: ThemeColor;
  submitting: boolean;
  /** Returns true on success (panel then closes via onClose). */
  onSubmit: (request: VmDeviceAddRequest) => Promise<boolean>;
  onClose: () => void;
}

const TYPE_LABELS: Record<VmDeviceType, string> = {
  hdd: 'Hard disk',
  cdrom: 'CD/DVD drive',
  net: 'Network adapter',
  serial: 'Serial port',
  sound: 'Sound card',
  usb: 'USB controller',
};

// Form keys that map to a differently-named validator error field.
const ERROR_FIELD_ALIAS: Partial<Record<keyof AddDeviceFormState, string>> = {
  net_iface: 'iface',
  serial_output: 'output',
  sound_output: 'output',
  sound_input: 'input',
};

export function AddDeviceForm({
  existingTypes,
  themeColor,
  submitting,
  onSubmit,
  onClose,
}: AddDeviceFormProps) {
  const [form, setForm] = useState<AddDeviceFormState>(emptyAddDeviceFormState);
  const [errors, setErrors] = useState<ValidationErrors>({});

  const set = <K extends keyof AddDeviceFormState>(key: K, value: AddDeviceFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    // Clear the field error the user is fixing (errors are namespaced
    // `<type>.<field>` by the validators, and a few form keys are aliased).
    const name = ERROR_FIELD_ALIAS[key] ?? key;
    setErrors((prev) => {
      const isFor = (k: string) => k === key || k.endsWith(`.${key}`) || k === name || k.endsWith(`.${name}`);
      if (!Object.keys(prev).some(isFor)) return prev;
      const next: ValidationErrors = {};
      for (const k of Object.keys(prev)) {
        if (!isFor(k)) next[k] = prev[k];
      }
      return next;
    });
  };

  const errorFor = (field: keyof AddDeviceFormState): string | undefined => {
    const name = ERROR_FIELD_ALIAS[field] ?? field;
    return errors[field] ?? errors[`${form.type}.${name}`];
  };

  const addableTypes = useMemo(
    () => VM_DEVICE_TYPES.filter((t) => isDeviceTypeAddable(t, existingTypes)),
    [existingTypes],
  );

  const handleSubmit = async () => {
    const request = buildAddRequest(form);
    const validation = validateAddRequest(request);
    setErrors(validation);
    if (Object.keys(validation).length > 0) return;
    if (await onSubmit(request)) onClose();
  };

  return (
    <InlinePanel
      isOpen
      anchor="center"
      showBackdrop
      title="Add Device"
      icon="Add"
      size="md"
      loading={submitting}
      loadingLabel="Adding device…"
      onClose={onClose}
      actions={
        <>
          <Button size="sm" variant="outline" color="slate" disabled={submitting} onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="solid"
            color={themeColor}
            loading={submitting}
            onClick={() => void handleSubmit()}
          >
            Add device
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Device type" required error={errors.type} className="col-span-2">
          <Select
            value={form.type}
            onChange={(e) => set('type', e.target.value as VmDeviceType)}
            disabled={submitting}
          >
            {addableTypes.map((t) => (
              <option key={t} value={t}>{TYPE_LABELS[t]}</option>
            ))}
          </Select>
        </FormField>

        {form.type === 'hdd' && (
          <>
            <FormField
              label="Size (MB)"
              error={errorFor('size_mb')}
              hint="New empty disk — or attach an existing image instead"
            >
              <Input
                type="number"
                min={1}
                value={form.size_mb}
                onChange={(e) => set('size_mb', e.target.value)}
                placeholder="e.g. 40960"
                disabled={submitting}
              />
            </FormField>
            <FormField label="Disk type" error={errorFor('disk_type')}>
              <Select
                value={form.disk_type}
                onChange={(e) => set('disk_type', e.target.value)}
                disabled={submitting}
              >
                <option value="">Default (expand)</option>
                <option value="expand">Expandable</option>
                <option value="plain">Plain</option>
              </Select>
            </FormField>
          </>
        )}

        {(form.type === 'hdd' || form.type === 'cdrom') && (
          <>
            <FormField
              label="Image path on host"
              required={form.type === 'cdrom'}
              error={errorFor('image')}
              hint="Absolute path on the Parallels host"
              className="col-span-2"
            >
              <Input
                value={form.image}
                onChange={(e) => set('image', e.target.value)}
                placeholder={
                  form.type === 'cdrom' ? '/Users/shared/disk.iso' : '/Users/shared/VMs/disk.hdd'
                }
                disabled={submitting}
              />
            </FormField>
            <FormField label="Bus" error={errorFor('iface')}>
              <Select
                value={form.iface}
                onChange={(e) => set('iface', e.target.value)}
                disabled={submitting}
              >
                <option value="">Default</option>
                <option value="ide">IDE</option>
                <option value="scsi">SCSI</option>
                <option value="sata">SATA</option>
                {form.type === 'hdd' && <option value="nvme">NVMe</option>}
              </Select>
            </FormField>
          </>
        )}

        {form.type === 'net' && (
          <>
            <FormField label="Network type" required error={errorFor('net_type')}>
              <Select
                value={form.net_type}
                onChange={(e) => set('net_type', e.target.value)}
                disabled={submitting}
              >
                <option value="">Select…</option>
                <option value="shared">Shared</option>
                <option value="bridged">Bridged</option>
                <option value="host_only">Host-only</option>
              </Select>
            </FormField>
            <FormField label="MAC address" error={errorFor('mac')} hint="Leave empty to auto-assign">
              <Input
                value={form.mac}
                onChange={(e) => set('mac', e.target.value)}
                placeholder="00:1C:42:00:00:01"
                disabled={submitting}
              />
            </FormField>
            <FormField label="Adapter" error={errorFor('adapter_type')}>
              <Select
                value={form.adapter_type}
                onChange={(e) => set('adapter_type', e.target.value)}
                disabled={submitting}
              >
                <option value="">Default (virtio)</option>
                <option value="virtio">Virtio</option>
                <option value="e1000">Intel E1000</option>
                <option value="rtl">Realtek RTL8139</option>
              </Select>
            </FormField>
            <FormField label="Bridge interface" error={errorFor('net_iface')} hint="Bridged networks only">
              <Input
                value={form.net_iface}
                onChange={(e) => set('net_iface', e.target.value)}
                placeholder="en0"
                disabled={submitting}
              />
            </FormField>
          </>
        )}

        {form.type === 'serial' && (
          <>
            <FormField
              label="Socket path"
              error={errorFor('socket')}
              hint="Socket served to the guest"
              className="col-span-2"
            >
              <Input
                value={form.socket}
                onChange={(e) => set('socket', e.target.value)}
                placeholder="/tmp/com1.sock"
                disabled={submitting}
              />
            </FormField>
            <FormField label="Socket mode" error={errorFor('socket_mode')}>
              <Select
                value={form.socket_mode}
                onChange={(e) => set('socket_mode', e.target.value)}
                disabled={submitting}
              >
                <option value="">Default (server)</option>
                <option value="server">Server</option>
                <option value="client">Client</option>
              </Select>
            </FormField>
            <FormField
              label="Output file (instead of socket)"
              error={errorFor('serial_output')}
              hint="Absolute host path; mutually exclusive with socket"
            >
              <Input
                value={form.serial_output}
                onChange={(e) => set('serial_output', e.target.value)}
                placeholder="/var/log/serial.log"
                disabled={submitting}
              />
            </FormField>
          </>
        )}

        {form.type === 'sound' && (
          <>
            <FormField label="Output" error={errorFor('sound_output')} hint="e.g. coreaudio">
              <Input
                value={form.sound_output}
                onChange={(e) => set('sound_output', e.target.value)}
                placeholder="coreaudio"
                disabled={submitting}
              />
            </FormField>
            <FormField label="Input" error={errorFor('sound_input')} hint="e.g. coreaudio">
              <Input
                value={form.sound_input}
                onChange={(e) => set('sound_input', e.target.value)}
                placeholder="coreaudio"
                disabled={submitting}
              />
            </FormField>
          </>
        )}

        {form.type === 'usb' && (
          <p className="col-span-2 text-xs text-neutral-500 dark:text-neutral-400">
            The USB controller is a singleton — it will be added with the host defaults.
          </p>
        )}
      </div>
    </InlinePanel>
  );
}
