/*
 * Real Electron runtime smoke test for the main-process credential boundary.
 * It intentionally uses a synthetic token and a caller-provided isolated
 * user-data directory. It never contacts Supabase or the ordinary profile.
 */
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const mode = process.argv.find(value => value === 'write' || value === 'read' || value === 'corrupt') || 'read';
const sessionFile = () => path.join(app.getPath('userData'), 'logit-auth-session.bin');
const syntheticSession = { access_token: 'synthetic-access-token-never-log', refresh_token: 'synthetic-refresh-token', user: { id: 'synthetic-user' } };

function output(result) {
  process.stdout.write(`${JSON.stringify(result)}\n`);
  app.quit();
}

app.whenReady().then(() => {
  if (!safeStorage.isEncryptionAvailable()) return output({ ok: false, reason: 'OS-backed encryption unavailable' });
  const file = sessionFile();
  if (mode === 'write') {
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, safeStorage.encryptString(JSON.stringify(syntheticSession)), { mode: 0o600 });
    fs.renameSync(temporary, file);
    const bytes = fs.readFileSync(file);
    return output({ ok: true, persisted: true, plaintextPresent: bytes.includes(Buffer.from(syntheticSession.access_token)) });
  }
  if (mode === 'corrupt') {
    fs.writeFileSync(file, Buffer.from('not-an-electron-safe-storage-payload'), { mode: 0o600 });
    try { safeStorage.decryptString(fs.readFileSync(file)); return output({ ok: false, corruptAccepted: true }); }
    catch { return output({ ok: true, corruptRejected: true }); }
  }
  try {
    const value = JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
    return output({ ok: true, recovered: value.access_token === syntheticSession.access_token, userId: value.user?.id });
  } catch (error) {
    return output({ ok: false, error: error.message });
  }
});
