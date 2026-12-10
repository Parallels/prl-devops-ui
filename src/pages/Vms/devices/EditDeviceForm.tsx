/**
 * Inline "edit device" panel for the Devices tab.
 *
 * Only the fields the user actually changed are sent (the service merges a
 * partial PATCH). `enabled` is toggled from the row buttons, not here.
 * Size growth needs the VM stopped — surfaced as a hint; the server rejects
 * it otherwise (`vm_running`).
 */
import { useState } from 'react';
import { Button, FormField, InlinePanel, Input, Select, Toggle } from '@prl/ui-kit';
import type { ThemeColor } from '@prl/ui-kit';
import type { VmDevice, VmDevicePatchRequest } from '@/interfaces/VmDevice';
import { validatePatchRequest, type ValidationErrors } from './devicesLogic';
import {
  buildPatchRequest,
  editFormStateFromDevice,
  type EditDeviceFormState,
} from './deviceForms';

export interface EditDeviceFormProps {
  device: VmDevice;
  themeColor: ThemeColor;
  submitting: boolean;
  /** Returns true on success (panel then closes via onClose). */
  onSubmit: (request: VmDevicePatchRequest) => Promise<boolean>;
  onClose: () => void;
}

// Form keys that map to a differently-named validator error field.
const ERROR_FIELD_ALIAS: Partial<Record<keyof EditDeviceFormState, string>> = {
  net_iface: 'iface',
};

export function EditDeviceForm({
  device,
  themeColor,
  submitting,
  onSubmit,
  onClose,
}: EditDeviceFormProps) {
  const [original] = useState<EditDeviceFormState>(() => editFormStateFromDevice(device));
  const [form, setForm] = useState<EditDeviceFormState>(original);
  const [errors, setErrors] = useState<ValidationErrors>({});

  const set = <K extends keyof EditDeviceFormState>(key: K, value: EditDeviceFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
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

  const errorFor = (field: keyof EditDeviceFormState): string | undefined => {
    const name = ERROR_FIELD_ALIAS[field] ?? field;
    return errors[field] ?? errors[`${device.type}.${name}`];
  };

  const handleSubmit = async () => {
    const request = buildPatchRequest(device, form, original);
    const validation = validatePatchRequest(request);
    if (Object.keys(validation).length === 0 && !patchHasChanges(request)) {
      setErrors({ body: 'Make a change first' });
      return;
    }
    setErrors(validation);
    if (Object.keys(validation).length > 0) return;
    if (await onSubmit(request)) onClose();
  };

  return (
    <InlinePanel
      isOpen
      anchor="center"
      showBackdrop
      title={`Edit ${device.name}`}
      icon="Edit"
      size="md"
      loading={submitting}
      loadingLabel="Saving…"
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
            Save changes
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        {errors.body && (
          <p className="col-span-2 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-400">
            {errors.body}
          </p>
        )}

        {device.type === 'hdd' && (
          <>
            <FormField
              label="New size (MB)"
              error={errorFor('size_mb')}
              hint={`Current ${device.size_mb ? `${device.size_mb} MB` : 'unknown'} — grow only, virtual machine must be stopped`}
            >
              <Input
                type="number"
                min={1}
                value={form.size_mb}
                onChange={(e) => set('size_mb', e.target.value)}
                placeholder="Leave empty to keep"
                disabled={submitting}
              />
            </FormField>
            <div className="flex flex-col justify-center gap-2">
              <Toggle
                label="Do not resize guest filesystem"
                description="Change disk geometry only"
                checked={form.no_fs_resize}
                disabled={submitting}
                onChange={(e) => set('no_fs_resize', e.target.checked)}
              />
              <Toggle
                label="Online compaction"
                checked={form.online_compact}
                disabled={submitting}
                onChange={(e) => set('online_compact', e.target.checked)}
              />
            </div>
          </>
        )}

        {device.type === 'net' && (
          <>
            <FormField label="Network type" error={errorFor('net_type')}>
              <Select
                value={form.net_type}
                onChange={(e) => set('net_type', e.target.value)}
                disabled={submitting}
              >
                <option value="">Keep {device.net_type || 'current'}</option>
                <option value="shared">Shared</option>
                <option value="bridged">Bridged</option>
                <option value="host_only">Host-only</option>
              </Select>
            </FormField>
            <FormField label="MAC address" error={errorFor('mac')}>
              <Input
                value={form.mac}
                onChange={(e) => set('mac', e.target.value)}
                placeholder={device.mac || 'Keep current'}
                disabled={submitting}
              />
            </FormField>
            <FormField label="Adapter" error={errorFor('adapter_type')}>
              <Select
                value={form.adapter_type}
                onChange={(e) => set('adapter_type', e.target.value)}
                disabled={submitting}
              >
                <option value="">Keep {device.adapter_type || 'current'}</option>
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

        {device.type === 'serial' && (
          <>
            <FormField
              label="Socket path"
              error={errorFor('socket')}
              hint="Leave both empty to keep the current setting"
              className="col-span-2"
            >
              <Input
                value={form.socket}
                onChange={(e) => set('socket', e.target.value)}
                placeholder={device.socket || 'Keep current'}
                disabled={submitting}
              />
            </FormField>
            <FormField label="Socket mode" error={errorFor('socket_mode')}>
              <Select
                value={form.socket_mode}
                onChange={(e) => set('socket_mode', e.target.value)}
                disabled={submitting}
              >
                <option value="">Keep {device.socket_mode || 'current'}</option>
                <option value="server">Server</option>
                <option value="client">Client</option>
              </Select>
            </FormField>
            <FormField
              label="Output file (instead of socket)"
              error={errorFor('output')}
              hint="Absolute host path; mutually exclusive with socket"
            >
              <Input
                value={form.output}
                onChange={(e) => set('output', e.target.value)}
                placeholder={device.output || 'Keep current'}
                disabled={submitting}
              />
            </FormField>
          </>
        )}

        {device.type === 'sound' && (
          <FormField label="Output" error={errorFor('output')} hint="e.g. coreaudio">
            <Input
              value={form.output}
              onChange={(e) => set('output', e.target.value)}
              placeholder={device.output || 'Keep current'}
              disabled={submitting}
            />
          </FormField>
        )}
      </div>
    </InlinePanel>
  );
}

function patchHasChanges(request: VmDevicePatchRequest): boolean {
  return (['hdd', 'net', 'serial', 'sound'] as const).some(
    (key) => request[key] !== undefined && Object.keys(request[key] ?? {}).length > 0,
  );
}
