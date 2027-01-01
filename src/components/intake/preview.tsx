import { createRoot } from 'react-dom/client';
import { DiscoveryInbox } from './DiscoveryInbox';
import { authService } from '@/store/bootstrap';

const root = createRoot(document.getElementById('root')!);
async function start() {
  const account = await authService.restore();
  root.render(<DiscoveryInbox userId={account?.account.userId ?? 'demo-user'} />);
}
start().catch(() => root.render(<p>无法读取当前账号，请先打开知程首页。</p>));
