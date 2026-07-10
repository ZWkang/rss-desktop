import { ipc } from '@/ipc/manager';

export async function openExternalLink(url: string): Promise<void> {
  await ipc.client.shell.openExternalLink({ url });
}
