import type {
  ContractResult,
  ReminderCommand,
  ReminderExecutorPort,
  ReminderRegistration,
} from '@/domain/contracts';

/**
 * 允许应用启动时把内存实现切换成原生实现。
 *
 * Store/bootstrap 不直接依赖 Capacitor，这个小适配器让 Web/测试继续使用
 * 内存提醒器，而 main.tsx 在原生壳初始化完成后再接入系统通知实现。
 */
export class DelegatingReminderExecutor implements ReminderExecutorPort {
  private delegate: ReminderExecutorPort;

  constructor(fallback: ReminderExecutorPort) {
    this.delegate = fallback;
  }

  setDelegate(delegate: ReminderExecutorPort): void {
    this.delegate = delegate;
  }

  execute(command: ReminderCommand): Promise<ContractResult<ReminderRegistration>> {
    return this.delegate.execute(command);
  }
}
