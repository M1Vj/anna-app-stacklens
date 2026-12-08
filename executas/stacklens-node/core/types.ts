export type FindingSeverity = 'error' | 'warning' | 'info';

export type StackLensStatus = 'pass' | 'fail' | 'partial';

export type StackLensToolName =
  | 'detect_tech_stack'
  | 'audit_security_headers'
  | 'audit_seo_metadata'
  | 'compare_sites';

export interface StackLensFinding {
  id: string;
  severity: FindingSeverity;
  locator: string;
  message: string;
  remediation: string;
}

export interface NotTestedItem {
  item: string;
  reason: string;
}

export interface StackLensReceiptV1<
  TData extends Record<string, unknown> = Record<string, unknown>,
> {
  schema_version: 'stacklens_receipt_v1';
  tool: StackLensToolName;
  timestamp_utc: string;
  target_hash: string;
  status: StackLensStatus;
  summary: string;
  data: TData;
  findings: StackLensFinding[];
  not_tested: NotTestedItem[];
  receipt_sha256: string;
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export type ResolveHostIpsFn = (hostname: string, signal?: AbortSignal) => Promise<string[]>;

export interface ToolExecutionOptions {
  fetchImpl?: FetchLike;
  resolveHostIps?: ResolveHostIpsFn;
}

export class StackLensError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = 'StackLensError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class InvalidInputError extends StackLensError {
  constructor(message: string, code = 'INVALID_INPUT') {
    super(code, message, 400);
    this.name = 'InvalidInputError';
  }
}

export class SsrfBlockedError extends StackLensError {
  constructor(message: string, code = 'SSRF_BLOCKED') {
    super(code, message, 403);
    this.name = 'SsrfBlockedError';
  }
}

export class OperationalFetchError extends StackLensError {
  constructor(
    message: string,
    statusCode: 502 | 504 = 502,
    code: 'OPERATIONAL_FETCH_ERROR' | 'OPERATIONAL_FETCH_TIMEOUT' = statusCode === 504
      ? 'OPERATIONAL_FETCH_TIMEOUT'
      : 'OPERATIONAL_FETCH_ERROR',
  ) {
    super(code, message, statusCode);
    this.name = 'OperationalFetchError';
  }
}

export class FetchLimitError extends StackLensError {
  constructor(
    code: 'MAX_BYTES_EXCEEDED' | 'MAX_REDIRECTS_EXCEEDED' | 'FETCH_TIMEOUT',
    message: string,
  ) {
    super(code, message, 422);
    this.name = 'FetchLimitError';
  }
}

export interface DetectTechStackInput {
  url: string;
  timestamp_utc?: string;
}

export interface AuditSecurityHeadersInput {
  url: string;
  check_https_redirect?: boolean;
  timestamp_utc?: string;
}

export interface AuditSeoMetadataInput {
  url: string;
  check_robots_txt?: boolean;
  timestamp_utc?: string;
}

export interface CompareSitesInput {
  url_a: string;
  url_b: string;
  check_https_redirect?: boolean;
  check_robots_txt?: boolean;
  timestamp_utc?: string;
}
