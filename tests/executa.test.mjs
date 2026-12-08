import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyReceiptHash } from '../executas/stacklens-node/core/receipt.ts';
import protocol from '../executas/stacklens-node/protocol.json' with { type: 'json' };
import { startPlugin } from './stdio.mjs';

test('Given a fresh stdio Executa, initialize, describe, health and concurrent requests work', { timeout: 10_000 }, async (t) => {
  const plugin = startPlugin(t);
  const handshake = await plugin.rpc('initialize', { protocolVersion: '2.0', capabilities: {} });
  assert.equal(handshake.result.protocolVersion, '2.0');
  assert.equal(handshake.result.server_info.name, 'stacklens-node');
  assert.deepEqual(handshake.result.capabilities, {});

  const describe = (await plugin.rpc('describe')).result;
  assert.deepEqual(describe, protocol);
  assert.deepEqual(
    describe.tools.map(({ name }) => name),
    ['detect_tech_stack', 'audit_security_headers', 'audit_seo_metadata', 'compare_sites'],
  );

  const [h1, d1, h2] = await Promise.all([
    plugin.rpc('health'),
    plugin.rpc('describe'),
    plugin.rpc('health'),
  ]);
  assert.equal(h1.result.status, 'ready');
  assert.equal(h2.result.status, 'ready');
  assert.equal(d1.result.tools.length, 4);

  const stats = JSON.parse(await plugin.close());
  assert.equal(stats.totalCalls, 0);
});

test('Given malformed JSON-RPC frames and invalid arguments, Executa returns JSON-RPC errors without crashing', { timeout: 10_000 }, async (t) => {
  const plugin = startPlugin(t);
  assert.equal((await plugin.write('{not-json', null)).error.code, -32700);
  assert.equal((await plugin.write('null', null)).error.code, -32600);
  assert.equal((await plugin.rpc('initialize', { protocolVersion: '1.0' })).error.code, -32602);
  assert.equal((await plugin.rpc('unknown_method')).error.code, -32601);
  assert.equal((await plugin.rpc('invoke', { tool: '__proto__', arguments: {} })).error.code, -32601);
  assert.equal((await plugin.rpc('invoke', { tool: 'detect_tech_stack', arguments: {} })).error.code, -32602);
  assert.equal((await plugin.rpc('invoke', { tool: 'audit_security_headers', arguments: { url: 'https://github.com', extra: 1 } })).error.code, -32602);
  assert.equal((await plugin.rpc('invoke', { tool: 'compare_sites', arguments: { url_a: 'https://github.com' } })).error.code, -32602);
  assert.equal((await plugin.rpc('health', [])).error.code, -32602);
  assert.equal((await plugin.rpc('health')).result.status, 'ready');
  await plugin.close();
});

test('Given a rich public site, detect_tech_stack identifies stack signatures, strips cookie values, and verifies SHA-256 receipt', { timeout: 10_000 }, async (t) => {
  const plugin = startPlugin(t);
  const receipt = await plugin.invoke('detect_tech_stack', {
    url: 'https://github.com',
    timestamp_utc: '2026-12-08T12:00:00Z',
  });
  assert.equal(receipt.status, 'pass');
  const slugs = receipt.data.technologies.map((tech) => tech.slug);
  assert.ok(slugs.includes('nextjs'));
  assert.ok(slugs.includes('cloudflare'));
  assert.ok(slugs.includes('stripe'));
  assert.ok(slugs.includes('sentry'));
  assert.ok(slugs.includes('google-analytics-4'));
  assert.deepEqual(receipt.data.cookie_names, ['__cf_bm']);

  const serialized = JSON.stringify(receipt);
  assert.doesNotMatch(serialized, /super_secret_cookie_val_999/);
  assert.ok(await verifyReceiptHash(receipt));
  assert.equal(await verifyReceiptHash({ ...receipt, summary: 'tampered' }), false);
  await plugin.close();
});

