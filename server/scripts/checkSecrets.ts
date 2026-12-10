import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface SecretFinding {
  file: string;
  line: number;
  rule: string;
  detail: string;
}

const SKIP_DIRS_PREFIXES = [
  'node_modules/',
  'dist/',
  'dist-server/',
  'coverage/',
  'backups/',
  'logs/',
  '.git/',
];

const SKIP_EXACT_FILES = new Set(['package-lock.json']);

const FORBIDDEN_TRACKED_FILE_RE =
  /(?:^|\/)(?:\.env(?!\.example$)(?:\..+)?|id_rsa.*|id_ed25519.*|\.npmrc|.*\.(?:pem|key|p12|pfx|jks)|.*credentials.*\.json|.*service-account.*\.json)$/i;

const TEST_FILE_RE = /^(?:server\/tests|tests)\//;

function isTestOnlySentinelUri(uri: string): boolean {
  const lower = uri.toLowerCase();
  if (lower.includes('.mongodb.net')) {
    return false;
  }
  // Redacted URI assertions (e.g. mongodb+srv://***:***@example.invalid/testdb)
  if (/\/\/\*{3}:\*{3}@/.test(uri)) {
    return true;
  }
  const hasExplicitPlaceholder = /<[^>]+>/.test(uri);
  if (hasExplicitPlaceholder) {
    return /example\.invalid|example\.com|example\.net|127\.0\.0\.1|localhost/.test(lower);
  }
  const hasSyntheticCreds =
    /\/\/test-user:(?:fake_test_password|fake_password|test_password)@/i.test(uri);
  const hasNonLiveHost = /@(?:example\.invalid|127\.0\.0\.1(?::\d+)?|localhost(?::\d+)?)(?:[/?]|$)/i.test(
    lower
  );
  return hasSyntheticCreds && hasNonLiveHost;
}

function isPlaceholderAssignmentValue(filePath: string, value: string): boolean {
  const clean = value.trim();
  if (filePath === '.env.example') {
    if (/^mongodb:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(clean)) return true;
    return /(?:replace_with|placeholder|your_|example|changeme)/i.test(clean);
  }
  if (TEST_FILE_RE.test(filePath)) {
    return /(?:test|mock|dummy|fake|synthetic|placeholder|replace_with|sample|wrong)/i.test(clean);
  }
  return false;
}

function maskUriForDiagnostic(rawUri: string): string {
  return rawUri.replace(/\/\/[^/@\s]+@/, '//***:***@').slice(0, 72);
}

/**
 * Scans repository text content without returning or logging any secret value.
 */
export function scanContentForSecrets(filePath: string, content: string): SecretFinding[] {
  const normalizedPath = filePath.replace(/\\/g, '/');
  const lines = content.split(/\r?\n/);
  const findings: SecretFinding[] = [];

  const mongoUriRe = /mongodb(?:\+srv)?:\/\/[^/\s'"`<>]+:[^@\s'"`<>]+@[^\s'"`)]+/gi;
  const genericCredUriRe =
    /(?:postgres(?:ql)?|mysql|redis|amqps?|cloudinary):\/\/[^/\s'"`<>]+:[^@\s'"`<>]+@[^\s'"`)]+/gi;
  const privateKeyRe = /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/g;
  const awsAccessKeyRe = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;
  const githubPatRe = /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{30,}\b/g;
  const githubFinePatRe = /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g;
  const liveGatewayKeyRe = /\b(?:sk_live|rk_live|pk_live|rzp_live)_[A-Za-z0-9]{10,}\b/g;
  const resendKeyRe = /\bre_[A-Za-z0-9_]{20,}\b/g;
  const googleApiKeyRe = /\bAIza[0-9A-Za-z_-]{35}\b/g;
  const slackTokenRe = /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g;
  const jwtLiteralRe = /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\b/g;
  const secretAssignRe =
    /\b(?:MONGO_URI|MONGODB_URI|JWT_SECRET|JWT_REFRESH_SECRET|BACKUP_ENCRYPTION_KEY|CLOUDINARY_API_SECRET|PAYMENT_GATEWAY_SECRET|PAYMENT_WEBHOOK_SECRET|RAZORPAY_WEBHOOK_SECRET|WHATSAPP_ACCESS_TOKEN|SMTP_PASS|EMAIL_API_KEY|RESEND_API_KEY)\s*=\s*['"]([^'"\n]{8,})['"]/g;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    mongoUriRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = mongoUriRe.exec(line)) !== null) {
      if (!isTestOnlySentinelUri(m[0])) {
        findings.push({
          file: normalizedPath,
          line: lineNum,
          rule: 'mongodb_uri_with_credentials',
          detail: `Hardcoded MongoDB URI with credentials detected (${maskUriForDiagnostic(m[0])})`,
        });
      }
    }

    genericCredUriRe.lastIndex = 0;
    while ((m = genericCredUriRe.exec(line)) !== null) {
      if (!isTestOnlySentinelUri(m[0])) {
        findings.push({
          file: normalizedPath,
          line: lineNum,
          rule: 'service_uri_with_credentials',
          detail: `Credentialed service URI detected (${maskUriForDiagnostic(m[0])})`,
        });
      }
    }

    const patternChecks: Array<{ rule: string; re: RegExp; detail: string }> = [
      { rule: 'private_key_block', re: privateKeyRe, detail: 'Private key block header detected' },
      { rule: 'aws_access_key', re: awsAccessKeyRe, detail: 'AWS access key identifier detected' },
      { rule: 'github_pat', re: githubPatRe, detail: 'GitHub personal access token pattern detected' },
      { rule: 'github_fine_grained_pat', re: githubFinePatRe, detail: 'GitHub fine-grained token pattern detected' },
      { rule: 'live_payment_key', re: liveGatewayKeyRe, detail: 'Live payment gateway API key pattern detected' },
      { rule: 'resend_api_key', re: resendKeyRe, detail: 'Resend API key pattern detected' },
      { rule: 'google_api_key', re: googleApiKeyRe, detail: 'Google API key pattern detected' },
      { rule: 'slack_token', re: slackTokenRe, detail: 'Slack token pattern detected' },
      { rule: 'signed_jwt_literal', re: jwtLiteralRe, detail: 'Hardcoded signed JWT token detected' },
    ];

    for (const check of patternChecks) {
      check.re.lastIndex = 0;
      if (check.re.test(line)) {
        findings.push({
          file: normalizedPath,
          line: lineNum,
          rule: check.rule,
          detail: check.detail,
        });
      }
    }

    secretAssignRe.lastIndex = 0;
    while ((m = secretAssignRe.exec(line)) !== null) {
      const candidateVal = m[1] || '';
      if (!isPlaceholderAssignmentValue(normalizedPath, candidateVal)) {
        findings.push({
          file: normalizedPath,
          line: lineNum,
          rule: 'hardcoded_secret_assignment',
          detail: 'Non-placeholder secret literal assigned directly in tracked/checked file',
        });
      }
    }
  }

  return findings;
}

