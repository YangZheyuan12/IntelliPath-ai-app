import { useNavigate } from 'react-router-dom';
import { contextSnapshotFixture } from '@/domain/contracts/__fixtures__';
import type { ContextSnapshot, WeatherContext } from '@/domain/contracts';
import { Icon } from '@/components/ui/Icon';
import { useContextStore } from '@/store/useContextStore';

const WEATHER_LABELS: Record<WeatherContext['condition'], string> = {
  clear: '晴朗',
  cloudy: '多云',
  rain: '下雨',
  snow: '下雪',
  unknown: '未知',
};

function permissionLabel(snapshot: ContextSnapshot): string {
  const pending = Object.values(snapshot.permissions).filter((value) => value !== 'granted').length;
  return pending === 0 ? '权限正常' : `${pending} 项权限待确认`;
}

export function ContextOverviewCard({ compact = false, showActions = true }: { compact?: boolean; showActions?: boolean }) {
  const navigate = useNavigate();
  const snapshot = useContextStore((state) => state.snapshot) ?? contextSnapshotFixture;
  const weather = snapshot.weather?.condition ?? 'unknown';
  const location = snapshot.currentLocation?.label ?? '尚未定位';
  const resourceCount = snapshot.availableResources.filter((resource) => resource.available).length;
  const runtimeLabel = typeof window === 'undefined' ? '原生环境' : 'Web 模拟';

  return (
    <section className="rounded-card border border-accent/30 bg-accent-soft p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-caption font-medium text-accent">环境与执行</p>
          <h2 className="mt-1 text-lead font-semibold text-ink">让计划在合适的时机执行</h2>
          <p className="mt-1 text-caption leading-5 text-ink-muted">地点、天气和设备能力会参与提醒与出行方案。</p>
        </div>
        <span className="rounded-pill bg-surface px-2 py-1 text-caption text-accent">{runtimeLabel}</span>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-1.5 text-center">
        <div className="rounded-card bg-surface/70 px-1 py-2">
          <Icon name="pin" size={16} className="mx-auto text-accent" />
          <p className="mt-1 truncate text-caption font-medium text-ink">{location}</p>
          <p className="mt-0.5 text-[11px] text-ink-faint">当前位置</p>
        </div>
        <div className="rounded-card bg-surface/70 px-1 py-2">
          <Icon name="sun" size={16} className="mx-auto text-accent" />
          <p className="mt-1 text-caption font-medium text-ink">{WEATHER_LABELS[weather]}</p>
          <p className="mt-0.5 text-[11px] text-ink-faint">天气上下文</p>
        </div>
        <div className="rounded-card bg-surface/70 px-1 py-2">
          <Icon name="sync" size={16} className="mx-auto text-accent" />
          <p className="mt-1 text-caption font-medium text-ink">{snapshot.networkAvailable ? '在线' : '离线'}</p>
          <p className="mt-0.5 text-[11px] text-ink-faint">{resourceCount} 项资源可用</p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {[
          ['应用内操作', '可用'],
          ['系统通知', runtimeLabel === 'Web 模拟' ? '浏览器降级' : '可用'],
          ['桌面组件', '仅 Android'],
          ['空间提醒', '仅 Android'],
        ].map(([label, status]) => (
          <span key={label} className="rounded-pill bg-surface/80 px-2 py-1 text-[11px] text-ink-muted">
            {label} · {status}
          </span>
        ))}
      </div>

      {compact && !showActions ? (
        <div className="mt-3 text-caption text-ink-muted">{permissionLabel(snapshot)}</div>
      ) : compact ? (
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-caption text-ink-muted">{permissionLabel(snapshot)}</span>
          <button type="button" className="press rounded-pill bg-surface px-3 py-2 text-caption font-medium text-accent" onClick={() => navigate('/planning/context')}>
            查看执行中心
          </button>
        </div>
      ) : (
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-caption text-ink-muted">{permissionLabel(snapshot)}</span>
          <div className="flex gap-2">
            <button type="button" className="press rounded-pill bg-surface px-3 py-2 text-caption font-medium text-accent" onClick={() => navigate('/planning/context')}>
              查看执行中心
            </button>
            <button type="button" className="press rounded-pill border border-accent/30 px-3 py-2 text-caption font-medium text-accent" onClick={() => navigate('/planning/travel')}>
              协定出行
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
