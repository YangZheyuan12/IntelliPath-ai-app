import { createSession } from '@/platform/taskSources/discoverySession';
import { useState, useEffect, useMemo, useRef } from 'react';
import { aiService, aiKeyStore, repos } from '@/store/bootstrap';
import type { AiProviderConfig } from '@/domain/types';
import {
  interpret,
  localDrafts,
  redact,
  type Report,
  type IntakePort,
  type Source,
} from '@/services/intake/discovery';
import { empty, type Session } from '@/services/intake/reviewSession';
import type { TaskCandidate } from '@/services/intake/discoveryTypes';
import { upcoming } from '@/platform/taskSources/calendarDiscovery';
import { analyze, endpoint } from '@/platform/intakeAi/discoveryModel';
import './discovery.css';

const sample =
  '今天食堂好挤。请先用电脑修改实验报告，改好后明晚9点前联网提交实验报告。明天19点前去东门驿站取快递。';
const stamp = (n?: number) =>
  n === undefined ? '' : new Date(n + 28800000).toISOString().slice(0, 16);
const fromStamp = (s: string) => (s ? Date.parse(s + ':00+08:00') : undefined);
const labels: Partial<Record<Source['kind'], string>> = {
  manual: '手动记录',
  share_text: '粘贴文字',
  calendar: '本机日历',
  share_image: '截图转录',
};

export function DiscoveryInbox({ userId, planning }: { userId: string; planning?: IntakePort }) {
  return <Inbox key={userId} userId={userId} planning={planning} />;
}

