import express from 'express';
import cookieParser from 'cookie-parser';
import { errorMiddleware, handleErrorFallback } from './middleware/error.middleware.js';
import { requestLogger } from './middleware/request-logger.middleware.js';
import adminRoutes from './routes/admin.routes.js';
import authRoutes from './routes/auth.routes.js';
import healthRoutes from './routes/health.routes.js';
import monitorRoutes from './routes/monitor.routes.js';
import { ApiError } from './utils/ApiError.js';

const app = express();
const apiPrefix = '/api/v1';

app.disable('x-powered-by');
app.use(requestLogger);
app.use(apiPrefix, (_request, response, next) => {
  response.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  });
  next();
});
app.use([`${apiPrefix}/admin`, `${apiPrefix}/auth`, `${apiPrefix}/monitors`, `${apiPrefix}/incidents`, `${apiPrefix}/alerts`], (_request, response, next) => {
  response.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use(apiPrefix, (_request, response, next) => {
  response.locals.routePrefix = apiPrefix;
  next();
}, healthRoutes, authRoutes, adminRoutes, monitorRoutes);
app.use((_request, _response, next) => {
  next(new ApiError(404, 'Route not found', 'ROUTE_NOT_FOUND'));
});
app.use(errorMiddleware, handleErrorFallback);

export default app;
