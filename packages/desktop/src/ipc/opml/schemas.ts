import { z } from 'zod';

export const opmlSessionInputSchema = z.object({ sessionId: z.string().min(1) }).strict();
