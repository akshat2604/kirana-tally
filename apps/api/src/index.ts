import { loadConfig } from './config.js';
import { initSentry } from './platform/sentry.js';
import { buildServer } from './server.js';

export { buildServer, createAppContext } from './server.js';
export type { BuildServerOptions, BuiltServer } from './server.js';

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href;

async function main(): Promise<void> {
  initSentry(loadConfig().sentryDsn);
  const { app, ctx } = await buildServer();
  const shutdown = async (signal: string) => {
    app.log.info(`${signal} received, shutting down Kiran API`);
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: ctx.config.port, host: ctx.config.host });
  app.log.info(
    `Kiran API ready (${ctx.config.databaseUrl ? 'PostgreSQL' : 'in-memory demo'} repository, ` +
      `Gemini ${ctx.config.geminiApiKey ? 'live' : 'offline fallback'})`,
  );
}

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