test('Given hardened vs weak sites, audit_security_headers grades headers, cookie flags, info leaks and remediation', { timeout: 10_000 }, async (t) => {
  const plugin = startPlugin(t);

  const hardened = await plugin.invoke('audit_security_headers', {
    url: 'https://github.com',
    timestamp_utc: '2026-12-08T12:00:00Z',
  });
  assert.equal(hardened.status, 'pass');
  assert.equal(hardened.data.grade, 'A+');
  assert.equal(hardened.data.security_score, 100);
  assert.equal(hardened.data.https_enforced, true);
  assert.equal(hardened.data.cookies_audited.length, 1);
  assert.equal(hardened.data.cookies_audited[0].secure, true);
  assert.equal(hardened.data.cookies_audited[0].http_only, true);
  assert.equal(hardened.data.cookies_audited[0].same_site, 'Lax');
  assert.doesNotMatch(JSON.stringify(hardened), /super_secret_cookie_val_999/);
  assert.ok(await verifyReceiptHash(hardened));

  const weak = await plugin.invoke('audit_security_headers', {
    url: 'https://vercel.com',
    timestamp_utc: '2026-12-08T12:00:00Z',
  });
  assert.ok(weak.data.security_score < 60);
  assert.ok(weak.findings.some((f) => f.id === 'SEC_HEADER_WEAK_HSTS_MAX_AGE'));
  assert.ok(weak.findings.some((f) => f.id === 'SEC_HEADER_WEAK_CSP'));
  assert.ok(weak.findings.some((f) => f.id === 'SEC_COOKIE_MISSING_SECURE'));
  assert.ok(weak.findings.some((f) => f.id === 'SEC_INFO_LEAK_SERVER_VERSION'));
  assert.ok(weak.findings.some((f) => f.id === 'SEC_INFO_LEAK_X_POWERED_BY'));
  assert.ok(weak.data.remediation_headers['Permissions-Policy']);
  assert.ok(weak.data.headers_to_remove.includes('X-Powered-By'));
  assert.doesNotMatch(JSON.stringify(weak), /secret_posthog_val_123/);
  assert.ok(await verifyReceiptHash(weak));

  const legacy = await plugin.invoke('audit_security_headers', {
    url: 'https://legacy.example.org',
  });
  assert.equal(legacy.status, 'fail');
  assert.equal(legacy.data.grade, 'F');
  assert.equal(legacy.data.https_redirect_status, 'missing');
  assert.ok(legacy.findings.some((f) => f.id === 'SEC_HEADER_MISSING_HSTS'));
  assert.ok(legacy.findings.some((f) => f.id === 'SEC_HEADER_MISSING_CSP'));
  await plugin.close();
});

test('Given complete vs incomplete HTML pages, audit_seo_metadata audits tags, OpenGraph, Twitter, JSON-LD, headings and robots.txt', { timeout: 10_000 }, async (t) => {
  const plugin = startPlugin(t);

  const strong = await plugin.invoke('audit_seo_metadata', {
    url: 'https://github.com',
    timestamp_utc: '2026-12-08T12:00:00Z',
  });
  assert.equal(strong.status, 'pass');
  assert.equal(strong.data.grade, 'A+');
  assert.equal(strong.data.seo_score, 100);
  assert.equal(strong.data.canonical_url, 'https://github.com/');
  assert.equal(strong.data.html_lang, 'en');
  assert.equal(strong.data.hreflang_tags.length, 2);
  assert.equal(strong.data.open_graph['og:type'], 'website');
  assert.equal(strong.data.twitter_card['twitter:card'], 'summary_large_image');
  assert.deepEqual(strong.data.json_ld_types, ['Organization']);
  assert.equal(strong.data.robots_txt.present, true);
  assert.deepEqual(strong.data.robots_txt.sitemaps, ['https://github.com/sitemap.xml']);
  assert.ok(await verifyReceiptHash(strong));

  const legacy = await plugin.invoke('audit_seo_metadata', {
    url: 'https://legacy.example.org',
  });
  assert.equal(legacy.status, 'fail');
  assert.equal(legacy.data.noindex_detected, true);
  assert.equal(legacy.data.json_ld_invalid_count, 1);
  assert.equal(legacy.data.robots_txt.blocks_all_crawlers, true);
  assert.ok(legacy.findings.some((f) => f.id === 'SEO_MISSING_TITLE'));
  assert.ok(legacy.findings.some((f) => f.id === 'SEO_NOINDEX_DIRECTIVE'));
  assert.ok(legacy.findings.some((f) => f.id === 'SEO_INVALID_JSON_LD'));
  assert.ok(await verifyReceiptHash(legacy));
  await plugin.close();
});