function Inbox({ userId, planning }: { userId: string; planning?: IntakePort }) {
  const session = useMemo(() => createSession(userId), [userId]);
  const [state, set] = useState<Session>(empty);
  const [text, write] = useState('');
  const [sent, setSent] = useState('');
  const [kind, setKind] = useState<Source['kind']>('share_text');
  const [selected, pick] = useState<string[]>([]);
  const [busy, wait] = useState(true);
  const [notice, show] = useState('');
  const [model, configure] = useState<AiProviderConfig | null>(null);
  const [consent, allow] = useState(false);
  const [image, imageSet] = useState('');
  const [fileVersion, clearFile] = useState(0);
  const controller = useRef<AbortController>();
  const rows = state.rows.filter((t) => t.reviewStatus === 'pending');
  const choices = rows.filter((t) => selected.includes(t.id));
  const refresh = async () => {
    set(await session.load());
    pick([]);
  };
  async function run(job: () => Promise<void>) {
    wait(true);
    show('');
    try {
      await job();
    } catch (e) {
      show(e instanceof Error ? e.message : '操作失败，请重试');
    } finally {
      wait(false);
    }
  }
  async function scan() {
    const report = await upcoming(repos.timeSlots, userId, Date.now(), true);
    set(await session.add(report));
    show('已在本机检查未来七个日历日的准备事项，重复内容自动合并。');
  }
  useEffect(() => {
    void run(async () => {
      const saved = await session.load();
      set(saved);
      if (saved.calendar) await scan();
      const config = await aiService.getConfig();
      if (config) {
        endpoint(config);
        configure(config);
      }
    });
    return () => controller.current?.abort();
  }, [session]);
  function edit(t: TaskCandidate, patch: Partial<TaskCandidate>) {
    set((s) => ({ ...s, rows: s.rows.map((r) => (r.id === t.id ? { ...r, ...patch } : r)) }));
  }
  function clearImage() {
    imageSet('');
    clearFile((v) => v + 1);
    allow(false);
  }
  async function discover(mode: 'local' | 'model' | 'manual') {
    const input: Source = {
      kind: mode === 'manual' ? 'manual' : kind,
      text: redact(text.trim()),
      sentAt: fromStamp(sent),
      capturedAt: Date.now(),
    };
    if (!input.text && !(mode === 'model' && image)) throw Error('请先输入消息');
    if (input.text.length > 4000) throw Error('请按会话分段，每段不超过 4000 字');
    let report: Report;
    if (mode === 'model') {
      if (!model || !consent) throw Error('请先核对发送内容并授权');
      allow(false);
      const request = new AbortController();
      controller.current = request;
      const timeout = setTimeout(() => request.abort(), 30000);
      try {
        const current = await aiService.getConfig();
        if (!current || endpoint(current) !== endpoint(model) || current.model !== model.model)
          throw Error('模型配置已更新，请刷新后重新授权');
        const result = await analyze(
          userId,
          input,
          model,
          (await aiKeyStore.load()) ?? '',
          consent,
          request.signal,
          image,
        );
        if (typeof result === 'string') {
          write(result);
          setKind('share_image');
          setSent('');
          clearImage();
          show('已转录，请校对文字和原消息日期，再点击本地提取。');
          return;
        }
        report = result;
      } finally {
        clearTimeout(timeout);
      }
    } else {
      const raw =
        mode === 'manual'
          ? {
              tasks: [
                {
                  key: 'manual',
                  quote: input.text.slice(0, 300),
                  title: input.text.slice(0, 80),
                  confidence: 1,
                },
              ],
            }
          : localDrafts(input.text);
      report = interpret(userId, input, raw);
    }
    if (report.items.length) {
      set(await session.add(report));
      pick([]);
    }
    show(
      [
        report.items.length
          ? '已识别 ' + report.items.length + ' 项，重复项已合并。'
          : '没有发现新待办，可修改文字后重试。',
        ...report.warnings,
      ].join('\n'),
    );
  }
  const action = async (ignore: boolean) => {
    const next = await session.review(choices, ignore, Date.now());
    set(next);
    pick([]);
    if (ignore) {
      show('已忽略所选任务');
      return;
    }
    if (!planning) {
      show('已确认并保存在本机，等待接入排程。');
      return;
    }
    set(await session.deliver(next.batches[0].command.meta.requestId, planning));
    show('已收到排程回执，请查看逐项结果。');
  };
  return (
    <main className="intake-a">
      <header>
        <small>知程　/　任务发现</small>
        <h1>任务收件箱</h1>
        <p>提取后先核对，只有勾选并确认的任务会交给排程。</p>
      </header>
      <fieldset disabled={busy}>
        <section>
          <div className="ia-line">
            <strong>导入消息</strong>
            <button
              onClick={() => {
                write(sample);
                setSent(stamp(Date.now()));
                allow(false);
                setKind('share_text');
              }}
            >
              填入示例
            </button>
          </div>
          <textarea
            aria-label="消息内容"
            placeholder="粘贴群聊或通知，每条消息换一行…"
            value={text}
            onChange={(e) => {
              write(e.target.value);
              allow(false);
              setKind('share_text');
            }}
          />
          <label>
            原消息发送时间 · 北京时间，可留空
            <input type="datetime-local" value={sent} onChange={(e) => setSent(e.target.value)} />
          </label>
          <div className="ia-line">
            <button className="ia-main" onClick={() => run(() => discover('local'))}>
              本地提取
            </button>
            <button onClick={() => run(() => discover('manual'))}>手动记一项</button>
          </div>
          <details>
            <summary>AI 提取与截图转录</summary>
            {!model ? (
              <p>请先在知程中配置使用 HTTPS 的 OpenAI 兼容模型与密钥。截图需要支持视觉输入。</p>
            ) : (
              <>
                <p>
                  {new URL(endpoint(model)).host} · {model.model}
                </p>
                <input
                  type="file"
                  key={fileVersion}
                  aria-label="选择截图"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    allow(false);
                    imageSet('');
                    if (!f) return;
                    if (f.size > 4 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(f.type)) {
                      show('请使用 4 MB 以内的 PNG、JPEG 或 WebP');
                      clearImage();
                      return;
                    }
                    const reader = new FileReader();
                    wait(true);
                    reader.onload = () => imageSet(String(reader.result));
                    reader.onloadend = () => wait(false);
                    reader.readAsDataURL(f);
                  }}
                />
                {image ? (
                  <>
                    <img src={image} alt="将发送的截图" />
                    <button onClick={clearImage}>移除截图</button>
                  </>
                ) : (
                  <pre>{redact(text.trim()) || '请先粘贴文字，或选择截图。'}</pre>
                )}
                <label>
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => allow(e.target.checked)}
                  />
                  同意本次发送
                  {image ? '完整原图，未脱敏，转录会替换上方输入' : '以上文字，自动遮盖可能有遗漏'}
                  给所示模型
                </label>
                <button disabled={!consent} onClick={() => run(() => discover('model'))}>
                  {image ? '转录截图' : '用模型提取'}
                </button>
              </>
            )}
          </details>
          <details>
            <summary>主动发现与本地数据</summary>
            <label>
              <input
                type="checkbox"
                checked={state.calendar}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  void run(async () => {
                    set(await session.change((s) => ({ ...s, calendar: enabled })));
                    if (enabled) await scan();
                  });
                }}
              />
              允许打开收件箱时在本机检查知程时间轴中未来七天的准备事项
            </label>
            <p>
              仅提取“课前打印”“提前准备”等明确要求，不上传日历。关闭后停止新检查。重新识别或刷新会重置未确认的编辑。
            </p>
            <button onClick={() => run(refresh)}>重新加载</button>
            <details>
              <summary>清除本机收件箱</summary>
              <button
                onClick={() =>
                  run(async () => {
                    set(await session.change(empty));
                    pick([]);
                    show('本机候选、命令与回执已清空，主动发现已关闭');
                  })
                }
              >
                确认清除本机数据并关闭发现
              </button>
            </details>
          </details>
        </section>
        <div role="status">{busy ? '处理中…' : notice}</div>
        <h2>待过目 · {rows.length}</h2>
        {!rows.length && <section>还没有待确认任务。可以填入示例，试试本地提取。</section>}
        {rows.map((t) => (
          <section key={t.id}>
            <label>
              <input
                type="checkbox"
                checked={selected.includes(t.id)}
                onChange={(e) =>
                  pick(e.target.checked ? [...selected, t.id] : selected.filter((x) => x !== t.id))
                }
              />
              <strong>{t.title}</strong>
            </label>
            <p>
              {t.resources.map((r) => r.label).join(' · ')}　
              {t.conditions.environment === 'indoor'
                ? '室内'
                : t.conditions.environment === 'outdoor'
                ? '室外'
                : ''}
              　提取置信度 {Math.round(t.extractionConfidence * 100)}%
            </p>
            {t.description && <p>{t.description}</p>}
            {t.dependencies.map((d) => (
              <p key={d.targetId}>
                前置：{state.rows.find((r) => r.id === d.targetId)?.title}{' '}
                <button onClick={() => edit(t, { dependencies: [] })}>解除依赖</button>
              </p>
            ))}
            <details>
              <summary>核对依据 · {t.evidence.length} 条</summary>
              {t.evidence.map((e, i) => (
                <blockquote key={i}>
                  {labels[e.sourceType]}　{e.excerpt}
                </blockquote>
              ))}
            </details>
            <label>
              任务名称
              <input
                value={t.title}
                maxLength={80}
                onChange={(e) => edit(t, { title: e.target.value })}
              />
            </label>
            <div className="ia-cols">
              <label>
                截止时间 · 北京时间
                <input
                  type="datetime-local"
                  value={stamp(t.timeWindow.latestEnd)}
                  onChange={(e) =>
                    edit(t, { timeWindow: { latestEnd: fromStamp(e.target.value) } })
                  }
                />
              </label>
              <label>
                分钟
                <input
                  type="number"
                  min="1"
                  max="1440"
                  value={t.expectedDurationMin || ''}
                  onChange={(e) => edit(t, { expectedDurationMin: Number(e.target.value) })}
                />
              </label>
            </div>
            <label>
              地点
              <input
                value={t.location?.label ?? ''}
                onChange={(e) =>
                  edit(t, {
                    location: e.target.value
                      ? { label: e.target.value, resolution: 'raw_text' }
                      : undefined,
                    geofenceReminderRequested: false,
                  })
                }
              />
            </label>
            <details>
              <summary>设备、环境与优先级</summary>
              {(['computer', 'network'] as const).map((type) => {
                const label = type === 'computer' ? '电脑' : '网络';
                return (
                  <label key={type}>
                    <input
                      type="checkbox"
                      checked={t.resources.some((r) => r.type === type)}
                      onChange={(e) => {
                        const yes = e.target.checked;
                        const resources = t.resources.filter((r) => r.type !== type);
                        if (yes) resources.push({ type, label, required: true });
                        const conditions = { ...t.conditions };
                        if (type === 'computer') conditions.device = yes ? ['computer'] : undefined;
                        else conditions.needsNetwork = yes || undefined;
                        edit(t, { resources, conditions });
                      }}
                    />
                    {label}必需
                  </label>
                );
              })}
              <label>
                执行环境{' '}
                <select
                  value={t.conditions.environment ?? 'either'}
                  onChange={(e) =>
                    edit(t, {
                      conditions: {
                        ...t.conditions,
                        environment: e.target.value as TaskCandidate['conditions']['environment'],
                      },
                    })
                  }
                >
                  <option value="either">不限</option>
                  <option value="indoor">室内</option>
                  <option value="outdoor">室外</option>
                </select>
              </label>
              {(['importance', 'urgency'] as const).map((field) => (
                <label key={field}>
                  {field === 'importance' ? '重要' : '紧急'}程度{' '}
                  <select
                    value={t[field]}
                    onChange={(e) => edit(t, { [field]: Number(e.target.value) })}
                  >
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
              ))}
              <label>
                精力需求{' '}
                <select
                  value={t.energyDemand}
                  onChange={(e) =>
                    edit(t, { energyDemand: e.target.value as TaskCandidate['energyDemand'] })
                  }
                >
                  <option value="low">低</option>
                  <option value="medium">中</option>
                  <option value="high">高</option>
                </select>
              </label>
            </details>
            {t.location && (
              <label>
                <input
                  type="checkbox"
                  checked={t.geofenceReminderRequested}
                  onChange={(e) => edit(t, { geofenceReminderRequested: e.target.checked })}
                />
                希望经过时提醒（需系统支持）
              </label>
            )}
          </section>
        ))}
        {rows.length > 0 && (
          <div className="ia-line ia-footer">
            <button disabled={!choices.length} onClick={() => run(() => action(true))}>
              忽略所选
            </button>
            <button
              className="ia-main"
              disabled={!choices.length}
              onClick={() => run(() => action(false))}
            >
              确认所选 · {choices.length}
            </button>
          </div>
        )}
        <h2>确认记录 · {state.batches.length} 批</h2>
        {state.batches.map(({ command, receipt }) => (
          <section key={command.meta.requestId}>
            {command.tasks.map((t) => (
              <p key={t.id}>
                {t.title} ·{' '}
                {receipt?.accepted.some((a) => a.candidateId === t.id)
                  ? '已接收'
                  : receipt?.rejected.find((r) => r.candidateId === t.id)?.reason ?? '等待提交'}
              </p>
            ))}
            {!receipt && planning && (
              <button
                onClick={() =>
                  run(async () => set(await session.deliver(command.meta.requestId, planning)))
                }
              >
                重试原批次
              </button>
            )}
            <details>
              <summary>查看提交数据</summary>
              <pre>{JSON.stringify(command, null, 2)}</pre>
            </details>
          </section>
        ))}
      </fieldset>
    </main>
  );
}
