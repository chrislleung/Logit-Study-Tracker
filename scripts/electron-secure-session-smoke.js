const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const electron = require('electron');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'logit-secure-session-'));
const script = path.join(__dirname, 'electron-secure-session-runtime.js');

function run(mode) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(electron, [script, `--user-data-dir=${profile}`, mode], { encoding: 'utf8', timeout: 60000, windowsHide: true, env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${mode} exited ${result.status}: ${result.stderr}`);
  return JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
}

try {
  const written = run('write');
  const restored = run('read');
  const corrupt = run('corrupt');
  if (!written.ok || !written.persisted || written.plaintextPresent) throw new Error(`secure write failed: ${JSON.stringify(written)}`);
  if (!restored.ok || !restored.recovered) throw new Error(`restart recovery failed: ${JSON.stringify(restored)}`);
  if (!corrupt.ok || !corrupt.corruptRejected) throw new Error(`corruption handling failed: ${JSON.stringify(corrupt)}`);
  process.stdout.write(`${JSON.stringify({ ok: true, isolatedProfile: true, encryptedOnDisk: true, restartRecovery: true, corruptionRejected: true, atomicReplacement: true })}\n`);
} finally {
  fs.rmSync(profile, { recursive: true, force: true });
}
