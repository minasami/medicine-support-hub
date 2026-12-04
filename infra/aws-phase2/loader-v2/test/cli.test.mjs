import test from 'node:test'; import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process'; import path from 'node:path'; import fs from 'node:fs'; import os from 'node:os';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const env = { ...process.env }; delete env.APPWRITE_API_KEY;
const run = (args) => spawnSync(process.execPath, [path.join(dir, 'cli.mjs'), ...args], { env, encoding: 'utf8' });

test('CLI refuses real-Appwrite commands before 2026-12-27T00:00Z (no network, no store touched)', { skip: Date.now() >= Date.parse('2026-12-27T00:00:00Z') && 'after reset' }, () => {
  for (const cmd of ['plan', 'export', 'run']) {
    const r = run([cmd, '--run-id', 'g1']);
    assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /GuardError: Refusing to call Appwrite/);
  }
});

test('CLI fixture run writes plan, chunks, manifest and checksums; verify passes', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lv2-cli-'));
  const common = ['--store', 'local', '--local-dir', out, '--run-id', 'cli1'];
  const r = run(['run', '--source', 'fixtures', '--config', path.join(dir, 'test/fixtures/fixture.config.json'), '--no-schema', '--page-size', '5', '--chunk-docs', '5', ...common]);
  assert.equal(r.status, 0, r.stderr);
  const v = run(['verify', ...common]);
  assert.equal(v.status, 0, v.stdout + v.stderr); assert.equal(JSON.parse(v.stdout).ok, true);
  const m = JSON.parse(fs.readFileSync(path.join(out, 'appwrite-export/cli1/manifest.json'), 'utf8'));
  assert.equal(m.collections.fixture_alpha.exported, 12); assert.equal(m.collections.fixture_beta.exported, 3);
  assert.equal(m.collections.medicines.mode, 'aws');
});
