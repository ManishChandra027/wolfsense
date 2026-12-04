import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { ApiError } from '../utils/ApiError.js';

const minute = 60_000;
const options = {
  standardHeaders: 'draft-6',
  legacyHeaders: false,
  handler(_request, _response, next) {
    next(new ApiError(429, 'Too many registration requests. Try again later.', 'RATE_LIMITED'));
  },
};

// Only this many requests per minute can reach the IP and email stores.
export const registrationGlobalLimit = rateLimit({
  ...options,
  windowMs: minute,
  limit: 120,
  keyGenerator: () => 'registration',
});

export const registrationIpLimit = rateLimit({
  ...options,
  windowMs: 15 * minute,
  limit: 10,
  keyGenerator: (request) => ipKeyGenerator(request.socket.remoteAddress ?? 'unknown'),
});

export const registrationEmailLimit = rateLimit({
  ...options,
  windowMs: 15 * minute,
  limit: 5,
  keyGenerator: (request) => request.body.email,
});
