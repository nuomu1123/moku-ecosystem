import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runVerify } from '../src/verify/index.mjs';
import { collectFiles } from '../src/verify/policy.mjs';
import { makeTempDir, rmrf, writeFile, runCli, initGitRepo, parseJson } from './helpers.mjs';

test('verify 基础：干净目录通过，返回约定结构', () => {
  const dir = makeTempDir();
  try {
    writeFile(dir, 'README.md', '# demo\n普通文档，无秘密。\n');
    writeFile(dir, 'data/config.json', JSON.stringify({ name: 'demo', count: 1 }));
    writeFile(dir, 'tools/eco/src/cli.mjs', 'export const x = 1;\n');
    const r = runVerify({ root: dir, skipTests: true });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.ownerApprovalRequired, false);
    assert.ok(Array.isArray(r.checks));
    assert.ok(Array.isArray(r.errors));
    for (const id of ['secrets', 'forbidden-paths', 'large-files', 'json-parse', 'protected-paths', 'registry', 'tests']) {
      assert.ok(r.checks.find((c) => c.id === id), `缺少检查项 ${id}`);
    }
    const reg = r.checks.find((c) => c.id === 'registry');
    assert.equal(reg.ok, true);
    assert.equal(reg.skipped, true, '缺少 validate.mjs 时应 warning 跳过');
  } finally { rmrf(dir); }
});

test('verify 秘密扫描：命中带 文件:行 且不回显秘密；占位符不误报', () => {
  const dir = makeTempDir();
  try {
    const fake = ['ghp', '_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
    writeFile(dir, 'src/leak.txt', `第一行\nconst t = "${fake}";\n`);
    writeFile(dir, 'docs/guide.md', 'Authorization: Bearer <token>\npassword=$ENV_PASSWORD\ntoken=REDACTED\n');
    const r = runVerify({ root: dir, skipTests: true });
    assert.equal(r.ok, false);
    const sec = r.checks.find((c) => c.id === 'secrets');
    assert.equal(sec.ok, false);
    assert.ok(sec.details.some((d) => d.includes('src/leak.txt:2')));
    assert.ok(!sec.details.some((d) => d.includes(fake)), '输出不应含完整秘密');
    assert.ok(r.errors.some((e) => e.startsWith('secrets:')));
  } finally { rmrf(dir); }
});

test('verify 禁入路径与大文件：列明原因', () => {
  const dir = makeTempDir();
  try {
    writeFile(dir, 'warehouse/items/MEM-1.md', '# 数据\n');
    writeFile(dir, '.dsh/session.json', '{}');
    writeFile(dir, 'certs/server.pem', 'dummy\n');
    writeFile(dir, 'other/key.key', 'dummy\n');
    writeFile(dir, 'backup/x.txt', 'x\n');
    writeFile(dir, 'big/huge.bin', Buffer.alloc(1024 * 1024 + 10, 1));
    const r = runVerify({ root: dir, skipTests: true });
    assert.equal(r.ok, false);
    const paths = r.checks.find((c) => c.id === 'forbidden-paths');
    assert.equal(paths.ok, false);
    assert.ok(paths.details.some((d) => d.includes('warehouse/items/MEM-1.md')));
    assert.ok(paths.details.some((d) => d.includes('.dsh/session.json')));
    const big = r.checks.find((c) => c.id === 'large-files');
    assert.equal(big.ok, false);
    assert.ok(big.details.some((d) => d.includes('big/huge.bin')));
  } finally { rmrf(dir); }
});

test('verify JSON 解析：坏 JSON 失败，node_modules 下的坏 JSON 被忽略', () => {
  const dir = makeTempDir();
  try {
    writeFile(dir, 'good.json', '{"a": 1}');
    writeFile(dir, 'bad.json', '{ not json');
    writeFile(dir, 'node_modules/pkg/broken.json', '{ broken');
    writeFile(dir, 'vendor/deep/bad2.json', '[1,2,');
    const r = runVerify({ root: dir, skipTests: true });
    assert.equal(r.ok, false);
    const json = r.checks.find((c) => c.id === 'json-parse');
    assert.equal(json.ok, false);
    assert.equal(json.details.length, 2);
    assert.ok(json.details.some((d) => d.includes('bad.json')));
    assert.ok(json.details.some((d) => d.includes('vendor/deep/bad2.json')));
    assert.ok(!json.details.some((d) => d.includes('node_modules')));
  } finally { rmrf(dir); }
});

test('verify 受保护路径：只标记 ownerApprovalRequired 且不导致失败', () => {
  const dir = makeTempDir();
  try {
    writeFile(dir, 'CONSTITUTION.md', '# 宪章\n');
    writeFile(dir, 'LICENSE', 'MIT\n');
    writeFile(dir, 'tools/eco/src/verify/index.mjs', 'export {};\n');
    writeFile(dir, '.github/workflows/ci.yml', 'name: ci\n');
    writeFile(dir, 'tools/eco/forge/x.mjs', 'export {};\n');
    writeFile(dir, 'gov/README.md', 'ok\n');
    const r = runVerify({ root: dir, skipTests: true });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.ownerApprovalRequired, true);
    const p = r.checks.find((c) => c.id === 'protected-paths');
    assert.equal(p.ok, true);
    assert.equal(p.ownerApprovalRequired, true);
    assert.equal(p.details.length, 5);
  } finally { rmrf(dir); }
});

