import type { LocationRef, TravelPlanRequest, TravelProposal, WeatherContext } from '@/domain/contracts';

export type TravelMode = TravelPlanRequest['allowedModes'][number];

interface ModeProfile {
  speedKmh: number;
  overheadMin: number;
  baseCost: number;
  costPerKm: number;
  reliability: number;
}

const MODE_PROFILES: Record<TravelMode, ModeProfile> = {
  walk: { speedKmh: 4.8, overheadMin: 0, baseCost: 0, costPerKm: 0, reliability: 0.96 },
  bike: { speedKmh: 14, overheadMin: 3, baseCost: 1, costPerKm: 0.4, reliability: 0.9 },
  bus: { speedKmh: 20, overheadMin: 8, baseCost: 2, costPerKm: 0.15, reliability: 0.84 },
  drive: { speedKmh: 28, overheadMin: 5, baseCost: 5, costPerKm: 1.2, reliability: 0.8 },
};

function hashText(text: string): number {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

function validCoordinate(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value);
}

/** 有坐标时用 Haversine；规划演示没有地理编码时使用稳定的本地模拟距离。 */
export function estimateDistanceMeters(origin: LocationRef, destination: LocationRef): number {
  if (
    validCoordinate(origin.latitude)
    && validCoordinate(origin.longitude)
    && validCoordinate(destination.latitude)
    && validCoordinate(destination.longitude)
  ) {
    const earthRadius = 6_371_000;
    const toRadians = (value: number) => value * Math.PI / 180;
    const latitudeDelta = toRadians(destination.latitude - origin.latitude);
    const longitudeDelta = toRadians(destination.longitude - origin.longitude);
    const a = Math.sin(latitudeDelta / 2) ** 2
      + Math.cos(toRadians(origin.latitude))
      * Math.cos(toRadians(destination.latitude))
      * Math.sin(longitudeDelta / 2) ** 2;
    return Math.max(100, Math.round(earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))));
  }

  const seed = hashText(`${origin.label}|${destination.label}`);
  return 900 + (seed % 7_000);
}

export function estimateWeatherRisk(mode: TravelMode, weather?: WeatherContext): TravelProposal['weatherRisk'] {
  if (!weather) return 'low';
  const precipitation = weather.precipitationProbability ?? 0;
  if (weather.condition === 'snow') return mode === 'bus' ? 'medium' : 'high';
  if (weather.condition === 'rain' || precipitation >= 0.65) {
    if (mode === 'walk' || mode === 'bike') return 'high';
    if (mode === 'drive') return 'medium';
    return 'low';
  }
  if (precipitation >= 0.35 && (mode === 'walk' || mode === 'bike')) return 'medium';
  return 'low';
}

const riskPenalty: Record<TravelProposal['weatherRisk'], number> = { low: 0, medium: 0.12, high: 0.28 };

export function buildTravelProposal(input: {
  request: TravelPlanRequest;
  mode: TravelMode;
  revision: number;
  id: string;
  distanceMeters?: number;
}): TravelProposal {
  const { request, mode, revision, id } = input;
  const profile = MODE_PROFILES[mode];
  const distanceMeters = input.distanceMeters ?? estimateDistanceMeters(request.origin, request.destination);
  const bufferMin = Math.max(0, request.constraints?.bufferMin ?? 0);
  const durationMin = Math.max(1, Math.ceil(distanceMeters / 1_000 / profile.speedKmh * 60 + profile.overheadMin + bufferMin));
  const estimatedCost = Number((profile.baseCost + distanceMeters / 1_000 * profile.costPerKm).toFixed(1));
  const departAt = request.arriveBefore - durationMin * 60_000;
  const weatherRisk = estimateWeatherRisk(mode, request.weather);
  const reasons: string[] = [];

  if (estimatedCost === 0) reasons.push('无需额外交通费用');
  else if (request.maxCost !== undefined && estimatedCost <= request.maxCost) reasons.push(`费用 ${estimatedCost.toFixed(1)} ${request.currency ?? 'CNY'}，在预算内`);
  else reasons.push(`预计费用 ${estimatedCost.toFixed(1)} ${request.currency ?? 'CNY'}`);
  if (weatherRisk === 'high') reasons.push('天气会明显增加途中风险');
  else if (weatherRisk === 'medium') reasons.push('天气有一定影响，请预留缓冲');
  else reasons.push('天气对该方式影响较小');
  if (request.companionRequired && (mode === 'bus' || mode === 'drive')) reasons.push('适合同行或携带物品');
  if (mode === 'walk' || mode === 'bike') reasons.push('短距离更灵活');
  if (bufferMin > 0) reasons.push(`已加入 ${bufferMin} 分钟路程缓冲`);

  const reliability = Math.max(0.35, Math.min(0.99, profile.reliability - riskPenalty[weatherRisk]));
  return {
    id,
    userId: request.userId,
    requestId: request.meta.requestId,
    taskId: request.taskId,
    revision,
    mode,
    departAt,
    arriveAt: request.arriveBefore,
    durationMin,
    estimatedCost,
    distanceMeters,
    weatherRisk,
    reliability,
    reasons,
    status: 'proposed',
  };
}

export function scoreTravelProposal(proposal: TravelProposal, request: TravelPlanRequest): number {
  const durationScore = Math.min(1, proposal.durationMin / 120);
  const budgetScore = request.maxCost === undefined
    ? Math.min(1, (proposal.estimatedCost ?? 0) / 20)
    : Math.min(1, (proposal.estimatedCost ?? 0) / Math.max(1, request.maxCost));
  return durationScore * 0.42 + budgetScore * 0.2 + riskPenalty[proposal.weatherRisk] * 0.9 - proposal.reliability * 0.3;
}

export function getModeProfile(mode: TravelMode): Readonly<ModeProfile> {
  return MODE_PROFILES[mode];
}
