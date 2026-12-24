import test from 'node:test';
import assert from 'node:assert/strict';
import { app } from '../server.js';

async function serve(env, fetcher) {
  const server = app(env, fetcher);
  await new Promise((done) => server.listen(0, done));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}
const env = { LLM_API_KEY: 'k', LLM_MODEL: 'm', LLM_BASE_URL: 'http://model.invalid/v1' };
const post = (base, body) => fetch(`${base}/api/interpret`, { method: 'POST', body: JSON.stringify(body) });
const reply = (content) => async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }));

test('serves the app and refuses to leave the public folder', async () => {
  const { server, base } = await serve({});
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await fetch(`${base}/..%2fserver.js`)).status, 404);
  assert.equal((await post(base, { message: 'hi' })).status, 503);
  server.close();
});

test('passes on only the fields the resolver understands', async () => {
  const { server, base } = await serve(env, reply('```json\n{"type":"absence","personName":"Bilal","days":[3,42],"cover":"asha"}\n```'));
  const out = await (await post(base, { message: 'x' })).json();
  assert.deepEqual(out, { type: 'absence', personName: 'Bilal', days: [3], part: null, all: false });
  server.close();
});

test('a yes is ignored when nothing was asked', async () => {
  const { server, base } = await serve(env, reply('{"type":"reply","answer":"yes"}'));
  assert.deepEqual(await (await post(base, { message: 'yes', waiting: false })).json(), { type: 'unclear' });
  server.close();
});

test('rate limit and size limit hold', async () => {
  const { server, base } = await serve(env, reply('{"type":"unclear"}'));
  assert.equal((await post(base, { message: 'a'.repeat(5000) })).status, 413);
  let last;
  for (let i = 0; i < 25; i += 1) last = (await post(base, { message: 'x' })).status;
  assert.equal(last, 429);
  server.close();
});
