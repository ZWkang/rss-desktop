/// <reference types="@electron-forge/plugin-vite/forge-vite-env" />

interface AgentCollabDesktopBridge {
  platform: NodeJS.Platform;
  subscribeBusinessEvents: (listener: (event: unknown) => void) => () => void;
}

interface Window {
  agentCollab: AgentCollabDesktopBridge;
}
