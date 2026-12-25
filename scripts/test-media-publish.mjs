// 실행: node scripts/test-media-publish.mjs
import assert from 'node:assert/strict';
import { mediaPublish } from '../src/lib/instagram/mediaPublish.ts';

const notReady = { error: { code: 9007, message: 'Media ID is not available' } };
async function run(responses) {
  let calls = 0;
  globalThis.fetch = async () => ({ json: async () => responses[Math.min(calls++, responses.length - 1)] });
  const data = await mediaPublish('https://example.test', {}, [1, 1, 1]);
  return { data, calls };
}

assert.deepEqual(await run([{ id: '1' }]), { data: { id: '1' }, calls: 1 });
assert.deepEqual(await run([notReady, { id: '2' }]), { data: { id: '2' }, calls: 2 });
assert.deepEqual(await run([notReady]), { data: notReady, calls: 4 });
const other = { error: { code: 190, message: 'token expired' } };
assert.deepEqual(await run([other]), { data: other, calls: 1 });
console.log('ok');
