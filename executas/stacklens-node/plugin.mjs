import { createInterface } from 'node:readline';
import {
  auditSecurityHeaders,
  auditSeoMetadata,
  compareSites,
  createGuardedFetch,
  detectTechStack,
  InvalidInputError,
  redactSensitiveText,
  StackLensError,
  validateToolInput,
} from './core/index.ts';

const version = '1.0.0';
const name = 'stacklens-node';
const timeout = 65;
const maxFrameBytes = 16 * 1024 * 1024;
const maxResultBytes = 3 * 1024 * 1024;

function parameter(paramName, type, description, details = {}) {
  return { name: paramName, type, description, required: false, ...details };
}

const manifest = {
  name,
  version,
  display_name: 'StackLens Inspector',
  author: 'M1Vj',
  license: 'MIT',
  description: 'Inspect any public website technology stack, HTTP security headers, cookie flags, SEO/metadata hygiene and competitor diffs with deterministic SHA-256 receipts.',
  category: 'developer-tools',
  runtime: { type: 'node', min_version: '22.0.0' },
  tools: [
    {
      name: 'detect_tech_stack',
      timeout,
      description: 'Identify frameworks, CMS platforms, CDNs, hosting providers, analytics tags, payments, auth and monitoring libraries from a public HTTP(S) URL with SSRF protection.',
      parameters: [
        parameter('url', 'string', 'Public HTTP(S) URL to inspect (for example https://example.com).', { required: true }),
        parameter('timestamp_utc', 'string', 'Optional ISO-8601 UTC timestamp for deterministic receipt hashing.'),
      ],
    },
    {
      name: 'audit_security_headers',
      timeout,
      description: 'Grade HSTS, CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, COOP, CORP, cookie flags and HTTPS redirect posture with concrete remediation fixes.',
      parameters: [
        parameter('url', 'string', 'Public HTTP(S) URL to audit (for example https://example.com).', { required: true }),
        parameter('check_https_redirect', 'boolean', 'Probe port 80 for HTTP-to-HTTPS redirect enforcement. Defaults to true.'),
        parameter('timestamp_utc', 'string', 'Optional ISO-8601 UTC timestamp for deterministic receipt hashing.'),
      ],
    },
    {
      name: 'audit_seo_metadata',
      timeout,
      description: 'Audit <title>, meta description, canonical link, robots directives, robots.txt, OpenGraph, Twitter Cards, JSON-LD structured data, headings and hreflang/language tags.',
      parameters: [
        parameter('url', 'string', 'Public HTTP(S) URL to audit (for example https://example.com).', { required: true }),
        parameter('check_robots_txt', 'boolean', 'Fetch /robots.txt to check crawl directives and declared sitemaps. Defaults to true.'),
        parameter('timestamp_utc', 'string', 'Optional ISO-8601 UTC timestamp for deterministic receipt hashing.'),
      ],
    },
    {
      name: 'compare_sites',
      timeout,
      description: 'Compare two public HTTP(S) websites side-by-side across technology stack, security header grade and SEO posture in a single deterministic SHA-256 receipt.',
      parameters: [
        parameter('url_a', 'string', 'First public HTTP(S) URL (Site A).', { required: true }),
        parameter('url_b', 'string', 'Second public HTTP(S) URL (Site B).', { required: true }),
        parameter('check_https_redirect', 'boolean', 'Probe port 80 for HTTP-to-HTTPS redirect enforcement on both sites. Defaults to true.'),
        parameter('check_robots_txt', 'boolean', 'Fetch /robots.txt for both sites. Defaults to true.'),
        parameter('timestamp_utc', 'string', 'Optional ISO-8601 UTC timestamp for deterministic receipt hashing.'),
      ],
    },
  ],
};

const tools = new Map(Object.entries({
  detect_tech_stack: detectTechStack,
  audit_security_headers: auditSecurityHeaders,
  audit_seo_metadata: auditSeoMetadata,
  compare_sites: compareSites,
}));

const statusLabel = { fail: 'Audit findings', partial: 'Partial coverage', pass: 'Checks passed' };
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const guardedFetch = createGuardedFetch();

