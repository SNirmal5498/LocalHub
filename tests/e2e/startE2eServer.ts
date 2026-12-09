import './helpers/e2eEnvBootstrap.js';
import path from 'node:path';
import mongoose from 'mongoose';
import { createServer as createViteServer } from 'vite';
import { attachFinalErrorHandler, createServerApp } from '../../server.js';
import { connectMongo, disconnectMongo } from '../../server/db/mongo.js';
import { clearAllRateLimitsForTesting } from '../../server/middleware/rateLimit.js';
import { setEmailTransportForTesting } from '../../server/services/email.service.js';

const E2E_PORT = Number(process.env.E2E_PORT || 4179);
const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;

async function startE2eServer() {
  await connectMongo();

  if (mongoose.connection.readyState === 1 && /_test_/i.test(mongoose.connection.name)) {
    await mongoose.connection.dropDatabase();
    await disconnectMongo();
    await connectMongo();
  }

  await clearAllRateLimitsForTesting();

  // Mock all transactional emails in E2E runs without external network calls
  setEmailTransportForTesting(async payload => ({
    sent: true,
    configured: true,
    provider: 'custom',
    mode: 'test_transport',
    providerMessageId: `e2e-mock-${Date.now()}-${payload.to.slice(0, 6)}`,
  }));

  const app = createServerApp();

  app.use('/api', (_req, res) => {
    res.status(404).json({ success: false, message: 'API endpoint not found.' });
  });

  const vite = await createViteServer({
    root: path.resolve(process.cwd()),
    server: {
      middlewareMode: true,
      hmr: false,
      watch: null,
    },
    appType: 'spa',
  });
  app.use(vite.middlewares);

  attachFinalErrorHandler(app);

  const httpServer = app.listen(E2E_PORT, '127.0.0.1', () => {
    console.log(
      `[E2E Server] LocalHub E2E listening on ${E2E_BASE_URL} (DB=${mongoose.connection.name})`
    );
  });

  const shutdown = async () => {
    setEmailTransportForTesting(null);
    await vite.close().catch(() => {});
    await new Promise<void>(resolve => httpServer.close(() => resolve()));
    if (mongoose.connection.readyState === 1 && /_test_/i.test(mongoose.connection.name)) {
      await mongoose.connection.dropDatabase().catch(() => {});
    }
    await disconnectMongo().catch(() => {});
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

startE2eServer().catch(err => {
  console.error('[E2E Server Failed]', err);
  process.exit(1);
});