test('verify 登记校验：validate.mjs 退出码 0 通过 / 1 失败', () => {
  const dir = makeTempDir();
  try {
    writeFile(dir, 'tools/eco/registry/validate.mjs', 'process.exit(0);\n');
    let r = runVerify({ root: dir, skipTests: true });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.checks.find((c) => c.id === 'registry').ok, true);
    writeFile(dir, 'tools/eco/registry/validate.mjs', 'console.error("bad registry"); process.exit(1);\n');
    r = runVerify({ root: dir, skipTests: true });
    assert.equal(r.ok, false);
    const reg = r.checks.find((c) => c.id === 'registry');
    assert.equal(reg.ok, false);
    assert.ok(String(reg.details).includes('bad registry'));
  } finally { rmrf(dir); }
});

test('verify 测试执行：tools/eco/test 下的 node:test 通过/失败都反映到结果', () => {
  const dir = makeTempDir();
  try {
    writeFile(dir, 'tools/eco/test/a.test.mjs', "import { test } from 'node:test'; import assert from 'node:assert/strict'; test('ok', () => assert.equal(1 + 1, 2));\n");
    let r = runVerify({ root: dir });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.checks.find((c) => c.id === 'tests').ok, true);
    const skipped = runVerify({ root: dir, skipTests: true });
    assert.equal(skipped.checks.find((c) => c.id === 'tests').skipped, true);
    writeFile(dir, 'tools/eco/test/a.test.mjs', "import { test } from 'node:test'; import assert from 'node:assert/strict'; test('bad', () => assert.equal(1, 2));\n");
    r = runVerify({ root: dir });
    assert.equal(r.ok, false);
    assert.equal(r.checks.find((c) => c.id === 'tests').ok, false);
  } finally { rmrf(dir); }
});

test('verify git 模式：忽略的禁入目录不算；未跟踪未忽略秘密与其被跟踪禁入路径会失败', () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(path.join(dir, '.gitignore'), 'warehouse/\nnode_modules/\n');
    initGitRepo(dir, { files: { 'README.md': '# demo\n', 'CONSTITUTION.md': '# 宪章\n' } });
    writeFile(dir, 'warehouse/ignored-secret.md', 'IGNORED\n');
    writeFile(dir, 'node_modules/x/y.json', '{ bad');
    let r = runVerify({ root: dir, skipTests: true });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.ownerApprovalRequired, true);
    assert.equal(r.mode, 'git');
    const listed = collectFiles(dir).files.map((f) => f.path);
    assert.ok(!listed.some((p) => p.startsWith('warehouse/')), '被 .gitignore 忽略的文件不应进入清单');
    // 未跟踪未忽略的坏 JSON / 秘密应被抓到
    writeFile(dir, 'notes/untracked.json', '{ bad');
    const fake = ['ghp', '_', 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2'].join('');
    writeFile(dir, 'notes/leak.txt', `${fake}\n`);
    r = runVerify({ root: dir, skipTests: true });
    assert.equal(r.ok, false);
    assert.equal(r.checks.find((c) => c.id === 'json-parse').ok, false);
    assert.equal(r.checks.find((c) => c.id === 'secrets').ok, false);
    // 被 git 跟踪的 warehouse 文件即使写在 .gitignore 也失败
    runGitAddForce(dir, 'warehouse/ignored-secret.md');
    writeFile(dir, '.moku/secrets/x.json', '{}');
    runGitAddForce(dir, '.moku/secrets/x.json');
    r = runVerify({ root: dir, skipTests: true });
    assert.equal(r.checks.find((c) => c.id === 'forbidden-paths').ok, false);
    assert.ok(r.checks.find((c) => c.id === 'forbidden-paths').details.some((d) => d.includes('.moku/secrets/x.json')));
  } finally { rmrf(dir); }
});

function runGitAddForce(dir, rel) {
  execFileSync('git', ['add', '-f', rel], { cwd: dir, stdio: 'ignore' });
}

test('verify CLI：--json 输出结构可解析；--ci 输出 ownerApprovalRequired 标注；退出码 0/1', () => {
  const dir = makeTempDir();
  try {
    writeFile(dir, 'README.md', '# ok\n');
    writeFile(dir, '.github/workflows/ci.yml', 'name: ci\n');
    let r = runCli(['verify', '--path', dir, '--json', '--skip-tests']);
    assert.equal(r.code, 0, r.stderr);
    let j = parseJson(r.stdout);
    assert.ok(j);
    assert.equal(j.ok, true);
    assert.equal(j.ownerApprovalRequired, true);
    assert.ok(Array.isArray(j.checks));
    assert.ok(j.checks.some((c) => c.id === 'protected-paths' && c.ok === true));
    r = runCli(['verify', '--path', dir, '--ci', '--skip-tests']);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /ownerApprovalRequired=true/);
    assert.match(r.stdout, /PASS protected-paths/);
    // 失败场景
    writeFile(dir, '.github/workflows/ci.yml', 'name: ci\n');
    writeFile(dir, 'warehouse/leak.md', 'x\n');
    r = runCli(['verify', '--path', dir, '--json', '--skip-tests']);
    assert.equal(r.code, 1);
    j = parseJson(r.stdout);
    assert.equal(j.ok, false);
    assert.ok(j.errors.some((e) => e.includes('forbidden-paths')));
  } finally { rmrf(dir); }
});
