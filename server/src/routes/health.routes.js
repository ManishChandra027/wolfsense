import { Router } from 'express';
import { verifyDatabaseConnection } from '../db/index.js';

const router = Router();

router.get('/health', (_request, response) => {
  response.status(200).json({
    success: true,
    message: 'WolfSense API is healthy',
    data: {
      status: 'UP',
      timestamp: new Date().toISOString(),
    },
  });
});

router.get('/ready', async (_request, response) => {
  let ready = true;

  try {
    await verifyDatabaseConnection();
  } catch {
    ready = false;
  }

  const status = ready ? 'UP' : 'DOWN';
  response.status(ready ? 200 : 503).json({
    success: ready,
    message: ready ? 'WolfSense API is ready' : 'WolfSense API is not ready',
    data: { status, database: status, timestamp: new Date().toISOString() },
  });
});

export default router;
