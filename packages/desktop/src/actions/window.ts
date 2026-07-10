import { ipc } from '@/ipc/manager';

export async function minimizeWindow(): Promise<void> {
  await ipc.client.window.minimizeWindow();
}

export async function maximizeWindow(): Promise<void> {
  await ipc.client.window.maximizeWindow();
}

export async function closeWindow(): Promise<void> {
  await ipc.client.window.closeWindow();
}
