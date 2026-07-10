import { z } from 'zod';

export const serverEnvironmentSchema = z.enum(['development', 'test', 'production']);

export const apiSuccessEnvelopeSchema = z.object({
  success: z.literal(true),
  data: z.unknown(),
});

export const apiErrorResponseSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    requestId: z.string().min(1),
  }),
});

export const serviceIndexResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    serviceName: z.string().min(1),
    serviceVersion: z.string().min(1),
    endpoints: z.array(z.string().startsWith('/')),
    requestId: z.string().min(1),
  }),
});

export const healthResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    status: z.literal('ok'),
    serviceName: z.string().min(1),
    serviceVersion: z.string().min(1),
    environment: serverEnvironmentSchema,
    uptimeMs: z.number().int().nonnegative(),
    timestampMs: z.number().int().nonnegative(),
    requestId: z.string().min(1),
  }),
});

export const appMetadataSchema = z.object({
  productName: z.string().min(1),
  version: z.string().min(1),
  platform: z.enum([
    'aix',
    'android',
    'darwin',
    'freebsd',
    'haiku',
    'linux',
    'openbsd',
    'sunos',
    'win32',
    'cygwin',
    'netbsd',
  ]),
});

export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;
export type AppMetadata = z.infer<typeof appMetadataSchema>;
export type HealthResponse = z.infer<typeof healthResponseSchema>;
export type ServerEnvironment = z.infer<typeof serverEnvironmentSchema>;
export type ServiceIndexResponse = z.infer<typeof serviceIndexResponseSchema>;
