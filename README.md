# StackLens for Anna

Open **`bundle/index.html` directly in a browser** to edit page titles and share previews for free. Keep the bundle files together. No server, install, account, Anna connection, AI, payment or Anna Energy is needed for editing and export.

1. Edit the coastal journal example or choose **Start blank**. Replace the example URLs before publishing.
2. Write the page title and meta description. The 60 and 160 character guides are rough prompts. Real snippets vary by device, search query and platform.
3. Enter an optional canonical page address and share image address. Use public HTTP or HTTPS URLs without credentials. Invalid entries are marked and omitted. **Customize the shared link** overrides the page text for social cards and lets you describe the image.
4. Use **View HTML**, **Copy tags** or **Save .txt**. Replace matching tags in your page’s `<head>` to avoid duplicates. If clipboard access or downloads are blocked, select and copy the generated HTML manually.

The editor treats input as text, escapes HTML, and generates title, description, canonical, Open Graph and Twitter Card tags from populated fields. It never loads entered URLs, runs pasted HTML, tracks edits or saves drafts to app storage. The coastal illustration is bundled artwork and stays out of the export. Paths and query parameters in valid URLs **are** exported. Remove private values before sharing. Reloading starts a fresh example.

## Separate Anna workbench

Inside Anna, expand **Website audits in Anna** and choose **Open Anna workbench**. The existing tools require a connected host. Live audits use the network and receipt history uses Anna storage. Anna Energy rules may apply outside the editor. Draft fields do not populate audit forms.

| View | Tool | What it checks |
| --- | --- | --- |
| Tech Stack | `detect_tech_stack` | Matches 98 curated signatures across frameworks, CMS, ecommerce, CDNs, hosting, analytics, payments, JS libraries, auth, and monitoring from headers, HTML, scripts, links, and cookie names. Includes a one-click **Sample Site Audit**. |
| Security Headers | `audit_security_headers` | Grades HSTS, CSP, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, COOP, CORP, cookie security flags (`Secure`, `HttpOnly`, `SameSite`), info leaks, and HTTP-to-HTTPS redirect enforcement with concrete remediation headers. |
| SEO & Metadata | `audit_seo_metadata` | Audits `<title>`, meta description, canonical URL, meta robots and `X-Robots-Tag`, `/robots.txt`, OpenGraph, Twitter Cards, JSON-LD structured data, heading hierarchy, viewport, `<html lang>`, and `hreflang` tags. |
| Compare Sites | `compare_sites` | Benchmarks two public URLs side-by-side across shared vs. unique technologies, security grades, header posture, and SEO scores in one SHA-256 receipt. |
| Saved Receipts | App storage | Reopen, delete, or export up to 15 recent receipts stored in Anna Persistent Storage (180 KiB cap with ETag concurrency retry). |

## Local development

Development and automated tests require Node.js 22 or newer. The Anna harness also requires [uv](https://docs.astral.sh/uv/getting-started/installation/).

```sh
npm ci --ignore-scripts
node --test tests/editor.test.mjs
npm run build
npm run dev
```

Open the local harness URL printed by Anna. It starts in the same editor.

```sh
npm run validate      # anna-app validate --strict
npm test              # offline stdio JSON-RPC + mountBundle UI + release tests
npm run test:live     # live public HTTPS verification against https://example.com
npm run pack:executa  # builds executas/stacklens-node/release/stacklens-1.0.0.tar.gz
```

## Architecture and security

- **`bundle/`**: Static HTML, CSS and a local editor script. Only the separately opened workbench imports the Anna App UI SDK (`tools.invoke`, `storage.get/set/delete`, `onThemeChange`).
- **`executas/stacklens-node/`**: Node 22 newline-delimited JSON-RPC 2.0 stdio Executa (`initialize`, `describe`, `health`, `invoke`). Zero runtime npm dependencies.
- **`executas/stacklens-skill/`**: Declarative skill guiding Anna to invoke StackLens tools before making claims about a site's stack, security posture, or SEO metadata.
- **SSRF & redaction**: Every URL and redirect hop is validated against private, loopback, link-local, metadata, reserved IPv4/IPv6, non-FQDN, and non-HTTP(S) rules, with DNS-pinned connections on live requests. Embedded credentials, sensitive query parameters, and cookie values are stripped before entering receipts or logs.
- **Tamper-evident receipts**: Every `stacklens_receipt_v1` receipt computes `receipt_sha256` as the SHA-256 hex digest of its canonicalized JSON body (excluding `receipt_sha256`). Export as `.json` or `.md` directly from any result panel.

## Publishing to Anna Developer Console

1. Run `npm run pack:executa` to build `executas/stacklens-node/release/stacklens-1.0.0.tar.gz`.
2. Sign in with `npm exec -- anna-app login`, then run `npm exec -- anna-app apps publish` to stage the listing, upload the SPA bundle and Executa archive, and cut version `1.0.0`.
3. For manual staging with pre-minted catalogue IDs, run `node scripts/set-tool-id.mjs TOOL_ID SKILL_ID` and re-run `npm run validate`.
