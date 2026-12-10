import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  ConfirmInlinePanel,
  DeleteConfirmInlinePanel,
  EmptyState,
  FormField,
  IconButton,
  Pill,
  Select,
  Table,
} from '@prl/ui-kit';
import type { Column } from '@prl/ui-kit';
import { devopsService } from '@/services/devops';
import { useSession } from '@/contexts/SessionContext';
import { useSystemSettings } from '@/contexts/SystemSettingsContext';
import { useUserConfig } from '@/contexts/UserConfigContext';
import type { VirtualMachine } from '@/interfaces/VirtualMachine';
import type {
  VmDevice,
  VmDeviceAddRequest,
  VmDeviceList,
  VmDevicePatchRequest,
  VmDeviceRemoveImageMode,
} from '@/interfaces/VmDevice';
import {
  connectivityAction,
  describeDeviceError,
  describeMutationResult,
  deviceSummary,
  isUnsupportedDevicesApi,
  type DeviceAction,
  type MutationUiResult,
} from '../devices/devicesLogic';
import { isDeviceTypeEditable } from '../devices/deviceForms';
import { AddDeviceForm } from '../devices/AddDeviceForm';
import { EditDeviceForm } from '../devices/EditDeviceForm';

// ── Claims ────────────────────────────────────────────────────────────────────
// Host routes gate reads with LIST_VM; the orchestrator mirrors them with the
// broad system LIST/UPDATE claims (controllers/machines_devices_v2.go,
// controllers/orchestrator_devices_v2.go). No *_OWN variants exist for
// devices, so none are listed here.

export const DEVICE_CLAIMS = {
  read: ['LIST_VM', 'LIST'],
  update: ['UPDATE_VM', 'UPDATE'],
} as const;

/** Persisted column visibility for the devices table (see Vms.tsx slugs). */
const SLUG_DEVICE_COLS = 'vms::deviceColumns';

// ── Columns ───────────────────────────────────────────────────────────────────

const baseColumns: Column<VmDevice>[] = [
  {
    id: 'name',
    header: 'Device',
    accessor: 'name',
    sortable: true,
    width: 110,
    hideable: false,
    render: (row) => (
      <span className="font-mono text-xs font-medium text-neutral-800 dark:text-neutral-200">{row.name}</span>
    ),
  },
  {
    id: 'type',
    header: 'Type',
    accessor: 'type',
    sortable: true,
    align: 'center',
    width: 90,
    render: (row) => (
      <Pill size="sm" tone="neutral" variant="soft" className="capitalize">{row.type}</Pill>
    ),
  },
  {
    id: 'status',
    header: 'Status',
    align: 'center',
    width: 140,
    hideable: true,
    defaultHidden: true,
    render: (row) => (
      <span className="inline-flex items-center gap-1">
        {row.enabled ? (
          <Pill size="sm" tone="emerald" variant="soft">Enabled</Pill>
        ) : (
          <Pill size="sm" tone="rose" variant="soft">Disabled</Pill>
        )}
        {row.state && (
          <Pill size="sm" tone={row.state === 'connected' ? 'emerald' : 'amber'} variant="soft">{row.state}</Pill>
        )}
      </span>
    ),
  },
  {
    id: 'details',
    header: 'Details',
    hideable: true,
    defaultHidden: true,
    render: (row) => (
      <span className="block truncate font-mono text-xs text-neutral-500 dark:text-neutral-400" title={deviceSummary(row)}>
        {deviceSummary(row) || '—'}
      </span>
    ),
  },
];

// ── DevicesTab ────────────────────────────────────────────────────────────────

export interface DevicesTabProps {
  vm: VirtualMachine;
  hostname: string;
  isOrchestrator?: boolean;
}

