import type {
  SourceEvidence,
  TaskCandidate,
  SubmitConfirmedTasksCommand,
  TaskIntakeReceipt,
} from './discoveryTypes';
import { newId } from '../idService';

export type Source = {
  kind: SourceEvidence['sourceType'];
  text: string;
  capturedAt: number;
  record?: string;
  sentAt?: number;
  before?: number;
};
export type Report = { items: TaskCandidate[]; warnings: string[] };
export type IntakePort = {
  submitConfirmedTasks(
    cmd: SubmitConfirmedTasksCommand,
  ): Promise<{ ok: true; data: TaskIntakeReceipt } | { ok: false; error: { message: string } }>;
};

export function redact(s: string) {
  return s
    .replace(
      /((?:取件码|提货码|验证码|取货码|密码|提取码|开柜码)[是为：:\s]*)([a-z0-9][a-z0-9-]{2,})/gi,
      '$1[已隐藏]',
    )
    .replace(/1[3-9]\d{9}|\d{17}[\dXx]|[\w.+-]+@[\w.-]+\.\w+/g, '[已隐藏]');
}
const dayMs = 86400000;
export function localDay(ms: number) {
  return new Date(ms + 28800000).toISOString().slice(0, 10);
}
const relative = /今天|今晚|今日|明天|明晚|明日|后天/;
const timeHint =
  /周[一二三四五六日天]|明晚|今晚|明天|后天|今天|课前|前一天|点前|截止|\d+月\d+日|下课后|[0-9]:[0-9]/;

// 只从引文解析明确的截止日期与时刻。约定按北京时间，原消息时间未知时保留待核实项。
export function deadline(quote: string, sentAt?: number) {
  const absolute = quote.match(/(\d{4})[-年](\d{1,2})[-月](\d{1,2})日?/);
  const rel = quote.match(relative)?.[0];
  const chineseClock = quote.replace(/([一二两三四五六七八九十]{1,3})点/g, (_, word: string) => {
    const digit = (n: string) => '零一二三四五六七八九'.indexOf(n.replace('两', '二'));
    if (!word.includes('十')) return word.length === 1 ? digit(word) + '点' : '待核实时刻';
    const [high, low] = word.split('十');
    return (high ? digit(high) : 1) * 10 + (low ? digit(low) : 0) + '点';
  });
  const clock = chineseClock.match(
    /(早上|上午|下午|晚上|今晚|明晚)?\s*(\d{1,2})(?:[:：](\d{2})|点(?:(半)|(\d{1,2})分?)?)/,
  );
  if (!clock || !/(截止|最迟|之前|前|截至)/.test(quote)) return;
  let date: string;
  if (absolute)
    date = [absolute[1], absolute[2].padStart(2, '0'), absolute[3].padStart(2, '0')].join('-');
  else if (rel && sentAt !== undefined)
    date = localDay(sentAt + (rel === '后天' ? 2 : rel.startsWith('明') ? 1 : 0) * dayMs);
  else return;
  let h = Number(clock[2]);
  const m = Number(clock[3] ?? clock[5] ?? (clock[4] ? 30 : 0));
  if (/晚|下午/.test(clock[1] ?? '') && h < 12) h += 12;
  if (h > 23 || m > 59) return;
  const ms = Date.parse(date + 'T00:00:00+08:00') + (h * 60 + m) * 60000;
  return Number.isFinite(ms) && localDay(ms) === date ? ms : undefined;
}

const action =
  /提交|上传|领取|取件|取快递|拿快递|归还|还书|打印|整理|修改|撰写|写完|完成|报名|缴费|交作业|交报告|开会|参加|带上|携带|准备|预约|购买|复习|买|交费|跑步|面试|答辩|考试/;
const noise =
  /优惠券|限时抢购|限时优惠|直播间|已经.{0,6}(交|完成|取|提交|还)|已(完成|提交|取件|领取)|不用再|无需提交|不用提交/;
const change = /取消|延期|改到|改为|不用交|提前至|推迟|调整到/;
const locationPattern =
  /(?:到|前往|去|在|至|^(?!.*(?:去|到|在|至)))([\u4e00-\u9fa5A-Za-z0-9]{0,10}?(?:驿站|图书馆|快递站|教学楼|打印店|宿舍))/;