function listCandidateFiles(stagedOnly: boolean): string[] {
  if (stagedOnly) {
    const out = execFileSync(
      'git',
      ['diff', '--cached', '--name-only', '--diff-filter=ACMR'],
      { encoding: 'utf8' }
    );
    return out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const untracked = execFileSync(
    'git',
    ['ls-files', '--others', '--exclude-standard'],
    { encoding: 'utf8' }
  )
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  return Array.from(new Set([...tracked, ...untracked]));
}

export function runRepositorySecretScan(options?: { stagedOnly?: boolean }): {
  scannedFiles: number;
  findings: SecretFinding[];
} {
  const stagedOnly = Boolean(options?.stagedOnly);
  const candidates = listCandidateFiles(stagedOnly);
  const findings: SecretFinding[] = [];
  let scannedFiles = 0;

  for (const rel of candidates) {
    const norm = rel.replace(/\\/g, '/');
    if (SKIP_DIRS_PREFIXES.some((prefix) => norm.startsWith(prefix))) continue;
    if (SKIP_EXACT_FILES.has(norm)) continue;

    if (FORBIDDEN_TRACKED_FILE_RE.test(norm)) {
      findings.push({
        file: norm,
        line: 1,
        rule: 'sensitive_secret_file',
        detail: 'Sensitive environment or key file must never be staged or tracked in Git',
      });
      continue;
    }

    const abs = path.resolve(process.cwd(), rel);
    if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) continue;

    let buf: Buffer;
    try {
      buf = stagedOnly
        ? execFileSync('git', ['show', `:${norm}`], { maxBuffer: 15 * 1024 * 1024 })
        : fs.readFileSync(abs);
    } catch {
      continue;
    }

    if (buf.includes(0)) continue;
    scannedFiles += 1;
    findings.push(...scanContentForSecrets(norm, buf.toString('utf8')));
  }

  return { scannedFiles, findings };
}

function main() {
  const stagedOnly = process.argv.includes('--staged');
  const modeLabel = stagedOnly ? 'staged files' : 'repository tracked & workspace files';
  const result = runRepositorySecretScan({ stagedOnly });

  if (result.findings.length > 0) {
    console.error(
      `[Secret Scan FAILED] Found ${result.findings.length} issue(s) across ${result.scannedFiles} scanned ${modeLabel}:`
    );
    for (const f of result.findings) {
      console.error(`  - ${f.file}:${f.line} [${f.rule}] ${f.detail}`);
    }
    process.exit(1);
  }

  console.log(
    `[Secret Scan PASSED] Scanned ${result.scannedFiles} ${modeLabel} with 0 exposed secrets.`
  );
}

const isEntry =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]).replace(/\\/g, '/').endsWith('/server/scripts/checkSecrets.ts');

if (isEntry) {
  main();
}
