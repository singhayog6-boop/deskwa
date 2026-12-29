// Test-only server launcher for Playwright: temp DB + mocked Meta/AI fetch.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { installFetchMock } from './helpers.mjs';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskwa-e2e-'));
const dataDirFile = path.join(os.tmpdir(), 'deskwa-e2e-datadir.txt');
fs.writeFileSync(dataDirFile, dataDir);
process.env.DESKWA_DATA_DIR = dataDir;
process.env.NODE_ENV = 'production';
process.env.PORT = process.env.PORT || '3100';
process.env.HOST = '127.0.0.1';
installFetchMock();

const { startServer, app } = await import(`file://${path.resolve(import.meta.dirname, '../server.ts').replace(/\\/g, '/')}`);
startServer().catch((err) => {
  console.error('E2E server failed to start:', err);
  process.exit(1);
});

process.on('SIGTERM', async () => {
  app.closeAllConnections?.();
  const { closeDb } = await import(`file://${path.resolve(import.meta.dirname, '../server/db.ts').replace(/\\/g, '/')}`);
  closeDb();
  fs.rmSync(dataDirFile, { force: true });
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  process.exit(0);
});
