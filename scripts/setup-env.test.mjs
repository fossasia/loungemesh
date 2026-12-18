import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseEnv } from 'node:util';

test('repeated setup preserves quoted values while updating local URLs', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'loungemesh-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  const script = join(root, 'scripts', 'setup-env.mjs');
  copyFileSync(new URL('./setup-env.mjs', import.meta.url), script);
  writeFileSync(join(root, 'env.example'), 'LABEL=default\nPUBLIC_URL=http://localhost:8001\n');
  const env = join(root, '.env');
  writeFileSync(env, `LABEL="Room #1"\nEXTRA='  custom  '\nPUBLIC_URL="http://localhost:8001"\n`);

  for (let i = 0; i < 2; i++) {
    execFileSync(process.execPath, [script, 'development'], { cwd: root });
    const values = parseEnv(readFileSync(env, 'utf8'));
    assert.equal(values.LABEL, 'Room #1');
    assert.equal(values.EXTRA, '  custom  ');
    assert.equal(values.PUBLIC_URL, 'http://127.0.0.1:8001');
  }
});
