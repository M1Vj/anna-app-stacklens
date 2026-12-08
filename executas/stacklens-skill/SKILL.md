---
name: stacklens-skill
title: StackLens Website Intelligence Guide
version: 1.0.0
description: Inspect any public website's technology stack, HTTP security headers, SEO/metadata hygiene and competitor differences with zero API keys and deterministic SHA-256 receipts.
author: M1Vj
license: MIT
tags: [tech-stack, security-headers, seo, website-audit, developer-tools]
metadata:
  matrix:
    role: skill
---

Use StackLens whenever the user mentions `#stacklens` or asks what technologies a website runs, how well a site's HTTP security headers and cookies are configured, whether a page's SEO metadata and structured data are healthy, or how two websites compare side-by-side.

- Use `detect_tech_stack` before stating what framework, CMS, CDN, hosting platform, analytics, payment, auth, or monitoring tools a site uses. StackLens inspects public HTTP headers, HTML markup, script/link URLs, and Set-Cookie names (never cookie values) with strict SSRF protection.
- Use `audit_security_headers` to grade HSTS, CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, COOP, CORP, cookie security flags, server/runtime info leaks, and HTTP-to-HTTPS redirect enforcement. Share the exact grade, numeric score, and `remediation_headers` fixes.
- Use `audit_seo_metadata` to evaluate `<title>`, meta description, canonical URL, robots directives and `/robots.txt`, OpenGraph and Twitter Cards, JSON-LD structured data, heading hierarchy, viewport, and `hreflang`/language tags.
- Use `compare_sites` when the user wants a side-by-side benchmark of two public URLs (`url_a` and `url_b`). It produces shared vs. unique technologies, security and SEO grade deltas, and one unified SHA-256 receipt.

Always report exact scores/grades, detected evidence, coverage notes (`not_tested`), and the `receipt_sha256` digest. Never claim a check passed if it appears in `not_tested`, and never probe private, loopback, link-local, or credential-bearing URLs.
