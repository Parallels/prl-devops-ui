import { useCallback, useEffect, useMemo, useState } from 'react';
import { EmptyState, IconButton, Pill, Table } from '@prl/ui-kit';
import type { Column } from '@prl/ui-kit';
import { devopsService } from '@/services/devops';
import { useSession } from '@/contexts/SessionContext';
import { useSystemSettings } from '@/contexts/SystemSettingsContext';
import type { VirtualMachine } from '@/interfaces/VirtualMachine';
import type { VmDevice, VmDeviceList } from '@/interfaces/VmDevice';
import {
  describeDeviceError,
  deviceSummary,
  isUnsupportedDevicesApi,
} from '../devices/devicesLogic';

// ── Claims ────────────────────────────────────────────────────────────────────
// Host routes gate reads with LIST_VM; the orchestrator mirrors them with the
// broad system LIST/UPDATE claims (controllers/machines_devices_v2.go,
// controllers/orchestrator_devices_v2.go). No *_OWN variants exist for
// devices, so none are listed here.

export const DEVICE_CLAIMS = {
  read: ['LIST_VM', 'LIST'],
  update: ['UPDATE_VM', 'UPDATE'],
} as const;

// ── Columns ───────────────────────────────────────────────────────────────────

const deviceColumns: Column<VmDevice>[] = [
  {
    id: 'name',
    header: 'Device',
    accessor: 'name',
    sortable: true,
    width: 110,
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
  const canRead = hasAnyClaim([...DEVICE_CLAIMS.read]);

  const [deviceList, setDeviceList] = useState<VmDeviceList | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unsupported, setUnsupported] = useState(false);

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
    <div className="relative flex flex-col gap-3 h-full">
      {/* Error banner */}
      {error && (
        <p className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-400">
          {error}
        </p>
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

      <Table<VmDevice>
        columns={deviceColumns}
        data={devices}
        color={themeColor}
        rowKey={(row) => row.name}
        variant="flat"
        noBorders
        stickyHeader
        fullHeight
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
    </div>
  );
}
