// Local preview: node --no-warnings scripts/dev/server.mjs
// Uses an in-memory database seeded with the made-up sample roster.
// The first person in the sample (Sam Example) is made an admin. Sign-in codes are shown on screen.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { LocalD1 } from './d1.mjs';
import { makeHandler } from './pages.mjs';
import { validateRoster, importRoster } from '../../src/lib/roster.js';
import { seedDemo } from './demo.mjs';

export async function makeEnv() {
  const DB = new LocalD1();
  DB.migrate(new URL('../../migrations', import.meta.url).pathname);
  const csv = readFileSync(new URL('../../sample-data/roster-sample.csv', import.meta.url), 'utf8');
  const { people } = validateRoster(csv);
  await importRoster(DB, people);
  await DB.prepare("INSERT INTO person_roles (person_id, role) SELECT id, 'admin' FROM people WHERE registration_id = 'SA-10200'").run();
  const env = { DB, DEV_MODE: '1', CODE_PEPPER: 'local-dev-only', MAIL_FROM: 'dev@localhost' };
  if (process.env.TODAY) env.TODAY = process.env.TODAY;
  if (process.env.DEMO === '1') await seedDemo(DB);
  return env;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const env = await makeEnv();
  const handle = makeHandler(env);
  const port = Number(process.env.PORT || 8788);
  http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request(`http://localhost:${port}${req.url}`, {
      method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
    });
    const response = await handle(request);
    const headers = {};
    response.headers.forEach((v, k) => (headers[k] = v));
    res.writeHead(response.status, headers);
    res.end(Buffer.from(await response.arrayBuffer()));
  }).listen(port, () => console.log(`Umpire Education preview on http://localhost:${port}`));
}
