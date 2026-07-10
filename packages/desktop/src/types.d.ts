/// <reference types="@electron-forge/plugin-vite/forge-vite-env" />

interface AgentCollabDesktopBridge {
  platform: NodeJS.Platform;
}

interface Window {
  agentCollab: AgentCollabDesktopBridge;
}
