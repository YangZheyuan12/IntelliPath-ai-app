import type { LocationRef, TravelProposal } from '@/domain/contracts';
import { buildTravelProposal, type TravelMode } from '@/services/travel/travelMath';
import type { RouteGateway } from './types';

/** 只负责把地点转换成一组路线估算；预算、天气和协商仍由 TravelPlanner 处理。 */
export class MockRouteGateway implements RouteGateway {
  async getRoutes(input: {
    taskId: string;
    origin: LocationRef;
    destination: LocationRef;
    departAt: number;
  }): Promise<TravelProposal[]> {
    const modes: TravelMode[] = ['walk', 'bike', 'bus', 'drive'];
    const request = {
      meta: {
        contractVersion: '1.1.0' as const,
        requestId: `route_${input.taskId}`,
        correlationId: `route_${input.taskId}`,
        producedAt: input.departAt,
        producer: 'C' as const,
      },
      userId: 'route-preview',
      timeZone: 'Asia/Shanghai' as const,
      taskId: input.taskId,
      origin: input.origin,
      destination: input.destination,
      arriveBefore: input.departAt + 60 * 60_000,
      allowedModes: modes,
      companionRequired: false,
    };
    return modes.map((mode, index) => buildTravelProposal({
      request,
      mode,
      revision: 1,
      id: `route_${input.taskId}_${mode}_${index}`,
    }));
  }
}
