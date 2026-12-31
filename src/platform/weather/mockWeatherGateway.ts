import type { LocationRef, WeatherContext } from '@/domain/contracts';
import type { WeatherGateway } from './types';

/** 本地演示用天气源；接真实天气服务时只替换这个适配器。 */
export class MockWeatherGateway implements WeatherGateway {
  async getCurrent(location: LocationRef, at: number): Promise<WeatherContext> {
    const seed = [...location.label].reduce((total, character) => total + character.charCodeAt(0), 0);
    const conditions: WeatherContext['condition'][] = ['clear', 'cloudy', 'rain'];
    const condition = conditions[seed % conditions.length];
    return {
      condition,
      temperatureC: 18 + (seed % 9),
      precipitationProbability: condition === 'rain' ? 0.78 : condition === 'cloudy' ? 0.35 : 0.05,
      observedAt: at,
      expiresAt: at + 60 * 60_000,
    };
  }
}