export function localDrafts(text: string) {
  const tasks: unknown[] = [];
  const changes: string[] = [];
  for (const part of text.split(/[。！？；;\n]+/)) {
    const line = part.trim().replace(/^[^：:\d]{1,10}[：:]\s*/, '');
    if (!line || noise.test(line)) continue;
    if (change.test(line)) {
      changes.push(line);
      continue;
    }
    if (/^(?:小[王李张陈明]|他|她)(?:说|要|负责|明天|今天)/.test(line)) continue;
    let previous: string | undefined;
    for (const clause of line.split(
      /[，,]\s*(?=再|然后|最后|另外|改好后|完成后|接着|并且|同时|明天|今天|今晚)/,
    )) {
      if (!action.test(clause) && !/包裹.*(?:到|放)/.test(clause)) continue;
      const key = 'line' + tasks.length;
      const location = clause.match(locationPattern)?.[1];
      const parcel = /取快递|取件|拿快递|包裹/.test(clause);
      const title = parcel
        ? '领取快递'
        : clause
            .replace(
              /^(?:大家|请|记得|再|先|最后|然后|另外|完成后|改好后|接着|并且|同时|务必|用电脑|使用电脑|联网|\s)+/g,
              '',
            )
            .slice(0, 80);
      tasks.push({
        key,
        title,
        quote: clause,
        location,
        after: /^(再|然后|最后|改好后|完成后|接着)/.test(clause) ? previous : undefined,
        confidence: 0.7,
      });
      previous = key;
    }
  }
  return { tasks, changes };
}

const valid = (v: unknown, n: number): v is string =>
  typeof v === 'string' && !!v.trim() && v.length <= n;
function normalized(s: string) {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s。！,，.]/g, '');
}

export function interpret(user: string, source: Source, raw: unknown): Report {
  const items: TaskCandidate[] = [],
    warnings: string[] = [];
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('tasks' in raw) ||
    !Array.isArray(raw.tasks) ||
    raw.tasks.length > 100
  )
    throw Error('识别格式不正确或任务过多，请分段重试');
  const text = redact(source.text);
  if ('changes' in raw && Array.isArray(raw.changes)) {
    for (const c of raw.changes)
      if (valid(c, 300) && text.includes(c)) warnings.push('请核对已有任务，未自动修改：' + c);
  }
  const keys = new Map<string, string>();
  const after = new Map<string, string>();
  for (const d of raw.tasks) {
    if (
      !d ||
      !valid(d.key, 64) ||
      keys.has(d.key) ||
      !valid(d.title, 80) ||
      !valid(d.quote, 300) ||
      !text.includes(d.quote) ||
      !Number.isFinite(d.confidence) ||
      d.confidence < 0 ||
      d.confidence > 1 ||
      (d.after !== undefined && !valid(d.after, 64))
    ) {
      warnings.push('一条结果缺少可靠依据，已跳过，请核对原文');
      continue;
    }
    const quote: string = d.quote;
    if (source.kind !== 'manual' && noise.test(quote)) continue;
    if (source.kind !== 'manual' && change.test(quote)) {
      warnings.push('请核对已有任务：' + quote);
      continue;
    }
    const id = newId('candidate');
    keys.set(d.key, id);
    if (d.after) after.set(id, d.after);
    const title = redact(d.title.trim());
    const location =
      valid(d.location, 60) && quote.includes(d.location)
        ? redact(d.location)
        : quote.match(locationPattern)?.[1];
    const latestEnd = source.before ?? deadline(quote, source.sentAt);
    const timeUnclear =
      latestEnd === undefined && (timeHint.test(quote) || d.deadline !== undefined);
    if (timeUnclear) warnings.push(title + '：原文时间待核实，未自动设置截止时间');
    const evidence: SourceEvidence = {
      sourceType: source.kind,
      sourceRecordId: source.record,
      excerpt: quote,
      capturedAt: source.capturedAt,
      confidence: d.confidence,
    };
    // 模型的 key 仅供本批依赖关联。取件等不具唯一性的消息额外区分来源记录。
    const identity = /快递|包裹|取件/.test(quote) ? source.record ?? normalized(quote) : '';
    const key = JSON.stringify([
      user,
      normalized(quote),
      latestEnd ?? localDay(source.sentAt ?? source.capturedAt),
      identity,
    ]);
    const t: TaskCandidate = {
      id,
      userId: user,
      title,
      dedupeKey: key,
      revision: 1,
      reviewStatus: 'pending',
      timeWindow: latestEnd === undefined ? {} : { latestEnd },
      expectedDurationMin: 30,
      dependencies: [],
      resources: [],
      conditions: {},
      importance: 3,
      urgency: 3,
      energyDemand: 'medium',
      geofenceReminderRequested: false,
      evidence: [evidence],
      extractionConfidence: d.confidence,
    };
    if (timeUnclear) t.description = '请核实时间：' + quote;
    if (location) t.location = { label: location, resolution: 'raw_text' };
    if (/电脑|计算机上/.test(quote) && !/无需电脑|不用电脑/.test(quote)) {
      t.resources.push({ type: 'computer', label: '电脑', required: true });
      t.conditions.device = ['computer'];
    }
    if (/联网|需要网络|在线提交/.test(quote) && !/无需联网|不用联网/.test(quote)) {
      t.resources.push({ type: 'network', label: '网络', required: true });
      t.conditions.needsNetwork = true;
    }
    if (/室内|室外/.test(quote))
      t.conditions.environment = quote.includes('室内') ? 'indoor' : 'outdoor';
    if (/雨|天气/.test(quote)) t.weatherSensitive = true;
    const carry = quote.match(/(?:携带|带上)([^，。；]{1,24})/);
    if (carry) t.carryItems = [carry[1]];
    items.push(t);
  }
  const invalid = new Set<string>();
  for (const [id, key] of after) {
    const target = keys.get(key);
    if (!target) invalid.add(id);
    else
      items
        .find((t) => t.id === id)!
        .dependencies.push({ targetId: target, relation: 'finish_before_start' });
  }
  for (const item of items) {
    const seen = new Set<string>();
    let current: TaskCandidate | undefined = item;
    while (current) {
      if (seen.has(current.id) || invalid.has(current.id)) {
        invalid.add(item.id);
        break;
      }
      seen.add(current.id);
      const target: string | undefined = current.dependencies[0]?.targetId;
      current = target ? items.find((t) => t.id === target) : undefined;
    }
  }
  if (invalid.size) warnings.push('存在缺失或循环的前置任务，相关项已跳过，请拆分导入');
  return { items: items.filter((t) => !invalid.has(t.id)), warnings };
}

