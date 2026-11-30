import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const forbiddenPath = /(?:^|\/)(?:node_modules|dist|work|outputs|coverage|test-results|playwright-report|\.cache|\.vite|\.superpowers|\.codex|\.agents|\.aws|\.ssh|secrets|credentials)(?:\/|$)|(?:^|\/)(?:\.npmrc|\.netrc|\.pypirc)$|\.(?:pem|key|p12|pfx|keystore|jks|log)$/i;
const rules = [
  ['private key', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/g],
  ['GitHub credential', /\b(?:gh[pousr]_[A-Za-z0-9]{30,255}|github_pat_[A-Za-z0-9_]{40,255})\b/g],
  ['AWS access key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ['Slack credential', /\bxox[bapors]-[A-Za-z0-9-]{20,}\b/g],
  ['Stripe secret key', /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g],
  ['AI provider secret key', /\bsk-(?:proj-|svcacct-|ant-api[0-9]+-)?[A-Za-z0-9_-]{32,}\b/g],
  ['npm access token', /\bnpm_[A-Za-z0-9]{36}\b/g],
  ['bearer credential', /\bBearer\s+[A-Za-z0-9._~-]{24,}/gi],
  ['signed JWT', /\beyJ[A-Za-z0-9_-]{12,}\.eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g],
  ['credential-bearing URL', /\b(?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s/:@]+:[^\s/@]+@/gi],
];

function placeholder(value) {
  return /^(?:test[-_]|example|dummy|fake|fixture|replace[-_]|change[-_]|your[-_]|long-term-secret|GENERATE_A_LONG_RANDOM_SECRET$)/i.test(value)
    || /^(?:\$\$?\{|\$\(|process\.env|import\.meta\.env)/.test(value);
}

function inspect(path, text) {
  const findings = [];
  if (forbiddenPath.test(path) || /(?:^|\/)\.env(?:\..*)?$/i.test(path) && !/(?:^|\/)\.env\.example$/.test(path))
    findings.push({ path, line: 0, kind: 'local-only or credential file' });
  if (text.includes('\0')) return findings;
  for (const [kind, expression] of rules) {
    expression.lastIndex = 0;
    for (const match of text.matchAll(expression)) {
      findings.push({ path, line: text.slice(0, match.index).split('\n').length, kind });
    }
  }
  // Catch custom hardcoded secrets as well as provider-specific token formats.
  const assignments = /\b(?:[A-Z_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|ACCESS_KEY)[A-Z_]*|static-auth-secret)\s*[:=]\s*['"]?([^\s'"\r\n;,}]{12,})/gi;
  for (const match of text.matchAll(assignments)) {
    const value = match[1];
    if (placeholder(value) || /^(?:z\.|this\.|crypto\.|randomBytes|Buffer\.|[a-zA-Z_$][\w$]*\.)/.test(value)) continue;
    // Type declarations, references, and regular-expression source are not values.
    if (/^(?:string|undefined|[A-Za-z_$][\w$]*[();]|\[|\/|\{)/.test(value)) continue;
    findings.push({ path, line: text.slice(0, match.index).split('\n').length, kind: 'hardcoded secret assignment' });
  }
  return findings;
}

const mode = process.argv[2] ?? '--staged';
if (mode === '--self-test') {
  const cases = [
    ['src/example.ts', 'const accessToken = "' + 'ghp_' + 'A'.repeat(36) + '";', true],
    ['src/example.ts', 'const key = "' + 'AKIA' + '1'.repeat(16) + '";', true],
    ['deploy/settings.conf', 'static-auth-secret=' + 'private-value-without-provider-prefix', true],
    ['.env', 'PORT=3001', true],
    ['work/backup.ts', 'export const value = 1;', true],
    ['.env.example', 'TURN_SECRET=\nPORT=3001', false],
    ['.env.example', '# TURN_SECRET=GENERATE_A_LONG_RANDOM_SECRET', false],
    ['compose.yaml', '--static-auth-secret="$${TURN_SECRET}"', false],
    ['src/example.ts', 'const token = process.env.PRIVATE_TOKEN;', false],
    ['tests/example.test.ts', 'const secret = "test-secret-for-fixtures";', false],
  ];
  for (const [path, content, blocked] of cases) {
    if ((inspect(path, content).length > 0) !== blocked) throw new Error('Secret-check self-test failed: ' + path);
  }
  console.log('Secret-check self-tests: ' + cases.length + ' passed.');
} else {
  if (!['--staged', '--tracked'].includes(mode)) throw new Error('Use --staged, --tracked, or --self-test.');
  const args = mode === '--staged' ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'] : ['ls-files', '--cached', '-z'];
  const files = execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const findings = [];
  let bytes = 0;
  for (const path of files) {
    const content = execFileSync('git', ['show', ':' + path], { cwd: root, maxBuffer: 20 * 1024 * 1024 });
    bytes += content.length;
    findings.push(...inspect(path, content.toString('utf8')));
  }
  if (findings.length) {
    console.error('Commit blocked. Review these locations; secret values are never printed:');
    for (const finding of findings) console.error(finding.path + ':' + finding.line + ' — ' + finding.kind);
    process.exitCode = 1;
  } else {
    console.log('Secret/path check passed: ' + files.length + ' indexed files, ' + bytes + ' bytes.');
  }
}
