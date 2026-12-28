import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanTextForSecrets, looksLikeRealSecret, looksLikePlaceholder } from '../src/verify/secrets.mjs';

test('秘密扫描：真实形态的正例全部命中', () => {
  const ghp = `ghp_${'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'}`;
  const gho = `gho_${'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2'}`;
  const pat = `github_pat_${'11ABCDEFG_abcdefghijklmnop_0123456789'}`;
  const sk = `sk-${'proj-abcdefghijklmnopqrstuvwxyz012345'}`;
  const akia = `AKIA${'IOSFODNN7R7X2Q9Z'}`;
  const pem = `-----BEGIN ${'RSA PRIVATE KEY'}-----`;
  const bearer = `Authorization: Bearer ${'eyJhbGciOiJIUzI1NiJ9.abcdefghijklmnop123456'}`;
  const text = [
    `token1 = "${ghp}"`,
    `const gho = '${gho}'`,
    `x: ${pat}`,
    `openai = ${sk}`,
    `aws_key = ${akia}`,
    pem,
    bearer,
    ['password', 'SuperSecret123!'].join('='),
  ].join('\n');
  const findings = scanTextForSecrets(text, 'demo.txt');
  const rules = new Set(findings.map((f) => f.rule));
  for (const expect of ['github-token', 'api-key-sk', 'aws-access-key', 'private-key', 'bearer-token', 'hardcoded-credential']) {
    assert.ok(rules.has(expect), `应命中规则 ${expect}，实际：${[...rules].join(',')}`);
  }
  assert.equal(findings.filter((f) => f.rule === 'github-token').length, 3);
  // 绝不回显完整秘密
  for (const f of findings) {
    assert.ok(!f.preview.includes(ghp));
    assert.ok(f.preview.length < 40);
    assert.ok(f.line >= 1);
  }
});

test('秘密扫描：占位符/良性文档/代码表达式不误报', () => {
  const benign = [
    'Authorization: Bearer $TOKEN',
    'Authorization: Bearer <token>',
    'Authorization: Bearer ${ECO_TOKEN}',
    'password=xxx',
    'password=TODO',
    'token=REDACTED',
    'api_key=<your-api-key>',
    'secret: "REPLACE_ME_PLACEHOLDER"',
    'token: forgeToken',
    'const token = requireForgeToken(cfg, id);',
    'password: strongPassword(),',
    'password = req.body.password',
    `ghp_${'x'.repeat(36)}`,
    'sk-xxxxxxxxxxxxxxxxxxxxxxxx',
    `AKIA${'X'.repeat(16)}`,
    'token = process.env.GITHUB_TOKEN',
    '本机管理员（无 token = 人类所有者）',
    'const password = genPassword();',
    'token=short',
  ].join('\n');
  const findings = scanTextForSecrets(benign, 'README.md');
  assert.deepEqual(findings, []);
});

test('秘密扫描：占位符判定辅助函数', () => {
  assert.equal(looksLikePlaceholder('$ENV_VAR'), true);
  assert.equal(looksLikePlaceholder('<token>'), true);
  assert.equal(looksLikePlaceholder('TODO'), true);
  assert.equal(looksLikePlaceholder('REDACTED'), true);
  assert.equal(looksLikePlaceholder('abcdefgh1234'), false);
  assert.equal(looksLikeRealSecret('SuperSecret123!'), true);
  assert.equal(looksLikeRealSecret('forgeToken'), false);
  assert.equal(looksLikeRealSecret('hunter2'), false);
  assert.equal(looksLikeRealSecret('$SECRET_VALUE'), false);
});