export function DevicesTab({ vm, hostname, isOrchestrator = false }: DevicesTabProps) {
  const { hasAnyClaim } = useSession();
  const { themeColor } = useSystemSettings();
  const { getConfig, setConfig } = useUserConfig();
  const canRead = hasAnyClaim([...DEVICE_CLAIMS.read]);
  const canUpdate = hasAnyClaim([...DEVICE_CLAIMS.update]);

  const columnVisibility = getConfig<Record<string, boolean>>(SLUG_DEVICE_COLS, {});
  const handleColumnVisibilityChange = useCallback(
    (visibility: Record<string, boolean>) => { void setConfig(SLUG_DEVICE_COLS, visibility); },
    [setConfig],
  );

  const [deviceList, setDeviceList] = useState<VmDeviceList | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const [actionLoading, setActionLoading] = useState<Record<string, DeviceAction>>({});
  const [result, setResult] = useState<MutationUiResult | null>(null);
  const [adding, setAdding] = useState(false);
  const [addingBusy, setAddingBusy] = useState(false);
  const [editing, setEditing] = useState<VmDevice | null>(null);
  const [editingBusy, setEditingBusy] = useState(false);
  const [pendingRemove, setPendingRemove] = useState<VmDevice | null>(null);
  const [removeImageMode, setRemoveImageMode] = useState<VmDeviceRemoveImageMode>('detach');
  const [removingBusy, setRemovingBusy] = useState(false);

  const fetchDevices = useCallback(async () => {
    if (!vm.ID || !canRead) return;
    setLoading(true);
    setError(null);
    try {
      const data = await devopsService.devices.listDevices(hostname, vm.ID, isOrchestrator);
      setDeviceList(data);
      setUnsupported(false);
    } catch (e) {
      // Capability detection: a bare 404 means the service predates the v2
      // devices routes; anything else is a real error to surface.
      if (isUnsupportedDevicesApi(e)) {
        setUnsupported(true);
      } else {
        setError(describeDeviceError(e));
      }
    } finally {
      setLoading(false);
    }
  }, [canRead, hostname, vm.ID, isOrchestrator]);

  useEffect(() => { void fetchDevices(); }, [fetchDevices]);

  const devices = useMemo(() => deviceList?.devices ?? [], [deviceList]);
  const bootOrder = deviceList?.boot_order || (vm['Boot order'] as string | undefined);
  const vmState = deviceList?.vm_state || vm.State;

  const runAction = useCallback(async (device: VmDevice, action: 'enable' | 'disable' | 'connect' | 'disconnect') => {
    if (!vm.ID) return;
    setActionLoading((prev) => ({ ...prev, [device.name]: action }));
    setError(null);
    setResult(null);
    try {
      let response;
      if (action === 'enable' || action === 'disable') {
        response = await devopsService.devices.patchDevice(
          hostname, vm.ID, device.name, { enabled: action === 'enable' }, isOrchestrator,
        );
      } else {
        response = action === 'connect'
          ? await devopsService.devices.connectDevice(hostname, vm.ID, device.name, isOrchestrator)
          : await devopsService.devices.disconnectDevice(hostname, vm.ID, device.name, isOrchestrator);
      }
      setResult(describeMutationResult(action, device.name, response));
      await fetchDevices();
    } catch (e) {
      setError(describeDeviceError(e));
    } finally {
      setActionLoading((prev) => { const next = { ...prev }; delete next[device.name]; return next; });
    }
  }, [hostname, vm.ID, isOrchestrator, fetchDevices]);

  const handleUpdate = useCallback(async (device: VmDevice, request: VmDevicePatchRequest): Promise<boolean> => {
    if (!vm.ID) return false;
    setEditingBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await devopsService.devices.patchDevice(hostname, vm.ID, device.name, request, isOrchestrator);
      setResult(describeMutationResult('update', device.name, response));
      await fetchDevices();
      return true;
    } catch (e) {
      setError(describeDeviceError(e));
      return false;
    } finally {
      setEditingBusy(false);
    }
  }, [hostname, vm.ID, isOrchestrator, fetchDevices]);

  const openRemove = useCallback((device: VmDevice) => {
    setPendingRemove(device);
    setRemoveImageMode('detach');
    setError(null);
    setResult(null);
  }, []);

  const handleRemove = useCallback(async () => {
    if (!vm.ID || !pendingRemove) return;
    const isHdd = pendingRemove.type === 'hdd';
    const query = isHdd
      ? {
          image: removeImageMode,
          ...(removeImageMode === 'destroy_force' ? { confirm: pendingRemove.name } : {}),
        }
      : {};
    setRemovingBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await devopsService.devices.removeDevice(hostname, vm.ID, pendingRemove.name, query, isOrchestrator);
      setResult(describeMutationResult('remove', pendingRemove.name, response));
      setPendingRemove(null);
      await fetchDevices();
    } catch (e) {
      setError(describeDeviceError(e));
    } finally {
      setRemovingBusy(false);
    }
  }, [vm.ID, pendingRemove, removeImageMode, hostname, isOrchestrator, fetchDevices]);

  const anyBusy = Object.keys(actionLoading).length > 0;

  const handleAdd = useCallback(async (request: VmDeviceAddRequest): Promise<boolean> => {
    if (!vm.ID) return false;
    setAddingBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await devopsService.devices.addDevice(hostname, vm.ID, request, isOrchestrator);
      setResult(describeMutationResult('add', '', response));
      await fetchDevices();
      return true;
    } catch (e) {
      setError(describeDeviceError(e));
      return false;
    } finally {
      setAddingBusy(false);
    }
  }, [hostname, vm.ID, isOrchestrator, fetchDevices]);

  const columns = useMemo<Column<VmDevice>[]>(() => {
    if (!canUpdate) return baseColumns;
    return [
      ...baseColumns,
      {
        id: 'actions',
        header: '',
        align: 'right',
        width: 160,
        isActionsColumn: true,
        render: (row) => {
          const busyAction = actionLoading[row.name];
          const connectAction = connectivityAction(row);
          return (
            <span className="inline-flex items-center justify-end gap-1">
              {isDeviceTypeEditable(row.type) && (
                <IconButton
                  variant="ghost"
                  color={themeColor}
                  size="sm"
                  icon="Edit"
                  tooltip={`Edit ${row.name}`}
                  disabled={anyBusy || addingBusy || removingBusy}
                  onClick={() => { setEditing(row); setError(null); setResult(null); }}
                />
              )}
              <IconButton
                variant="ghost"
                color={row.enabled ? 'rose' : 'green'}
                size="sm"
                icon={row.enabled ? 'SwitchOff' : 'SwitchOn'}
                tooltip={`${row.enabled ? 'Disable' : 'Enable'} ${row.name}`}
                disabled={anyBusy}
                loading={busyAction === 'enable' || busyAction === 'disable'}
                onClick={() => void runAction(row, row.enabled ? 'disable' : 'enable')}
              />
              {connectAction && (
                <IconButton
                  variant="ghost"
                  color={connectAction === 'connect' ? 'green' : 'rose'}
                  size="sm"
                  icon={connectAction === 'connect' ? 'Link' : 'LinkBroken'}
                  tooltip={`${connectAction === 'connect' ? 'Connect' : 'Disconnect'} ${row.name}`}
                  disabled={anyBusy}
                  loading={busyAction === 'connect' || busyAction === 'disconnect'}
                  onClick={() => void runAction(row, connectAction)}
                />
              )}
              <IconButton
                variant="ghost"
                color="rose"
                size="sm"
                icon="Trash"
                tooltip={`Remove ${row.name}`}
                disabled={anyBusy || addingBusy || editingBusy}
                onClick={() => openRemove(row)}
              />
            </span>
          );
        },
      },
    ];
  }, [canUpdate, actionLoading, anyBusy, runAction, openRemove, addingBusy, editingBusy, removingBusy, themeColor]);

  if (unsupported) {
    return (
      <EmptyState
        icon="Container"
        title="Device management is not available"
        subtitle="This host's devops service does not expose the devices API yet. Update it to manage virtual machine devices."
        disableBorder
        fullWidth
        fullHeight
      />
    );
  }

  return (
    <div className="relative flex flex-col gap-3 h-full pt-2">
      {/* Error banner */}
      {error && (
        <p className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-400">
          {error}
        </p>
      )}

      {/* Mutation result banner (restart notices surface here, per prlctl) */}
      {result && (
        <div className={
          result.tone === 'warning'
            ? 'rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300'
            : 'rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300'
        }>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-medium">{result.text}</p>
              {result.warnings.map((warning, i) => (
                <p key={i}>{warning}</p>
              ))}
            </div>
            <IconButton
              variant="ghost"
              color={themeColor}
              size="sm"
              icon="Close"
              onClick={() => setResult(null)}
              tooltip="Dismiss"
            />
          </div>
        </div>
      )}

      {/* Context row: VM state, boot order and refresh */}
      <div className="flex items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2 min-w-0">
          {vmState && (
            <Pill size="sm" tone="neutral" variant="soft">{vmState}</Pill>
          )}
          {bootOrder && (
            <p className="text-xs text-neutral-400 dark:text-neutral-500 truncate" title={bootOrder}>
              Boot order: <span className="font-mono">{bootOrder}</span>
            </p>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {canUpdate && (
            <Button
              size="sm"
              variant="outline"
              color={themeColor}
              leadingIcon="Add"
              disabled={loading || anyBusy || addingBusy}
              onClick={() => setAdding(true)}
            >
              Add device
            </Button>
          )}
          <IconButton
            variant="ghost"
            color={themeColor}
            size="sm"
            icon="Refresh"
            loading={loading}
            disabled={!canRead || loading}
            onClick={() => void fetchDevices()}
            tooltip="Reload devices"
          />
        </div>
      </div>

      <Table<VmDevice>
        columns={columns}
        data={devices}
        color={themeColor}
        rowKey={(row) => row.name}
        variant="flat"
        noBorders
        stickyHeader
        fullHeight
        showColumnSelector
        columnVisibility={columnVisibility}
        onColumnVisibilityChange={handleColumnVisibilityChange}
        defaultSort={{ columnId: 'name', direction: 'asc' }}
        loading={loading}
        emptyState={
          <EmptyState
            icon="Container"
            title="No devices"
            subtitle={canRead ? 'This virtual machine has no devices to display.' : 'You do not have permission to list devices.'}
            disableBorder
            fullWidth
            fullHeight
          />
        }
      />

      {adding && (
        <AddDeviceForm
          existingTypes={devices.map((d) => d.type)}
          themeColor={themeColor}
          submitting={addingBusy}
          onSubmit={handleAdd}
          onClose={() => setAdding(false)}
        />
      )}

      {editing && (
        <EditDeviceForm
          device={editing}
          themeColor={themeColor}
          submitting={editingBusy}
          onSubmit={(request) => handleUpdate(editing, request)}
          onClose={() => setEditing(null)}
        />
      )}

      {pendingRemove && (() => {
        const isHdd = pendingRemove.type === 'hdd';
        const imageModeSelect = isHdd ? (
          <FormField
            label="Image file"
            hint="Hard disk image files on the host can be kept or deleted"
          >
            <Select
              value={removeImageMode}
              disabled={removingBusy}
              onChange={(e) => setRemoveImageMode(e.target.value as VmDeviceRemoveImageMode)}
            >
              <option value="detach">Keep image file (detach only)</option>
              <option value="destroy">Delete image file</option>
              <option value="destroy_force">Force-delete image file (ignore in-use)</option>
            </Select>
          </FormField>
        ) : null;
        const description = `This will remove ${pendingRemove.name} from ${vm.Name || vm.ID}.`
          + (isHdd && removeImageMode !== 'detach'
            ? ' The image file will be deleted from the host and cannot be recovered.'
            : '');
        const forceDestroy = isHdd && removeImageMode === 'destroy_force';
        return forceDestroy ? (
          <DeleteConfirmInlinePanel
            isOpen
            title={`Remove ${pendingRemove.name}`}
            description={description}
            icon="Trash"
            confirmValue={pendingRemove.name}
            confirmValueLabel="device name"
            confirmLabel={removingBusy ? 'Removing…' : 'Remove device'}
            isConfirmDisabled={removingBusy}
            onClose={() => setPendingRemove(null)}
            onConfirm={() => void handleRemove()}
          >
            {imageModeSelect}
          </DeleteConfirmInlinePanel>
        ) : (
          <ConfirmInlinePanel
            isOpen
            title={`Remove ${pendingRemove.name}`}
            description={description}
            icon="Trash"
            confirmLabel={removingBusy ? 'Removing…' : 'Remove device'}
            confirmColor="danger"
            isConfirmDisabled={removingBusy}
            onClose={() => setPendingRemove(null)}
            onConfirm={() => void handleRemove()}
          >
            {imageModeSelect}
          </ConfirmInlinePanel>
        );
      })()}
    </div>
  );
}
