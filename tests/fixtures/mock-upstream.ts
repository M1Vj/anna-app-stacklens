import type { FetchLike } from '../../executas/stacklens-node/core/types.ts';

export interface MockUpstreamStats {
  totalCalls: number;
  urlsFetched: string[];
}

const GITHUB_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>GitHub: Build and ship software on a collaborative platform</title>
  <meta name="description" content="Join the global developer community building, reviewing, and shipping secure software together with modern CI/CD workflows.">
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="https://github.com/">
  <link rel="alternate" hreflang="en" href="https://github.com/">
  <link rel="alternate" hreflang="ja" href="https://github.com/ja">
  <meta property="og:type" content="website">
  <meta property="og:title" content="GitHub: Where the world builds software">
  <meta property="og:description" content="Collaborative code hosting, security scanning, and automated workflows for teams.">
  <meta property="og:image" content="https://github.com/og-image.png">
  <meta property="og:url" content="https://github.com/">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="GitHub: Where the world builds software">
  <meta name="twitter:description" content="Collaborative code hosting and automated workflows.">
  <meta name="twitter:image" content="https://github.com/twitter-card.png">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"GitHub","url":"https://github.com"}</script>
  <script src="/_next/static/chunks/main.js"></script>
  <script src="https://js.stripe.com/v3/"></script>
  <script src="https://browser.sentry-cdn.com/7.0.0/bundle.min.js"></script>
  <script src="https://www.googletagmanager.com/gtag/js?id=G-ABC12345"></script>
</head>
<body>
  <main>
    <h1>Build and ship software faster</h1>
    <h2>Automated security</h2>
    <h3>Dependency alerts</h3>
  </main>
  <script id="__NEXT_DATA__" type="application/json">{"props":{}}</script>
</body>
</html>`;

const VERCEL_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Vercel</title>
  <meta name="description" content="Short desc">
  <meta property="og:title" content="Vercel Frontend Cloud">
  <script src="/_next/static/chunks/app.js"></script>
  <script src="https://us.posthog.com/static/array.js"></script>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body>
  <h1>Develop</h1>
  <h1>Preview</h1>
  <h3>Skipped H2 Heading</h3>
</body>
</html>`;

const LEGACY_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="robots" content="noindex, nofollow">
  <script type="application/ld+json">{invalid-json</script>
</head>
<body>
  <p>Legacy portal without headings or metadata.</p>
</body>
</html>`;

export function createMockUpstreamFetch(): { fetchImpl: FetchLike; stats: MockUpstreamStats } {
  const stats: MockUpstreamStats = { totalCalls: 0, urlsFetched: [] };

  const fetchImpl: FetchLike = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    stats.totalCalls += 1;
    stats.urlsFetched.push(url);

    if (url === 'http://github.com/' && method === 'HEAD') {
      return new Response(null, { status: 301, headers: { location: 'https://github.com/' } });
    }
    if (url === 'https://github.com/robots.txt') {
      return new Response('User-agent: *\nAllow: /\nSitemap: https://github.com/sitemap.xml\n', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }
    if (url === 'https://github.com/' || url === 'https://github.com') {
      const headers = new Headers({
        'content-type': 'text/html; charset=utf-8',
        server: 'cloudflare',
        'cf-ray': '8abc1234-SJC',
        'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
        'content-security-policy': "default-src 'self'; script-src 'self' 'nonce-abc123'; object-src 'none'; frame-ancestors 'none'",
        'x-frame-options': 'DENY',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'permissions-policy': 'camera=(), microphone=(), geolocation=()',
        'cross-origin-opener-policy': 'same-origin',
        'cross-origin-resource-policy': 'same-origin',
      });
      headers.append('set-cookie', '__cf_bm=super_secret_cookie_val_999; Path=/; Secure; HttpOnly; SameSite=Lax');
      return new Response(GITHUB_HTML, { status: 200, headers });
    }

    if (url === 'http://vercel.com/' && method === 'HEAD') {
      return new Response(null, { status: 308, headers: { location: 'https://vercel.com/' } });
    }
    if (url === 'https://vercel.com/robots.txt') {
      return new Response('User-agent: *\nAllow: /\n', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      });
    }
    if (url === 'https://vercel.com/' || url === 'https://vercel.com') {
      const headers = new Headers({
        'content-type': 'text/html; charset=utf-8',
        server: 'nginx/1.24.0',
        'x-powered-by': 'Next.js',
        'x-vercel-id': 'sfo1::12345',
        'x-vercel-cache': 'HIT',
        'strict-transport-security': 'max-age=3600',
        'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'",
        'x-content-type-options': 'nosniff',
      });
      headers.append('set-cookie', 'ph_phc_session=secret_posthog_val_123; Path=/');
      return new Response(VERCEL_HTML, { status: 200, headers });
    }

    if (url === 'http://legacy.example.org/' && method === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (url === 'https://legacy.example.org/robots.txt') {
      return new Response('User-agent: *\nDisallow: /\n', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      });
    }
    if (url === 'https://legacy.example.org/' || url === 'https://legacy.example.org') {
      return new Response(LEGACY_HTML, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          server: 'Apache/2.4.57',
          'x-powered-by': 'PHP/8.2',
        },
      });
    }

    if (url === 'https://ssrf-redirect.example.org/jump') {
      return new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      });
    }

    if (url.startsWith('https://query-token.example.org/')) {
      return new Response('<!doctype html><html lang="en"><head><title>Token Test Page</title></head><body><h1>OK</h1></body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }

    return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } });
  };

  return { fetchImpl, stats };
}
