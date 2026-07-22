import { z } from 'zod';

export const readingDataSessionInputSchema = z.object({ sessionId: z.string().min(1) }).strict();
