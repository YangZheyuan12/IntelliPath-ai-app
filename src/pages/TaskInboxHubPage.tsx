import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { TaskCandidateCard } from '@/components/intake';
import { Icon } from '@/components/ui/Icon';
import { Sheet, SheetActionButton } from '@/components/ui/Sheet';
import { useDayStore } from '@/store/useDayStore';
import { useIntakeStore } from '@/store/useIntakeStore';
import { usePlanningStore } from '@/store/usePlanningStore';
import { useUiStore } from '@/store/useUiStore';
import type { TaskCandidate } from '@/domain/contracts';

type InboxTab = 'pending' | 'confirmed' | 'sources';

const sourceRows = [
  { name: '课程群 / 通知', detail: '主动识别 · 每 30 分钟检查', active: true },
  { name: '快递与出行', detail: '位置提醒 · 仅在需要时触发', active: true },
  { name: '截图与剪贴板', detail: '仅在你点击识别时读取', active: false },
];

function chipText(value: string) {
  return (
    <span className="rounded-pill bg-surface-sunken px-2 py-1 text-caption text-ink-muted">
      {value}
    </span>
  );
}

export function TaskInboxHubPage() {
  const navigate = useNavigate();
  const date = useDayStore((state) => state.date);
  const { candidates, loading, error, loadPending, confirm, ignore, updateCandidate } = useIntakeStore();
  const discoverFromText = useIntakeStore((state) => state.discoverFromText);
  const generateFromCandidate = usePlanningStore((state) => state.generateFromCandidate);
  const addManualCandidate = useIntakeStore((state) => state.addManualCandidate);
  const pushToast = useUiStore((state) => state.pushToast);
  const [tab, setTab] = useState<InboxTab>('pending');
  const [manualOpen, setManualOpen] = useState(false);
  const [manualText, setManualText] = useState('');
  const [manualMode, setManualMode] = useState<'task' | 'discover'>('task');
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmedTitles, setConfirmedTitles] = useState<string[]>([]);
  const [editingCandidate, setEditingCandidate] = useState<TaskCandidate | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editDuration, setEditDuration] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editEnvironment, setEditEnvironment] = useState<'indoor' | 'outdoor' | 'either' | ''>('');
  const [editDevice, setEditDevice] = useState<'computer' | 'phone' | 'tablet' | 'none' | ''>('');
  const [editResources, setEditResources] = useState('');
  const [editImportance, setEditImportance] = useState<TaskCandidate['importance']>(3);
  const [editUrgency, setEditUrgency] = useState<TaskCandidate['urgency']>(3);
  const [savingDetails, setSavingDetails] = useState(false);

  useEffect(() => {
    void loadPending();
  }, [loadPending]);

  const pendingCount = candidates.filter((candidate) => candidate.reviewStatus === 'pending').length;
  const candidateSummary = useMemo(() => {
    if (pendingCount === 0) return '暂无待过目事项';
    return `${pendingCount} 个事项等待你确认后进入排程`;
  }, [pendingCount]);

  const handleConfirm = async (id: string) => {
    if (confirming) return;
    setConfirming(true);
    try {
      const candidate = await confirm(id);
      setConfirmedTitles((current) => [candidate.title, ...current]);
      await generateFromCandidate(candidate, date);
      pushToast('已确认并生成排程草案');
      navigate('/planning');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '确认或排程失败', 'error');
      await loadPending();
    } finally {
      setConfirming(false);
    }
  };

  const handleManualAdd = async () => {
    const content = manualText.trim();
    if (!content || adding) return;
    setAdding(true);
    try {
      if (manualMode === 'discover') {
        await discoverFromText(content);
        pushToast('已识别，等你确认后才会进入排程');
      } else {
        await addManualCandidate(content);
        pushToast('已添加任务，请确认后生成排程');
      }
      setTab('pending');
      setManualText('');
      setManualOpen(false);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '处理失败', 'error');
    } finally {
      setAdding(false);
    }
  };

  const openDiscover = () => {
    setManualMode('discover');
    setManualOpen(true);
  };

  const loadDemoCandidate = async () => {
    if (adding) return;
    setAdding(true);
    try {
      await discoverFromText('周五前在图书馆完成小组报告，需要电脑和网络。', { repeatableDemo: true });
      pushToast('已生成一条演示识别结果');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '生成演示事项失败', 'error');
    } finally {
      setAdding(false);
    }
  };

  const openCandidateDetails = (candidate: TaskCandidate) => {
    setEditingCandidate(candidate);
    setEditTitle(candidate.title);
    setEditDescription(candidate.description ?? '');
    setEditDuration(candidate.expectedDurationMin?.toString() ?? '');
    setEditLocation(candidate.location?.label ?? '');
    setEditEnvironment(candidate.conditions.environment ?? '');
    setEditDevice(candidate.conditions.device?.[0] ?? '');
    setEditResources(candidate.resources.map((resource) => resource.label).join(', '));
    setEditImportance(candidate.importance);
    setEditUrgency(candidate.urgency);
  };

  const saveCandidateDetails = async () => {
    if (!editingCandidate) return;
    const title = editTitle.trim();
    if (!title) {
      pushToast('任务标题不能为空', 'error');
      return;
    }
    setSavingDetails(true);
    try {
      const labels = editResources.split(',').map((item) => item.trim()).filter(Boolean);
      const existingByLabel = new Map(editingCandidate.resources.map((resource) => [resource.label, resource]));
      await updateCandidate(editingCandidate.id, {
        title,
        description: editDescription.trim() || undefined,
        expectedDurationMin: editDuration ? Math.max(5, Number(editDuration)) : undefined,
        location: editLocation.trim()
          ? { ...(editingCandidate.location ?? {}), label: editLocation.trim(), resolution: editingCandidate.location?.resolution ?? 'raw_text' }
          : undefined,
        conditions: {
          ...editingCandidate.conditions,
          environment: editEnvironment || 'either',
          device: editDevice ? [editDevice] : undefined,
        },
        resources: labels.map((label) => ({
          type: existingByLabel.get(label)?.type ?? 'custom',
          label,
          required: existingByLabel.get(label)?.required ?? true,
        })),
        importance: editImportance,
        urgency: editUrgency,
      });
      setEditingCandidate(null);
      pushToast('任务详情已保存，版本已更新');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '保存详情失败', 'error');
    } finally {
      setSavingDetails(false);
    }
  };

  return (
    <div className="min-h-full bg-app pb-28">
      <PageHeader
        title="任务"
        subtitle="先过目，再让 AI 把它们放进计划"
        right={
          <button
            type="button"
            className="press inline-flex min-h-tap items-center gap-1 rounded-pill bg-accent-soft px-3 text-caption font-medium text-accent"
            onClick={() => { setManualMode('task'); setManualOpen(true); }}
          >
            <Icon name="plus" size={15} />
            手动添加
          </button>
        }
      />

      <main className="space-y-4 px-5 py-4">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            className="press flex min-h-[82px] flex-col items-start justify-between rounded-card border border-line bg-surface p-3 text-left"
            onClick={openDiscover}
          >
            <Icon name="sparkle" size={20} className="text-accent" />
            <span className="text-body font-medium text-ink">粘贴文字 / 截图识别</span>
          </button>
          <button
            type="button"
            className="press flex min-h-[82px] flex-col items-start justify-between rounded-card border border-line bg-surface p-3 text-left"
            onClick={openDiscover}
          >
            <Icon name="send" size={20} className="text-accent" />
            <span className="text-body font-medium text-ink">从其他应用分享</span>
          </button>
        </div>

        <section className="rounded-card border border-accent/30 bg-accent-soft p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-caption font-medium text-accent">AI 任务发现</p>
              <h2 className="mt-1 text-lead font-semibold text-ink">已开启：课程群、快递通知</h2>
              <p className="mt-1 text-caption text-ink-muted">上次检查：今天 08:40 · 发现结果不会自动进计划</p>
            </div>
            <span className="mt-1 h-2.5 w-2.5 rounded-full bg-accent shadow-glow" aria-label="正在运行" />
          </div>
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-body text-ink-soft">{candidateSummary}</span>
            <button type="button" className="press text-body font-medium text-accent" onClick={() => setTab('sources')}>
              管理来源
            </button>
          </div>
        </section>

        <div className="flex rounded-pill bg-surface-sunken p-1" role="tablist" aria-label="任务收件箱分类">
          {([
            ['pending', `待过目${pendingCount ? ` · ${pendingCount}` : ''}`],
            ['confirmed', '已确认'],
            ['sources', '来源'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              className={`min-h-[38px] flex-1 rounded-pill text-caption transition-colors ${tab === value ? 'bg-surface text-ink shadow-card' : 'text-ink-muted'}`}
              onClick={() => setTab(value)}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'pending' && (
          <section className="space-y-3">
            {loading && <p className="rounded-card bg-surface p-4 text-body text-ink-muted">正在检查来源…</p>}
            {error && <p className="rounded-card bg-heart-soft p-4 text-body text-heart">{error}</p>}
            {!loading && !error && candidates.length === 0 && (
              <div className="rounded-card border border-dashed border-line bg-surface p-5 text-center">
                <p className="text-lead font-medium text-ink">收件箱很干净</p>
                <p className="mt-1 text-body text-ink-muted">你可以粘贴一段文字，让 AI 帮你提取事项。</p>
                <button type="button" className="press mt-4 rounded-pill bg-accent-soft px-4 py-2 text-body font-medium text-accent" disabled={adding || loading} onClick={() => void loadDemoCandidate()}>生成演示识别结果</button>
              </div>
            )}
            {candidates.map((candidate) => (
              <article key={candidate.id} className="rounded-card border border-line bg-surface p-3">
                <TaskCandidateCard
                  candidate={candidate}
                  confirmText={confirming ? '正在排程…' : '确认并排程'}
                  disabled={confirming}
                  onConfirm={() => void handleConfirm(candidate.id)}
                  onIgnore={() => void ignore(candidate.id)}
                  onDetails={() => openCandidateDetails(candidate)}
                />
                <div className="mt-2 flex flex-wrap gap-1.5 px-1">
                  {candidate.location?.label && chipText(`地点 · ${candidate.location.label}`)}
                  {candidate.expectedDurationMin && chipText(`${candidate.expectedDurationMin} 分钟`)}
                  {candidate.resources.slice(0, 2).map((resource) => chipText(`需要 · ${resource.label}`))}
                  {candidate.geofenceReminderRequested && chipText('到达提醒')}
                </div>
              </article>
            ))}
            <button type="button" className="press w-full rounded-card border border-line bg-surface py-3 text-body font-medium text-accent" onClick={() => navigate('/tasks/list')}>
              查看每日任务清单
            </button>
          </section>
        )}

        {tab === 'confirmed' && (
          <section className="space-y-3">
            {confirmedTitles.length === 0 ? (
              <div className="rounded-card border border-dashed border-line bg-surface p-5 text-center">
                <p className="text-lead font-medium text-ink">还没有本次会话确认的事项</p>
                <p className="mt-1 text-body text-ink-muted">确认后，B 模块会根据资源、地点和状态给出排程建议。</p>
              </div>
            ) : (
              confirmedTitles.map((title, index) => (
                <div key={`${title}-${index}`} className="flex items-center gap-3 rounded-card border border-line bg-surface p-4">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-soft text-accent"><Icon name="check" size={16} /></span>
                  <div><p className="text-body font-medium text-ink">{title}</p><p className="text-caption text-ink-muted">等待进入计划候选</p></div>
                </div>
              ))
            )}
            <button type="button" className="press w-full rounded-card bg-accent py-3 text-body font-medium text-accent-fg" onClick={() => navigate('/planning')}>
              去计划里查看排程
            </button>
          </section>
        )}

        {tab === 'sources' && (
          <section className="space-y-2">
            {sourceRows.map((source) => (
              <div key={source.name} className="flex items-center justify-between gap-3 rounded-card border border-line bg-surface p-4">
                <div><p className="text-body font-medium text-ink">{source.name}</p><p className="mt-1 text-caption text-ink-muted">{source.detail}</p></div>
                <span className={`rounded-pill px-2 py-1 text-caption ${source.active ? 'bg-accent-soft text-accent' : 'bg-surface-sunken text-ink-muted'}`}>{source.active ? '已开启' : '按需'}</span>
              </div>
            ))}
            <p className="px-1 pt-2 text-caption leading-5 text-ink-faint">AI 只会先展示识别结果；未经你确认，不会创建任务，也不会改变今天的排程。</p>
          </section>
        )}
      </main>

      <Sheet open={manualOpen} onClose={() => setManualOpen(false)} title={manualMode === 'discover' ? '识别一段文字' : '添加任务'} action={<SheetActionButton disabled={adding || !manualText.trim()} onClick={() => void handleManualAdd()}>{adding ? '保存中…' : manualMode === 'discover' ? '开始识别' : '添加到待过目'}</SheetActionButton>}>
        <div className="space-y-3 pt-4">
          <label className="text-caption font-medium text-ink-muted" htmlFor="manual-task">{manualMode === 'discover' ? '把聊天、通知或备忘录中的文字粘贴进来' : '你想记下什么？'}</label>
          <textarea id="manual-task" autoFocus value={manualText} onChange={(event) => setManualText(event.target.value)} placeholder={manualMode === 'discover' ? '例如：周五前在图书馆完成小组报告，需要电脑和网络。' : '例如：周五前提交实验报告'} className="min-h-[120px] w-full resize-none rounded-card border border-line bg-surface-sunken p-3 text-body text-ink outline-none focus:border-accent" />
          <p className="text-caption leading-5 text-ink-faint">{manualMode === 'discover' ? '识别结果会先进入待过目列表，确认后才会生成排程。' : '先进入待过目列表，可编辑预计时长、优先级和约束，确认后生成排程。'}</p>
        </div>
      </Sheet>

      <Sheet
        open={editingCandidate !== null}
        onClose={() => setEditingCandidate(null)}
        title="任务详情"
        action={<SheetActionButton onClick={() => void saveCandidateDetails()} disabled={savingDetails}>{savingDetails ? '保存中…' : '保存'}</SheetActionButton>}
      >
        {editingCandidate && <div className="space-y-4 pt-4">
          <label className="block text-caption font-medium text-ink-muted">标题<input value={editTitle} onChange={(event) => setEditTitle(event.target.value)} className="mt-1 w-full rounded-card border border-line bg-surface-sunken p-3 text-body text-ink outline-none focus:border-accent" /></label>
          <label className="block text-caption font-medium text-ink-muted">描述<textarea value={editDescription} onChange={(event) => setEditDescription(event.target.value)} className="mt-1 min-h-[84px] w-full resize-none rounded-card border border-line bg-surface-sunken p-3 text-body text-ink outline-none focus:border-accent" /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-caption font-medium text-ink-muted">预计时长（分钟）<input type="number" min="5" value={editDuration} onChange={(event) => setEditDuration(event.target.value)} className="mt-1 w-full rounded-card border border-line bg-surface-sunken p-3 text-body text-ink outline-none focus:border-accent" /></label>
            <label className="text-caption font-medium text-ink-muted">地点<input value={editLocation} onChange={(event) => setEditLocation(event.target.value)} className="mt-1 w-full rounded-card border border-line bg-surface-sunken p-3 text-body text-ink outline-none focus:border-accent" /></label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-caption font-medium text-ink-muted">环境<select value={editEnvironment} onChange={(event) => setEditEnvironment(event.target.value as typeof editEnvironment)} className="mt-1 w-full rounded-card border border-line bg-surface-sunken p-3 text-body text-ink outline-none focus:border-accent"><option value="">未指定</option><option value="indoor">室内</option><option value="outdoor">室外</option><option value="either">均可</option></select></label>
            <label className="text-caption font-medium text-ink-muted">设备<select value={editDevice} onChange={(event) => setEditDevice(event.target.value as typeof editDevice)} className="mt-1 w-full rounded-card border border-line bg-surface-sunken p-3 text-body text-ink outline-none focus:border-accent"><option value="">未指定</option><option value="computer">电脑</option><option value="phone">手机</option><option value="tablet">平板</option><option value="none">无需设备</option></select></label>
          </div>
          <label className="block text-caption font-medium text-ink-muted">所需资源（用逗号分隔）<input value={editResources} onChange={(event) => setEditResources(event.target.value)} placeholder="电脑, 网络, 证件" className="mt-1 w-full rounded-card border border-line bg-surface-sunken p-3 text-body text-ink outline-none focus:border-accent" /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-caption font-medium text-ink-muted">重要程度：{editImportance}<input type="range" min="1" max="5" value={editImportance} onChange={(event) => setEditImportance(Number(event.target.value) as TaskCandidate['importance'])} className="mt-2 w-full accent-[var(--color-accent)]" /></label>
            <label className="text-caption font-medium text-ink-muted">紧急程度：{editUrgency}<input type="range" min="1" max="5" value={editUrgency} onChange={(event) => setEditUrgency(Number(event.target.value) as TaskCandidate['urgency'])} className="mt-2 w-full accent-[var(--color-accent)]" /></label>
          </div>
          <div className="rounded-card bg-surface-sunken p-3 text-caption leading-5 text-ink-muted">识别依据：{editingCandidate.evidence.map((item) => item.excerpt).join('；')}</div>
        </div>}
      </Sheet>
    </div>
  );
}
