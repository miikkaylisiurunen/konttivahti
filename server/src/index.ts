import { startJobs } from './jobs';
import { getEnv } from './env';
import { DB } from './db';
import { createApp } from './app';
import { getLogger } from './logger';
import { createDockerClient } from './docker';

const logger = getLogger('Server');

function main() {
  const env = getEnv();
  const ctx = {
    env,
    db: new DB(env.DATABASE_PATH),
    docker: createDockerClient(env),
  };

  ctx.db.runMigrations();

  const app = createApp(ctx);
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT }, 'Server listening');
  });

  const jobs = startJobs(ctx);
  let shuttingDown = false;

  function shutdown(signal: NodeJS.Signals) {
    if (shuttingDown) return;
    shuttingDown = true;

    logger.info({ signal }, 'Shutting down server');
    jobs.stop();
    server.close(() => {
      ctx.db.close();
      process.exit(0);
    });
  }

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main();