function wireError(code, message) {
  return { error: { code, message } };
}

function timedOut() {
  return { result: { success: false, error: 'Website audit timed out. Retry or check if the target responds slowly.' } };
}

let activeInvocations = 0;

async function invoke(params) {
  const run = tools.get(params.tool);
  if (!run) return wireError(-32601, 'Unknown StackLens tool.');
  const args = params.arguments;
  try {
    validateToolInput(params.tool, args);
  } catch (error) {
    if (!(error instanceof InvalidInputError)) throw error;
    return wireError(-32602, redactSensitiveText(error.message).slice(0, 300));
  }

  if (activeInvocations >= 4) {
    return { result: { success: false, error: 'StackLens is busy. Retry after another audit finishes.' } };
  }

  activeInvocations++;
  const now = Date.now();
  const remaining = Number.isFinite(params.deadline_ms) ? params.deadline_ms - now - 1500 : 58_000;
  const deadline = AbortSignal.timeout(Math.max(1, Math.min(remaining, 58_000)));
  const baseFetch = process.env.STACKLENS_USE_GLOBAL_FETCH === '1' ? globalThis.fetch : guardedFetch;

  try {
    const receipt = await run(args, {
      fetchImpl: (url, options) => {
        deadline.throwIfAborted();
        const signal = options?.signal ? AbortSignal.any([deadline, options.signal]) : deadline;
        return baseFetch(url, { ...options, signal });
      },
    });
    if (deadline.aborted) return timedOut();

    const errorCount = receipt.findings.filter((f) => f.severity === 'error').length;
    const warnCount = receipt.findings.filter((f) => f.severity === 'warning').length;
    const display = `**StackLens · ${statusLabel[receipt.status]}**\n\n`
      + `${receipt.summary}\n\n`
      + `${errorCount} error(s) · ${warnCount} warning(s) · ${receipt.not_tested.length} coverage note(s)\n\n`
      + `Receipt SHA-256 \`${receipt.receipt_sha256}\``;
    const data = { receipt, _display: { blocks: [{ type: 'markdown', text: display }] } };
    if (Buffer.byteLength(JSON.stringify(data)) > maxResultBytes) {
      return { result: { success: false, error: 'The receipt exceeds the inline size limit.' } };
    }
    return { result: { success: true, data, duration_ms: Date.now() - now } };
  } catch (error) {
    if (deadline.aborted) return timedOut();
    if (error instanceof StackLensError) {
      return { result: { success: false, error: redactSensitiveText(error.message).slice(0, 400) } };
    }
    throw error;
  } finally {
    activeInvocations--;
  }
}

async function dispatch(method, params) {
  switch (method) {
    case 'initialize':
      if (params.protocolVersion !== '2.0') return wireError(-32602, 'Expected protocol version 2.0.');
      return { result: { protocolVersion: '2.0', server_info: { name, version }, capabilities: {} } };
    case 'describe':
      return { result: manifest };
    case 'health':
      return { result: { status: 'ready', message: '', details: {} } };
    case 'invoke':
      return invoke(params);
    default:
      return wireError(-32601, 'Method not found.');
  }
}

function send(id, payload) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...payload })}\n`);
}

async function handleLine(line) {
  if (Buffer.byteLength(line) > maxFrameBytes) {
    return send(null, wireError(-32600, 'Request frame is too large.'));
  }
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    return send(null, wireError(-32700, 'Invalid JSON.'));
  }
  const id = request?.id;
  const validId = id === undefined || id === null || typeof id === 'string' || Number.isFinite(id);
  if (!isObject(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string' || !validId) {
    return send(null, wireError(-32600, 'Invalid JSON-RPC request.'));
  }
  if (id === undefined) return;
  if (request.params !== undefined && !isObject(request.params)) {
    return send(id, wireError(-32602, 'Expected named parameters.'));
  }
  try {
    send(id, await dispatch(request.method, request.params ?? {}));
  } catch {
    process.stderr.write('[stacklens] Unexpected invocation failure.\n');
    send(id, wireError(-32603, 'Internal StackLens error.'));
  }
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', (line) => {
  if (line.trim()) void handleLine(line);
});
