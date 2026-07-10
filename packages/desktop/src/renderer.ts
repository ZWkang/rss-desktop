const platform = window.agentCollab.platform;
const platformClass =
  platform === 'darwin' ? 'platform-mac' : platform === 'win32' ? 'platform-windows' : 'platform-linux';

document.documentElement.dataset.platform = platform;
document.documentElement.classList.add(platformClass);

void import('@/app').catch((error: unknown) => {
  console.error('Agent Collab renderer 启动失败：', error);
});
