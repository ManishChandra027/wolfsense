import { z } from 'zod';
import { monitorPolicy } from '../config/monitor.js';
import { validateBody } from '../middleware/validate-body.middleware.js';
import { isMonitorUrlInput } from '../utils/monitorUrl.js';

const createMonitorSchema = z.strictObject({
  name: z.string().refine((value) => value.isWellFormed() && !/[\p{Cc}\p{Bidi_Control}]/u.test(value))
    .transform((value) => value.trim())
    .refine((value) => value.length > 0 && [...value].length <= monitorPolicy.maxNameLength),
  targetUrl: z.string().refine(isMonitorUrlInput).transform((value) => value.trim()),
  intervalSeconds: z.number().int()
    .refine((value) => monitorPolicy.intervalSeconds.includes(value))
    .default(monitorPolicy.defaultIntervalSeconds),
});

export const validateCreateMonitor = validateBody(createMonitorSchema, {
  name: `Provide a monitor name of 1 to ${monitorPolicy.maxNameLength} characters without control characters`,
  targetUrl: `Provide a target URL of at most ${monitorPolicy.maxUrlLength} characters without control characters`,
  intervalSeconds: `Choose an interval of ${monitorPolicy.intervalSeconds.join(', ')} seconds`,
});
