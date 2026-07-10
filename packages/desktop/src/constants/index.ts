export const PRODUCT_NAME = 'Agent Collab';

export const LOCAL_STORAGE_KEYS = {
  LANGUAGE: 'agent-collab:language',
  THEME: 'agent-collab:theme',
} as const;

export const IPC_CHANNELS = {
  START_ORPC_SERVER: 'agent-collab:start-orpc-server',
} as const;

export const inDevelopment = process.env.NODE_ENV === 'development';
