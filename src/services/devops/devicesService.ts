import { apiService } from '../api';
import { authService } from '../authService';
import { AnalyticsEvent } from '../analytics/events';
import { trackOperation } from '../analytics/trackEvent';
import type { AnalyticsEventName, VmDeviceKind } from '../analytics/events';
import type {
  VmDevice,
  VmDeviceAddRequest,
  VmDeviceList,
  VmDeviceMutationResponse,
  VmDevicePatchRequest,
  VmDeviceRemoveQuery,
} from '@/interfaces/VmDevice';
import { deviceTypeFromName } from '@/pages/Vms/devices/devicesLogic';

/**
 * VM device management via the devops service **v2** API.
 *
 * This is the UI's first v2 consumer: host mode uses
 * `/api/v2/machines/{id}/devices`, orchestrator mode the mirrored
 * `/api/v2/orchestrator/machines/{id}/devices` family (claims: LIST_VM /
 * UPDATE_VM on the host, LIST_CLAIM / UPDATE_CLAIM on the orchestrator).
 *
 * Older service builds do not register these routes; callers can detect that
 * with `isUnsupportedDevicesApi` from devicesLogic on a failed list call.
 */
class DevicesService {
  private baseUrl(vmId: string, isOrchestrator: boolean): string {
    const id = encodeURIComponent(vmId);
    return isOrchestrator
      ? `/api/v2/orchestrator/machines/${id}/devices`
      : `/api/v2/machines/${id}/devices`;
  }

  private resolveHost(hostname?: string): string {
    const targetHost = hostname || authService.currentHostname;
    if (!targetHost) throw new Error('No hostname provided and no active session found');
    return targetHost;
  }

  private deviceKind(name: string): VmDeviceKind {
    return deviceTypeFromName(name) as VmDeviceKind;
  }

  private removeQuery(query: VmDeviceRemoveQuery): string {
    const params = new URLSearchParams();
    if (query.image) params.set('image', query.image);
    if (query.confirm) params.set('confirm', query.confirm);
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  }

  /** Full list body: devices + boot_order + vm_state. */
  async listDevices(
    hostname: string | undefined,
    vmId: string,
    isOrchestrator = false,
  ): Promise<VmDeviceList> {
    const targetHost = this.resolveHost(hostname);
    const response = await apiService.get<VmDeviceList>(
      targetHost,
      this.baseUrl(vmId, isOrchestrator),
      { errorPrefix: 'Failed to get devices' },
    );
    return response ?? { devices: [] };
  }

  async getDevice(
    hostname: string | undefined,
    vmId: string,
    name: string,
    isOrchestrator = false,
  ): Promise<VmDevice> {
    const targetHost = this.resolveHost(hostname);
    return apiService.get<VmDevice>(
      targetHost,
      `${this.baseUrl(vmId, isOrchestrator)}/${encodeURIComponent(name)}`,
      { errorPrefix: `Failed to get device ${name}` },
    );
  }

  /** POST returns 201 and the assigned device (prlctl assigns the name). */
  async addDevice(
    hostname: string | undefined,
    vmId: string,
    request: VmDeviceAddRequest,
    isOrchestrator = false,
  ): Promise<VmDeviceMutationResponse> {
    const targetHost = this.resolveHost(hostname);
    return trackOperation(
      AnalyticsEvent.VM_DEVICE_ADDED,
      AnalyticsEvent.VM_DEVICE_ADD_FAILED,
      { device_type: request.type },
      () => apiService.post<VmDeviceMutationResponse>(
        targetHost,
        this.baseUrl(vmId, isOrchestrator),
        request,
        { errorPrefix: 'Failed to add device' },
      ),
    );
  }

  /** PATCH mutates the device named in the path; `enabled` works for every type. */
  async patchDevice(
    hostname: string | undefined,
    vmId: string,
    name: string,
    request: VmDevicePatchRequest,
    isOrchestrator = false,
  ): Promise<VmDeviceMutationResponse> {
    const targetHost = this.resolveHost(hostname);
    return trackOperation(
      AnalyticsEvent.VM_DEVICE_UPDATED,
      AnalyticsEvent.VM_DEVICE_UPDATE_FAILED,
      { device_type: this.deviceKind(name) },
      () => apiService.patch<VmDeviceMutationResponse>(
        targetHost,
        `${this.baseUrl(vmId, isOrchestrator)}/${encodeURIComponent(name)}`,
        request,
        { errorPrefix: `Failed to update device ${name}` },
      ),
    );
  }

  /**
   * DELETE returns 200 with the mutation body (not 204). `image` modes are
   * hdd-only; `destroy_force` requires `confirm` equal to the device name.
   */
  async removeDevice(
    hostname: string | undefined,
    vmId: string,
    name: string,
    query: VmDeviceRemoveQuery = {},
    isOrchestrator = false,
  ): Promise<VmDeviceMutationResponse> {
    const targetHost = this.resolveHost(hostname);
    const endpoint = `${this.baseUrl(vmId, isOrchestrator)}/${encodeURIComponent(name)}${this.removeQuery(query)}`;
    return trackOperation(
      AnalyticsEvent.VM_DEVICE_REMOVED,
      AnalyticsEvent.VM_DEVICE_REMOVE_FAILED,
      { device_type: this.deviceKind(name), image_mode: query.image ?? 'detach' },
      () => apiService.delete<VmDeviceMutationResponse>(targetHost, endpoint, {
        errorPrefix: `Failed to remove device ${name}`,
      }),
    );
  }

  async connectDevice(
    hostname: string | undefined,
    vmId: string,
    name: string,
    isOrchestrator = false,
  ): Promise<VmDeviceMutationResponse> {
    return this.toggleConnectivity(hostname, vmId, name, true, isOrchestrator);
  }

  async disconnectDevice(
    hostname: string | undefined,
    vmId: string,
    name: string,
    isOrchestrator = false,
  ): Promise<VmDeviceMutationResponse> {
    return this.toggleConnectivity(hostname, vmId, name, false, isOrchestrator);
  }

  private toggleConnectivity(
    hostname: string | undefined,
    vmId: string,
    name: string,
    connect: boolean,
    isOrchestrator: boolean,
  ): Promise<VmDeviceMutationResponse> {
    const targetHost = this.resolveHost(hostname);
    const successEvent: AnalyticsEventName = connect
      ? AnalyticsEvent.VM_DEVICE_CONNECTED
      : AnalyticsEvent.VM_DEVICE_DISCONNECTED;
    const failureEvent: AnalyticsEventName = connect
      ? AnalyticsEvent.VM_DEVICE_CONNECT_FAILED
      : AnalyticsEvent.VM_DEVICE_DISCONNECT_FAILED;
    return trackOperation(
      successEvent,
      failureEvent,
      { device_type: this.deviceKind(name) },
      () => apiService.post<VmDeviceMutationResponse>(
        targetHost,
        `${this.baseUrl(vmId, isOrchestrator)}/${encodeURIComponent(name)}/${connect ? 'connect' : 'disconnect'}`,
        undefined,
        { errorPrefix: `Failed to ${connect ? 'connect' : 'disconnect'} device ${name}` },
      ),
    );
  }
}

export const devicesService = new DevicesService();
export default devicesService;
