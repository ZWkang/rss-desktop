import { businessEventSchema, type BusinessEvent } from '@agent-collab/contracts';

export function subscribeBusinessEvents(listener: (event: BusinessEvent) => void): () => void {
  return window.agentCollab.subscribeBusinessEvents((candidate) => {
    listener(businessEventSchema.parse(candidate));
  });
}
