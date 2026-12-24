// 規格（2026-12-25）：GET /leaderboard 不回裝置代碼，只回由它單向算出的公開代碼；
// 拿公開代碼當裝置代碼送分會被拒絕，所以看得到排行榜的人不能用別人的名義送分。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';

function database(t) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  t.after(() => sqlite.close());
  return { DB: { prepare(sql) {
    const statement = sqlite.prepare(sql);
    let args = [];
    return {
      bind(...values) { args = values; return this; },
      async first() { return statement.get(...args) || null; },
      async all() { return { results: statement.all(...args) }; },
      async run() { return { meta: { changes: statement.run(...args).changes } }; }
    };
  } } };
}
const get = path => new Request('https://api.example' + path, { headers: { Origin: 'https://onholdlab.com' } });
const post = data => new Request('https://api.example/scores', { method: 'POST', headers: { Origin: 'https://onholdlab.com' }, body: JSON.stringify(data) });
const code = id => 'p_' + createHash('sha256').update('ohl-board:' + id).digest('hex').slice(0, 24);

test('排行榜回公開代碼，不回裝置代碼', async t => {
  const env = database(t);
  assert.equal((await worker.fetch(post({ game: 'survive', name: '玩家', score: 10, device: 'device-secret-1' }), env)).status, 201);
  const text = await (await worker.fetch(get('/leaderboard?game=survive'), env)).text();
  assert.doesNotMatch(text, /device-secret-1/);
  assert.deepEqual(JSON.parse(text), [{ name: '玩家', score: 10, device: code('device-secret-1') }]);
});

test('拿榜上的公開代碼送分會被拒絕，原本的人不受影響', async t => {
  const env = database(t);
  await worker.fetch(post({ game: 'survive', name: '本人', score: 10, device: 'device-secret-1' }), env);
  const [row] = await (await worker.fetch(get('/leaderboard?game=survive'), env)).json();
  assert.equal((await worker.fetch(post({ game: 'survive', name: '冒名', score: 999, device: row.device }), env)).status, 400);
  assert.deepEqual(await (await worker.fetch(get('/leaderboard?game=survive'), env)).json(), [{ name: '本人', score: 10, device: code('device-secret-1') }]);
});
