import assert from 'node:assert/strict';
import test from 'node:test';
import { previewFor } from '../src/site.js';

test('link descriptions use registered codes, official names and no Nations placeholder', async t => {
  const origin = 'https://example.org';
  const hash = 'd4840cd42ec531a31b77939e4f10f9b6b474bf03e68f03e376ec72c7222dee7c';
  const key = 'custom:db68f0f57b3439b72d2858833ae1437693b1150e4ebcdf2b7daced3b1b469151';
  t.mock.method(globalThis, 'fetch', async url => Response.json(
    url.endsWith('/v1/map-codes') ? { codes: { [hash]: '6451' } } : { pages: {}, aliases: {} },
  ));
  async function preview(path, row) {
    const url = new URL('/wod-replay-player/' + path, origin);
    const data = { card: true, frames: 900, mode: '1v1', players: '["Blue","Red"]', ...row };
    const env = { DB: { prepare: () => ({ bind: () => ({ first: async () => data }) }) } };
    return previewFor(url, origin, url.pathname.slice('/wod-replay-player/'.length), env);
  }
  const replay = 'r/0123456789abcdef';
  assert.equal((await preview(replay, { map: '55' })).description, '1v1 · Zolamare 55 · 0:30');
  assert.equal((await preview(replay, { custom: 2 })).description, 'Nations · 0:30');
  assert.equal((await preview(replay, { mapKey: key })).description, '1v1 · 6451 · 0:30');
  assert.equal((await preview(replay, { map: '55', mode: 'KOTH 2P' })).description, 'King of the Hill · Zolamare 55 · 0:30');
  assert.equal((await preview(replay, { map: '55', mode: 'KOTH 3P', players: '["A","B","C"]' })).title, '3-player King of the Hill');
  const draft = await preview('drafting?match=722fcd24-3291-4382-b04f-bedfd88e7500', {
    map: key, label: '#db68f0f57b',
    players: JSON.stringify([{ team: 0, name: 'Blue' }, { team: 1, name: 'Red' }]),
  });
  assert.equal(draft.description, '6451 · 0:30');
});
