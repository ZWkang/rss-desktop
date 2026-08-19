export const PRODUCT_NAME = 'Agent Collab';

export const LOCAL_STORAGE_KEYS = {
  APPEARANCE: 'agent-collab:appearance',
  LANGUAGE: 'agent-collab:language',
  THEME: 'agent-collab:theme',
} as const;

export const IPC_CHANNELS = {
  BUSINESS_EVENT: 'agent-collab:business-event',
  START_ORPC_SERVER: 'agent-collab:start-orpc-server',
} as const;

export const inDevelopment = process.env.NODE_ENV === 'development';
