import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyReceiptHash } from '../executas/stacklens-node/core/receipt.ts';
import { startPlugin } from './stdio.mjs';

test('Live HTTPS inspection checks https://example.com over stdio across stack, security and SEO with verified SHA-256 receipts', { timeout: 45_000 }, async (t) => {
  const plugin = startPlugin(t, { offline: false });

  const stack = await plugin.invoke('detect_tech_stack', { url: 'https://example.com' });
  assert.equal(stack.data.http_status, 200);
  assert.ok(await verifyReceiptHash(stack));

  const security = await plugin.invoke('audit_security_headers', {
    url: 'https://example.com',
    check_https_redirect: false,
  });
  assert.equal(security.data.http_status, 200);
  assert.ok(typeof security.data.grade === 'string' && security.data.grade.length > 0);
  assert.ok(await verifyReceiptHash(security));

  const seo = await plugin.invoke('audit_seo_metadata', {
    url: 'https://example.com',
    check_robots_txt: false,
  });
  assert.equal(seo.data.http_status, 200);
  assert.match(seo.data.title ?? '', /Example Domain/i);
  assert.ok(await verifyReceiptHash(seo));

  await plugin.close();
  t.diagnostic(`example.com stack=${stack.data.total_detected} sec=${security.data.grade}(${security.data.security_score}) seo=${seo.data.grade}(${seo.data.seo_score}) receipt=${seo.receipt_sha256}`);
});
