import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/worker.js';

async function rpc(method, params, version) {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'user-agent': 'Claude-User',
  };
  if (version !== undefined) headers['mcp-protocol-version'] = version;
  const res = await worker.fetch(
    new Request('https://worker.test/mcp', {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
  );
  return { status: res.status, text: await res.text() };
}

test('initialize negotiates 2026-07-28 to 2025-11-25 cleanly', async () => {
  const r = await rpc(
    'initialize',
    {
      protocolVersion: '2026-07-28',
      capabilities: {},
      clientInfo: { name: 'test-client', version: '1.0.0' },
    },
    '2026-07-28'
  );
  assert.equal(r.status, 200, r.text);
  const parsed = JSON.parse(r.text);
  assert.equal(parsed.result.protocolVersion, '2025-11-25');
  assert.equal(parsed.result.serverInfo.name, 'usaspending-federal-contracts-grants-mcp');
});

test('tools/list serves 2026-07-28 and includes title + all 3 annotations on every tool', async () => {
  const r = await rpc('tools/list', {}, '2026-07-28');
  assert.equal(r.status, 200, r.text);
  const parsed = JSON.parse(r.text);
  assert.equal(parsed.result.tools.length, 5);
  for (const t of parsed.result.tools) {
    assert.ok(t.title && t.title.length > 0, `missing title on ${t.name}`);
    assert.equal(t.annotations?.readOnlyHint, true, `readOnlyHint missing on ${t.name}`);
    assert.equal(t.annotations?.destructiveHint, false, `destructiveHint missing on ${t.name}`);
    assert.equal(t.annotations?.openWorldHint, true, `openWorldHint missing on ${t.name}`);
  }
});

test('known protocol versions (2025-11-25, 2025-06-18, 2025-03-26) and omitted header return 200', async () => {
  for (const v of ['2025-11-25', '2025-06-18', '2025-03-26', undefined]) {
    const r = await rpc('tools/list', {}, v);
    assert.equal(r.status, 200, `${v}: ${r.text}`);
  }
});

test('malformed and unknown older protocol versions return 400', async () => {
  for (const v of ['2026-7-28', 'latest', '2026-07-28x', '2024-01-01']) {
    const r = await rpc('tools/list', {}, v);
    assert.equal(r.status, 400, `${v}: ${r.text}`);
    assert.match(r.text, /Unsupported protocol version/, v);
  }
});