test('Given two public URLs, compare_sites produces side-by-side diffs and deterministic SHA-256 receipts', { timeout: 10_000 }, async (t) => {
  const plugin = startPlugin(t);
  const args = {
    url_a: 'https://github.com',
    url_b: 'https://vercel.com',
    timestamp_utc: '2026-12-08T12:00:00Z',
  };

  const first = await plugin.invoke('compare_sites', args);
  const second = await plugin.invoke('compare_sites', args);

  assert.equal(first.receipt_sha256, second.receipt_sha256);
  assert.equal(first.target_hash, second.target_hash);
  assert.ok(first.data.tech_diff.shared.includes('Next.js'));
  assert.ok(first.data.tech_diff.only_in_a.includes('Cloudflare'));
  assert.ok(first.data.tech_diff.only_in_b.includes('PostHog'));
  assert.equal(first.data.security_diff.winner, 'site_a');
  assert.equal(first.data.seo_diff.winner, 'site_a');
  assert.ok(first.data.security_diff.score_delta > 0);
  assert.ok(await verifyReceiptHash(first));
  await plugin.close();
});

test('Given SSRF targets, redirect-to-metadata, and credentials/tokens in URLs, StackLens blocks SSRF and redacts secrets', { timeout: 10_000 }, async (t) => {
  const plugin = startPlugin(t);
  const ssrfTargets = [
    'http://localhost:8080/admin',
    'http://127.0.0.1/secret',
    'http://10.0.0.5/internal',
    'http://172.16.0.10/db',
    'http://192.168.1.1/router',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/loopback',
    'http://[fc00::1]/ula',
    'http://[fe80::1]/link-local',
    'file:///etc/passwd',
    'ftp://example.com/archive.tar',
    'https://alice:topSecretPass99@example.com/private?token=tok_secret_xyz123',
  ];

  for (const target of ssrfTargets) {
    const res = await plugin.rpc('invoke', { tool: 'detect_tech_stack', arguments: { url: target } });
    assert.equal(res.error, undefined);
    assert.equal(res.result.success, false, `Expected SSRF block for ${target}`);
    assert.doesNotMatch(res.result.error, /topSecretPass99|tok_secret_xyz123|alice:/);
  }

  // Redirect-hop SSRF blocked after first public hop
  const redirectRes = await plugin.rpc('invoke', {
    tool: 'detect_tech_stack',
    arguments: { url: 'https://ssrf-redirect.example.org/jump' },
  });
  assert.equal(redirectRes.result.success, false);
  assert.match(redirectRes.result.error, /Blocked non-public IPv4/);

  // Sensitive query params on valid public URL are redacted in the receipt
  const tokenReceipt = await plugin.invoke('detect_tech_stack', {
    url: 'https://query-token.example.org/?api_key=sk_live_secret_999&token=tok_hidden_123',
    timestamp_utc: '2026-12-08T12:00:00Z',
  });
  const serialized = JSON.stringify(tokenReceipt);
  assert.doesNotMatch(serialized, /sk_live_secret_999|tok_hidden_123/);
  assert.match(serialized, /(?:\[|%5B)REDACTED(?:\]|%5D)/);
  assert.ok(await verifyReceiptHash(tokenReceipt));

  const stats = JSON.parse(await plugin.close());
  assert.deepEqual(stats.urlsFetched, [
    'https://ssrf-redirect.example.org/jump',
    'https://query-token.example.org/?api_key=sk_live_secret_999&token=tok_hidden_123',
  ]);
});
