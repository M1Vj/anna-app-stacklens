# StackLens for Anna

StackLens inspects any public website's technology stack, HTTP security headers, cookie flags, SEO/metadata hygiene, and competitor differences directly inside Anna with zero API keys and deterministic SHA-256 receipts. Open the workbench or mention `#stacklens` in chat.

| View | Tool | What it checks |
| --- | --- | --- |
| Tech Stack | `detect_tech_stack` | Matches 98 curated signatures across frameworks, CMS, ecommerce, CDNs, hosting, analytics, payments, JS libraries, auth, and monitoring from headers, HTML, scripts, links, and cookie names. Includes a one-click **Sample Site Audit**. |
| Security Headers | `audit_security_headers` | Grades HSTS, CSP, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, COOP, CORP, cookie security flags (`Secure`, `HttpOnly`, `SameSite`), info leaks, and HTTP-to-HTTPS redirect enforcement with concrete remediation headers. |
| SEO & Metadata | `audit_seo_metadata` | Audits `<title>`, meta description, canonical URL, meta robots and `X-Robots-Tag`, `/robots.txt`, OpenGraph, Twitter Cards, JSON-LD structured data, heading hierarchy, viewport, `<html lang>`, and `hreflang` tags. |
| Compare Sites | `compare_sites` | Benchmarks two public URLs side-by-side across shared vs. unique technologies, security grades, header posture, and SEO scores in one SHA-256 receipt. |
| Saved Receipts | App storage | Reopen, delete, or export up to 15 recent receipts stored in Anna Persistent Storage (180 KiB cap with ETag concurrency retry). |

## Local development

Requires Node.js 22 or newer (and [uv](https://docs.astral.sh/uv/getting-started/installation/) for `anna-app dev`).

```sh
npm ci --ignore-scripts
npm run build
npm run dev
```

Open the local harness URL printed by Anna and click **Sample Site Audit**.

```sh
npm run validate      # anna-app validate --strict
npm test              # offline stdio JSON-RPC + mountBundle UI + release tests
npm run test:live     # live public HTTPS verification against https://example.com
npm run pack:executa  # builds executas/stacklens-node/release/stacklens-1.0.0.tar.gz
```

## Architecture and security

- **`bundle/`**: Static SPA using the Anna App UI SDK (`tools.invoke`, `storage.get/set/delete`, `onThemeChange`). Zero external CDNs, CSP-compliant, light and dark themes, responsive down to 365 px.
- **`executas/stacklens-node/`**: Node 22 newline-delimited JSON-RPC 2.0 stdio Executa (`initialize`, `describe`, `health`, `invoke`). Zero runtime npm dependencies.
- **`executas/stacklens-skill/`**: Declarative skill guiding Anna to invoke StackLens tools before making claims about a site's stack, security posture, or SEO metadata.
- **SSRF & redaction**: Every URL and redirect hop is validated against private, loopback, link-local, metadata, reserved IPv4/IPv6, non-FQDN, and non-HTTP(S) rules, with DNS-pinned connections on live requests. Embedded credentials, sensitive query parameters, and cookie values are stripped before entering receipts or logs.
- **Tamper-evident receipts**: Every `stacklens_receipt_v1` receipt computes `receipt_sha256` as the SHA-256 hex digest of its canonicalized JSON body (excluding `receipt_sha256`). Export as `.json` or `.md` directly from any result panel.

## Publishing to Anna Developer Console

1. Run `npm run pack:executa` to build `executas/stacklens-node/release/stacklens-1.0.0.tar.gz`.
2. Sign in with `npm exec -- anna-app login`, then run `npm exec -- anna-app apps publish` to stage the listing, upload the SPA bundle and Executa archive, and cut version `1.0.0`.
3. For manual staging with pre-minted catalogue IDs, run `node scripts/set-tool-id.mjs TOOL_ID SKILL_ID` and re-run `npm run validate`.
