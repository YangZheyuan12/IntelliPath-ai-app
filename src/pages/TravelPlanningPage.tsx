import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { TravelPlanRequest, TravelProposal, TravelProposalSet, WeatherContext } from '@/domain/contracts';
import { PageHeader } from '@/components/layout/PageHeader';
import { TravelProposalCard } from '@/components/travel';
import { newId } from '@/services/idService';
import { travelNegotiationService } from '@/store/bootstrap';
import { useContextStore } from '@/store/useContextStore';
import type { TravelMode } from '@/services/travel';

const MODES: Array<{ value: TravelMode; label: string }> = [
  { value: 'walk', label: '步行' },
  { value: 'bike', label: '骑行' },
  { value: 'bus', label: '公交' },
  { value: 'drive', label: '驾车' },
];

function toDateTimeInput(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDateTimeInput(value: string): number {
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : Date.now() + 90 * 60_000;
}

function createRequest(input: {
  origin: string;
  destination: string;
  arriveBefore: number;
  allowedModes: TravelMode[];
  maxCost: string;
  weather: WeatherContext['condition'];
  companionRequired: boolean;
  bufferMin: number;
}): TravelPlanRequest {
  const producedAt = Date.now();
  const requestId = newId('travel_request');
  const parsedMaxCost = Number(input.maxCost);
  return {
    meta: {
      contractVersion: '1.1.0',
      requestId,
      correlationId: requestId,
      producedAt,
      producer: 'C',
    },
    userId: 'demo-user',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai',
    taskId: 'demo-task',
    origin: { label: input.origin || '当前位置', resolution: 'raw_text' },
    destination: { label: input.destination || '任务地点', resolution: 'raw_text' },
    arriveBefore: input.arriveBefore,
    allowedModes: input.allowedModes,
    maxCost: input.maxCost === '' || !Number.isFinite(parsedMaxCost) ? undefined : Math.max(0, parsedMaxCost),
    currency: 'CNY',
    weather: {
      condition: input.weather,
      temperatureC: 21,
      precipitationProbability: input.weather === 'rain' ? 0.8 : input.weather === 'cloudy' ? 0.35 : 0.05,
      observedAt: producedAt,
      expiresAt: producedAt + 60 * 60_000,
    },
    companionRequired: input.companionRequired,
    constraints: { bufferMin: input.bufferMin },
  };
}

function formatTime(timestamp: number): string {
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(timestamp);
}

export function TravelPlanningPage() {
  const navigate = useNavigate();
  const setTravelProposals = useContextStore((state) => state.setTravelProposals);
  const setConfirmedTravel = useContextStore((state) => state.setConfirmedTravel);
  const confirmedTravel = useContextStore((state) => state.confirmedTravel);
  const [origin, setOrigin] = useState('宿舍');
  const [destination, setDestination] = useState('图书馆');
  const [arriveBefore, setArriveBefore] = useState(() => toDateTimeInput(Date.now() + 90 * 60_000));
  const [allowedModes, setAllowedModes] = useState<TravelMode[]>(['walk', 'bike', 'bus', 'drive']);
  const [maxCost, setMaxCost] = useState('10');
  const [weather, setWeather] = useState<WeatherContext['condition']>('rain');
  const [companionRequired, setCompanionRequired] = useState(false);
  const [bufferMin, setBufferMin] = useState('5');
  const [proposalSet, setProposalSet] = useState<TravelProposalSet | null>(null);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [message, setMessage] = useState('修改条件后点击“重新计算”，确认前不会写入时间轴。');
  const [loading, setLoading] = useState(false);
  const initialCalculation = useRef(false);

  const selectedProposal = useMemo(
    () => proposalSet?.proposals.find((proposal) => proposal.id === selectedId) ?? proposalSet?.proposals[0],
    [proposalSet, selectedId],
  );

  const calculate = async () => {
    if (allowedModes.length === 0) {
      setMessage('至少选择一种出行方式。');
      return;
    }
    setLoading(true);
    const request = createRequest({
      origin,
      destination,
      arriveBefore: fromDateTimeInput(arriveBefore),
      allowedModes,
      maxCost,
      weather,
      companionRequired,
      bufferMin: Math.max(0, Number(bufferMin) || 0),
    });
    const result = await travelNegotiationService.calculate(request);
    setLoading(false);
    if (!result.ok) {
      setMessage(result.error.message);
      return;
    }
    setProposalSet(result.data);
    setTravelProposals(result.data.proposals);
    setSelectedId(result.data.recommendedProposalId);
    setMessage(result.data.proposals.length === 0
      ? '当前约束下没有可行方案，请提高预算或放宽时间。'
      : `已生成 ${result.data.proposals.length} 个候选方案，版本 ${result.data.revision}。`);
  };

  useEffect(() => {
    if (initialCalculation.current) return;
    initialCalculation.current = true;
    void calculate();
  }, []);

  const confirm = async (proposal: TravelProposal) => {
    if (!proposalSet) return;
    const result = await travelNegotiationService.confirmProposal({
      meta: {
        contractVersion: '1.1.0',
        requestId: newId('travel_confirm'),
        correlationId: proposal.requestId,
        producedAt: Date.now(),
        producer: 'C',
        idempotencyKey: newId('idem'),
      },
      userId: 'demo-user',
      proposalId: proposal.id,
      proposalSetRevision: proposalSet.revision,
      expectedRevision: proposal.revision,
    });
    if (!result.ok) {
      setMessage(result.error.message);
      return;
    }
    setConfirmedTravel(result.data);
    setTravelProposals((proposalSet.proposals).map((item) => item.id === result.data.id ? result.data : item));
    setProposalSet({ ...proposalSet, proposals: proposalSet.proposals.map((item) => item.id === result.data.id ? result.data : item) });
    setMessage('已确认，并将该出行约束交给 B 排程；本阶段不会直接改动正式时间轴。');
  };

  return (
    <div className="min-h-full bg-app">
      <PageHeader title="出行方案协定" subtitle="候选方案 → 修改条件 → 重新计算 → 确认" onBack={() => navigate('/planning')} />
      <div className="space-y-3 px-5 py-4">
        <section className="rounded-card border border-line bg-surface p-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-caption text-ink-muted">出发地<input value={origin} onChange={(event) => setOrigin(event.target.value)} className="mt-1 w-full rounded-xl border border-line bg-surface-sunken px-3 py-2 text-body text-ink" /></label>
            <label className="text-caption text-ink-muted">目的地<input value={destination} onChange={(event) => setDestination(event.target.value)} className="mt-1 w-full rounded-xl border border-line bg-surface-sunken px-3 py-2 text-body text-ink" /></label>
          </div>
          <label className="mt-3 block text-caption text-ink-muted">最晚到达<input type="datetime-local" value={arriveBefore} onChange={(event) => setArriveBefore(event.target.value)} className="mt-1 w-full rounded-xl border border-line bg-surface-sunken px-3 py-2 text-body text-ink" /></label>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <label className="text-caption text-ink-muted">预算（CNY）<input inputMode="decimal" value={maxCost} onChange={(event) => setMaxCost(event.target.value)} className="mt-1 w-full rounded-xl border border-line bg-surface-sunken px-3 py-2 text-body text-ink" placeholder="不限制" /></label>
            <label className="text-caption text-ink-muted">天气<select value={weather} onChange={(event) => setWeather(event.target.value as WeatherContext['condition'])} className="mt-1 w-full rounded-xl border border-line bg-surface-sunken px-3 py-2 text-body text-ink"><option value="clear">晴</option><option value="cloudy">多云</option><option value="rain">下雨</option><option value="snow">下雪</option></select></label>
          </div>
          <label className="mt-3 block text-caption text-ink-muted">路程缓冲（分钟）<input inputMode="numeric" value={bufferMin} onChange={(event) => setBufferMin(event.target.value)} className="mt-1 w-full rounded-xl border border-line bg-surface-sunken px-3 py-2 text-body text-ink" /></label>
          <div className="mt-3 text-caption text-ink-muted">允许方式</div>
          <div className="mt-1 flex flex-wrap gap-2">{MODES.map((mode) => <label key={mode.value} className="rounded-pill border border-line bg-surface-sunken px-3 py-1.5 text-caption text-ink"><input type="checkbox" className="mr-1" checked={allowedModes.includes(mode.value)} onChange={(event) => setAllowedModes((current) => event.target.checked ? [...current, mode.value] : current.filter((item) => item !== mode.value))} />{mode.label}</label>)}</div>
          <label className="mt-3 block text-caption text-ink-muted"><input type="checkbox" className="mr-1" checked={companionRequired} onChange={(event) => setCompanionRequired(event.target.checked)} />需要同行 / 携带物品</label>
          <button type="button" onClick={() => void calculate()} disabled={loading} className="press mt-4 w-full rounded-card bg-accent py-3 text-body font-medium text-accent-fg disabled:opacity-50">{loading ? '计算中…' : '重新计算候选方案'}</button>
        </section>

        <p className="px-1 text-caption text-ink-muted">{message}</p>
        {confirmedTravel && <div className="rounded-card border border-accent/40 bg-accent/10 px-4 py-3 text-caption text-ink">已协定：{confirmedTravel.mode}，{formatTime(confirmedTravel.departAt)} 出发，{formatTime(confirmedTravel.arriveAt)} 到达。</div>}
        <div className="space-y-2">{proposalSet?.proposals.map((proposal) => <TravelProposalCard key={proposal.id} proposal={proposal} selected={proposal.id === selectedProposal?.id} onSelect={() => setSelectedId(proposal.id)} onConfirm={() => void confirm(proposal)} />)}</div>
      </div>
    </div>
  );
}
