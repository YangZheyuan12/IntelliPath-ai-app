import type { LocationRef, TravelProposal } from '@/domain/contracts';

export interface RouteGateway {
  getRoutes(input: {
    taskId: string;
    origin: LocationRef;
    destination: LocationRef;
    departAt: number;
  }): Promise<TravelProposal[]>;
}
