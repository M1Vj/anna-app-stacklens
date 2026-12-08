import { InvalidInputError, type StackLensToolName } from './types.ts';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertAllowedKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  context: string,
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      throw new InvalidInputError(`${context} contains unsupported property '${key}'.`);
    }
  }
}

function validateTimestamp(obj: Record<string, unknown>): void {
  if (obj['timestamp_utc'] !== undefined) {
    if (
      typeof obj['timestamp_utc'] !== 'string' ||
      obj['timestamp_utc'].trim().length === 0 ||
      !Number.isFinite(Date.parse(obj['timestamp_utc']))
    ) {
      throw new InvalidInputError('timestamp_utc must be a valid ISO-8601 UTC timestamp string.');
    }
  }
}

function validateUrlField(value: unknown, fieldName: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new InvalidInputError(`${fieldName} must be a non-empty public HTTP(S) URL string.`);
  }
  if (value.length > 2048) {
    throw new InvalidInputError(`${fieldName} exceeds maximum length of 2048 characters.`);
  }
}

function validateOptionalBoolean(obj: Record<string, unknown>, fieldName: string): void {
  if (obj[fieldName] !== undefined && typeof obj[fieldName] !== 'boolean') {
    throw new InvalidInputError(`${fieldName} must be a boolean.`);
  }
}

export function validateDetectTechStackInput(args: unknown): void {
  if (!isPlainObject(args)) throw new InvalidInputError('Input must be a JSON object.');
  assertAllowedKeys(args, ['url', 'timestamp_utc'], 'detect_tech_stack');
  validateUrlField(args['url'], 'url');
  validateTimestamp(args);
}

export function validateAuditSecurityHeadersInput(args: unknown): void {
  if (!isPlainObject(args)) throw new InvalidInputError('Input must be a JSON object.');
  assertAllowedKeys(args, ['url', 'check_https_redirect', 'timestamp_utc'], 'audit_security_headers');
  validateUrlField(args['url'], 'url');
  validateOptionalBoolean(args, 'check_https_redirect');
  validateTimestamp(args);
}

export function validateAuditSeoMetadataInput(args: unknown): void {
  if (!isPlainObject(args)) throw new InvalidInputError('Input must be a JSON object.');
  assertAllowedKeys(args, ['url', 'check_robots_txt', 'timestamp_utc'], 'audit_seo_metadata');
  validateUrlField(args['url'], 'url');
  validateOptionalBoolean(args, 'check_robots_txt');
  validateTimestamp(args);
}

export function validateCompareSitesInput(args: unknown): void {
  if (!isPlainObject(args)) throw new InvalidInputError('Input must be a JSON object.');
  assertAllowedKeys(
    args,
    ['url_a', 'url_b', 'check_https_redirect', 'check_robots_txt', 'timestamp_utc'],
    'compare_sites',
  );
  validateUrlField(args['url_a'], 'url_a');
  validateUrlField(args['url_b'], 'url_b');
  validateOptionalBoolean(args, 'check_https_redirect');
  validateOptionalBoolean(args, 'check_robots_txt');
  validateTimestamp(args);
}

export function validateToolInput(name: StackLensToolName, args: unknown): void {
  switch (name) {
    case 'detect_tech_stack':
      validateDetectTechStackInput(args);
      return;
    case 'audit_security_headers':
      validateAuditSecurityHeadersInput(args);
      return;
    case 'audit_seo_metadata':
      validateAuditSeoMetadataInput(args);
      return;
    case 'compare_sites':
      validateCompareSitesInput(args);
      return;
    default: {
      const exhaustive: never = name;
      throw new InvalidInputError(`Unknown tool: ${String(exhaustive)}`);
    }
  }
}
