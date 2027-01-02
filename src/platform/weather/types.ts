import type { LocationRef, WeatherContext } from '@/domain/contracts';

export interface WeatherGateway {
  getCurrent(location: LocationRef, at: number): Promise<WeatherContext>;
}