export function merge(rows: TaskCandidate[], incoming: TaskCandidate[]) {
  const byKey = new Map(rows.map((t) => [t.dedupeKey, t]));
  const ids = new Map<string, string>();
  for (const t of incoming) {
    const old = byKey.get(t.dedupeKey);
    ids.set(t.id, old?.id ?? t.id);
    if (!old) {
      byKey.set(t.dedupeKey, t);
      continue;
    }
    if (old.userId !== t.userId) throw Error('用户不一致');
    const extra = t.evidence.filter(
      (e) =>
        !old.evidence.some(
          (x) =>
            x.sourceType === e.sourceType &&
            x.sourceRecordId === e.sourceRecordId &&
            x.excerpt === e.excerpt,
        ),
    );
    if (extra.length && old.reviewStatus === 'pending')
      byKey.set(t.dedupeKey, {
        ...old,
        revision: old.revision + 1,
        evidence: [...old.evidence, ...extra],
      });
  }
  return [...byKey.values()].map((t) =>
    ids.has(t.id)
      ? {
          ...t,
          dependencies: t.dependencies.map((d) => ({
            ...d,
            targetId: ids.get(d.targetId) ?? d.targetId,
          })),
        }
      : t,
  );
}

export function approve(
  rows: TaskCandidate[],
  userId: string,
  selected: { id: string; revision: number }[],
  now: number,
): SubmitConfirmedTasksCommand {
  if (!selected.length || new Set(selected.map((c) => c.id)).size !== selected.length)
    throw Error('请选择不同的任务');
  const tasks = selected.map((c) => {
    const t = rows.find((r) => r.id === c.id && r.userId === userId);
    if (!t || t.revision !== c.revision || t.reviewStatus !== 'pending')
      throw Error('任务已变化，请刷新核对');
    if (
      !t.title.trim() ||
      !Number.isInteger(t.expectedDurationMin) ||
      t.expectedDurationMin! < 1 ||
      t.expectedDurationMin! > 1440
    )
      throw Error('请检查标题和时长（1–1440 分钟）');
    if (t.geofenceReminderRequested && !t.location?.label.trim())
      throw Error('请补充经过提醒的地点');
    const { latestEnd, earliestStart } = t.timeWindow;
    if (
      latestEnd !== undefined &&
      (!Number.isFinite(latestEnd) ||
        latestEnd <= now ||
        (earliestStart !== undefined && earliestStart > latestEnd))
    )
      throw Error('请核对已过期或无效的截止时间');
    return { ...t, revision: t.revision + 1, reviewStatus: 'confirmed' as const, confirmedAt: now };
  });
  const pending = new Map(tasks.map((t) => [t.id, t]));
  if (tasks.some((t) => t.dependencies.some((d) => !pending.has(d.targetId))))
    throw Error('请同时勾选前置任务，或核实后移除依赖');
  while (pending.size) {
    const free = [...pending.values()].filter(
      (t) => !t.dependencies.some((d) => pending.has(d.targetId)),
    );
    if (!free.length) throw Error('任务存在循环依赖');
    free.forEach((t) => pending.delete(t.id));
  }
  const requestId = newId('intake');
  return {
    meta: {
      contractVersion: '1.1.0',
      producer: 'A',
      requestId,
      correlationId: requestId,
      producedAt: now,
      idempotencyKey: requestId,
    },
    tasks,
  };
}
