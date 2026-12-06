import { z } from 'zod';

export const intervals = [[60, '1 minute'], [300, '5 minutes'], [900, '15 minutes'], [1800, '30 minutes'], [3600, '60 minutes']];

function validTarget(value) {
  if (value.length > 2048 || !value.isWellFormed() || /[\p{Cc}\p{Cf}\\#]/u.test(value)) return false;
  const input = value.trim();
  const authority = /^https?:\/\/([^/?#]+)/i.exec(input)?.[1];
  if (!authority || /[@%\s]/u.test(authority) || authority.endsWith(':')) return false;
  try {
    const url = new URL(input);
    return Boolean(url.hostname && !url.port && url.href.length <= 2048);
  } catch {
    return false;
  }
}

export const monitorSchema = z.strictObject({
  name: z.string().refine((value) => value.isWellFormed() && !/[\p{Cc}\p{Bidi_Control}]/u.test(value), 'Enter a name without control characters.')
    .transform((value) => value.trim())
    .refine((value) => value.length > 0 && [...value].length <= 100, 'Enter a name from 1 to 100 characters.'),
  targetUrl: z.string().refine(validTarget, 'Enter an absolute HTTP or HTTPS URL on its default port, without credentials or a fragment.')
    .transform((value) => value.trim()),
  intervalSeconds: z.number().refine((value) => intervals.some(([seconds]) => seconds === value), 'Choose a supported check interval.'),
});
