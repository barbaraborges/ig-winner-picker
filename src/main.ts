import { serverTimezone } from './campaigns.ts';
import { ConfigError, loadConfig } from './config.ts';
import { Giveaway } from './giveaway.ts';
import { createApp } from './server.ts';
import { Store } from './store.ts';

const DELETION_CHECK_MS = 5 * 60 * 1000;

function log(level: 'info' | 'error', msg: string, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ level, time: new Date().toISOString(), msg, ...extra }));
}

let config;
try {
  config = loadConfig();
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

for (const warning of config.warnings) log('info', warning);

const store = Store.open(config.dataDir);
if (store.droppedLegacyData) {
  log('info', 'the database came from a single-campaign version: its entries and draws were deleted. Create campaigns in the admin.');
}
if (store.campaignsWithoutTimezone) {
  const timezone = config.legacyTimezone ?? serverTimezone();
  store.fillMissingTimezones(timezone);
  log('info', 'campaigns now have their own timezone, picked in their form: existing campaigns were given one', { timezone });
}
const giveaway = new Giveaway(config, store);

const deleteIfDue = () => {
  try {
    for (const name of giveaway.deleteDueCampaigns(new Date())) {
      log('info', 'deletion date passed: campaign and all its data deleted', { campaign: name });
    }
  } catch (err) {
    log('error', 'scheduled deletion failed', { error: String(err) });
  }
};
deleteIfDue();
const timer = setInterval(deleteIfDue, DELETION_CHECK_MS);

const server = createApp({ giveaway });
server.listen(config.port, config.host, () => {
  log('info', 'giveaway tool listening', { host: config.host, port: config.port });
});

const shutdown = (signal: string) => {
  log('info', 'shutting down', { signal });
  clearInterval(timer);
  server.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 10_000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
