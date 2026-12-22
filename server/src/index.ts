import { createApp } from './app.js';
import { migrate } from './migrate.js';
import { startRunner } from './runner.js';

const port = Number(process.env.API_PORT ?? 4100);

await migrate();
if (process.env.RUNNER !== '0') startRunner();
createApp().listen(port, () => console.log(`TeamSight API on http://localhost:${port}`));
