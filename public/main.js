const { app, BrowserWindow, ipcMain, dialog, safeStorage } = require('electron');
const path = require('path');
const { spawn, exec } = require('child_process'); 
const fs = require('fs');
// The renderer handles private JSON and inline media. Never persist network
// responses in Chromium's shared on-disk HTTP cache.
app.commandLine.appendSwitch('disable-http-cache');
const isDev = !app.isPackaged;
// Test-only built-renderer mode. Both markers are required so normal launches
// retain their existing development and packaged behavior.
const isBuiltRendererTest = isDev
  && process.env.LOGIT_ELECTRON_TEST_BUILD === '1'
  && process.argv.includes('--logit-test-build');

// Force Windows to use your icon in the Taskbar
if (process.platform === 'win32') {
  app.setAppUserModelId('com.logit.app');
}

let mainWindow;
ipcMain.on('logit-test-mode', event => { event.returnValue = isBuiltRendererTest && event.sender === mainWindow?.webContents; });
let pythonProcess = null;
const monitorKey = require('node:crypto').randomBytes(32).toString('base64url');
const AUTH_SESSION_FILE = 'logit-auth-session.bin';
const WORKSPACE_KEYS_DIR = 'logit-workspace-keys';

function authSessionPath() { return path.join(app.getPath('userData'), AUTH_SESSION_FILE); }
function readSecureSession() {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('OS-backed secure storage is unavailable; refusing plaintext session storage');
  if (!fs.existsSync(authSessionPath())) return null;
  return JSON.parse(safeStorage.decryptString(fs.readFileSync(authSessionPath())));
}
function writeSecureSession(session) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('OS-backed secure storage is unavailable; refusing plaintext session storage');
  if (!session || typeof session !== 'object' || typeof session.access_token !== 'string' || !session.user?.id) {
    throw new Error('Malformed authentication session refused');
  }
  const target = authSessionPath();
  const temporary = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, safeStorage.encryptString(JSON.stringify(session)), { mode: 0o600 });
  fs.renameSync(temporary, target);
}
function clearSecureSession() { if (fs.existsSync(authSessionPath())) fs.rmSync(authSessionPath(), { force: true }); }
function workspaceKeyPath(accountId) {
  if (typeof accountId !== 'string' || !/^[a-zA-Z0-9-]{8,128}$/.test(accountId)) throw new Error('Invalid workspace account identity');
  const crypto = require('crypto');
  const digest = crypto.createHash('sha256').update(accountId).digest('hex');
  return path.join(app.getPath('userData'), WORKSPACE_KEYS_DIR, `${digest}.bin`);
}
function loadWorkspaceKey(accountId) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('OS-backed secure storage is unavailable; refusing plaintext workspace keys');
  const session = readSecureSession();
  if (!session?.user?.id || session.user.id !== accountId) throw new Error('Workspace key access requires an authenticated matching account');
  const target = workspaceKeyPath(accountId);
  if (!fs.existsSync(target)) return null;
  const value = safeStorage.decryptString(fs.readFileSync(target));
  if (!/^[A-Za-z0-9+/=]{40,}$/.test(value)) throw new Error('Malformed encrypted workspace key refused');
  return value;
}
function saveWorkspaceKey(accountId, encodedKey) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('OS-backed secure storage is unavailable; refusing plaintext workspace keys');
  if (typeof encodedKey !== 'string' || !/^[A-Za-z0-9+/=]{40,}$/.test(encodedKey)) throw new Error('Malformed workspace key refused');
  if (readSecureSession()?.user?.id !== accountId) throw new Error('Account mismatch');
  if (fs.existsSync(workspaceKeyPath(accountId))) throw new Error('Refusing to overwrite a workspace key');
  const directory = path.join(app.getPath('userData'), WORKSPACE_KEYS_DIR);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const target = workspaceKeyPath(accountId);
  const temporary = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, safeStorage.encryptString(encodedKey), { mode: 0o600 });
  fs.renameSync(temporary, target);
}
function privateHandler(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
      throw new Error('Private IPC is restricted to the application window');
    }
    return handler(...args);
  });
}
privateHandler('monitor-key', () => isBuiltRendererTest ? null : monitorKey);
privateHandler('auth-session-load', readSecureSession);
const { createDesktopAuth } = require('./desktop-auth');
let desktopAuth;
function authConfig() {
  const manifest = path.join(__dirname,'auth-config.json');
  const value = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest,'utf8')) :
    !app.isPackaged && { url:process.env.REACT_APP_SUPABASE_URL,anonKey:process.env.REACT_APP_SUPABASE_ANON_KEY };
  if (!value?.url || !value.anonKey) return null;
  const origin = new URL(value.url).origin;
  if (origin !== value.url || !(origin.startsWith('https://') || (!app.isPackaged && origin === 'http://127.0.0.1:54321'))) return null;
  return value;
}
privateHandler('auth-session-save', async session => {
  if (!(isBuiltRendererTest && session.access_token === 'synthetic-token' && !process.env.LOGIT_ELECTRON_TEST_URL)) {
    const config = authConfig();
    if (!config) throw new Error('Missing trusted Auth configuration');
    const response = await fetch(config.url+'/auth/v1/user',{headers:{apikey:config.anonKey,Authorization:'Bearer '+session.access_token},redirect:'error',signal:AbortSignal.timeout(12000)});
    if (!response.ok) throw new Error('Session verification failed');
    const user = await response.json();
    if (session.user?.id !== user.id || !user.email_confirmed_at) throw new Error('Account verification failed');
    const claims = JSON.parse(Buffer.from(session.access_token.split('.')[1],'base64url'));
    if (user.factors?.some(f => f.status === 'verified') && claims.aal !== 'aal2') throw new Error('Authenticator verification required');
    session.user = user;
  }
  writeSecureSession(session);
});
privateHandler('google-start', link => desktopAuth.start(link === true));
privateHandler('google-cancel', () => desktopAuth.cancel());
privateHandler('google-poll', () => desktopAuth.poll());
// Remember only addresses the user explicitly selects. Never cache a second session.
const recentPath = () => path.join(app.getPath('userData'),'recent-accounts.bin');
function recentAccounts() {
  if (!fs.existsSync(recentPath())) return [];
  return JSON.parse(safeStorage.decryptString(fs.readFileSync(recentPath())));
}
privateHandler('recent-accounts', recentAccounts);
privateHandler('remember-current', remember => {
  const email = readSecureSession()?.user?.email;
  if (!email) throw new Error('Sign in first');
  const addresses = recentAccounts().filter(item=>item!==email);
  if (remember===true) addresses.unshift(email);
  const tmp=recentPath()+'.tmp';
  fs.writeFileSync(tmp,safeStorage.encryptString(JSON.stringify(addresses.slice(0,8))),{mode:0o600});
  fs.renameSync(tmp,recentPath());
  return addresses.slice(0,8);
});
privateHandler('forget-accounts', () => fs.rmSync(recentPath(),{force:true}));
privateHandler('auth-session-clear', clearSecureSession);
privateHandler('workspace-key-load', loadWorkspaceKey);
privateHandler('workspace-key-save', saveWorkspaceKey);
privateHandler('workspace-key-forget', async accountId => {
  const config=authConfig();
  const session=readSecureSession();
  if (!config || !accountId || session?.user?.id!==accountId) throw Error('Account mismatch');
  const response=await fetch(config.url+'/rest/v1/rpc/logit_deletion_status',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),body:'{}',
    headers:{apikey:config.anonKey,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'}
  });
  if (!response.ok || !Date.parse(await response.json()) || readSecureSession()?.user?.id!==accountId)
    throw Error('Pending deletion required');
  fs.rmSync(workspaceKeyPath(accountId),{force:true});
});

// --- Function to start Python in the background ---
function startPythonScript() {
  if (isBuiltRendererTest) return;

  if (isDev) {
    // DEV MODE
    const scriptPath = path.join(__dirname, '..', 'src', 'distraction_detector.py');
    pythonProcess = spawn('python', [scriptPath], {env:{...process.env, LOGIT_MONITOR_KEY:monitorKey,PYTHONUTF8:'1',YOLO_OFFLINE:'true'}});
    
  } else {
    // PROD MODE
    const exePath = path.join(process.resourcesPath, 'extraResources', 'distraction_detector.exe');
    
    // SAFEGUARD: Check if the file actually exists
    if (!fs.existsSync(exePath)) {
        // The tracker must still open on installations without the optional helper.
        void dialog.showMessageBox({
          type: 'warning',
          title: 'Focus monitoring unavailable',
          message: 'The distraction detector is missing. Study tracking is still available.',
          buttons: ['Continue']
        });
        return;
    }

    // SAFEGUARD: Spawn it with the correct "Current Working Directory"
    pythonProcess = spawn(exePath, [], {
        cwd: path.dirname(exePath),
        windowsHide:true,
        env:{...process.env,LOGIT_MONITOR_KEY:monitorKey,PYTHONUTF8:'1',YOLO_OFFLINE:'true',YOLO_CONFIG_DIR:path.join(app.getPath('userData'),'detector')}
    });

    // SAFEGUARD: Catch crashes instantly
    pythonProcess.on('error', (err) => {
        dialog.showErrorBox("AI Module Error", `Failed to start background AI:\n${err.message}`);
    });
  }

  // Forward Python logs
  pythonProcess.stdout.on('data', (data) => {
    console.log(`[AI Monitor]: ${data.toString().trim()}`);
  });

  pythonProcess.stderr.on('data', (data) => {
    console.error(`[AI Error]: ${data.toString().trim()}`);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    icon: path.join(__dirname, 'icon.ico'), 
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true
    }
  });
  
  mainWindow.setMenu(null);
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[logit] renderer process gone', details);
  });
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error('[logit] renderer failed to load', { errorCode, errorDescription, validatedURL });
  });

  if (isBuiltRendererTest && process.env.LOGIT_ELECTRON_TEST_URL) {
    mainWindow.loadURL(process.env.LOGIT_ELECTRON_TEST_URL);
  } else if (isDev && !isBuiltRendererTest) {
    mainWindow.loadURL('http://localhost:3000');
    mainWindow.webContents.openDevTools(); 
  } else {
    const rendererPath = isBuiltRendererTest
      ? path.join(__dirname, '..', 'build', 'index.html')
      : path.join(__dirname, 'index.html');
    mainWindow.loadFile(rendererPath);
  }
}

const developmentSource = require('./development-source');
developmentSource.register(privateHandler,isBuiltRendererTest);
app.whenReady().then(async () => {
  if (developmentSource.reader) return developmentSource.runReader().catch(()=>app.exit(1));
  await developmentSource.cleanup().catch(()=>dialog.showErrorBox('Logit','Close other instances and restart to remove temporary development snapshots.'));
  desktopAuth = createDesktopAuth({config:authConfig(),directory:app.getPath('userData'),storage:safeStorage,
    currentSession:readSecureSession,openExternal:url => require('electron').shell.openExternal(url)});
  await desktopAuth.resume();
  startPythonScript(); 
  createWindow();
}).catch((error) => console.error('[logit] app startup failed', error));

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

// Safely and completely kill the PyInstaller Process Tree
app.on('will-quit', () => {
  if (pythonProcess) {
    if (process.platform === 'win32') {
      exec(`taskkill /pid ${pythonProcess.pid} /T /F`, (err) => {
        if (err) console.error("Failed to kill AI Monitor tree:", err);
      });
    } else {
      pythonProcess.kill();
    }
  }
});

// --- Handle Video Popup Window ---
let videoWindow = null;

ipcMain.on('open-video-window', (event, customVideoUrl) => {
  if (videoWindow) {
    videoWindow.focus();
    return;
  }

  videoWindow = new BrowserWindow({
    width: 800,
    height: 600,
    alwaysOnTop: true, 
    frame: false,      
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true
    }
  });

  let url = isDev 
    ? 'http://localhost:3000/video.html' 
    : `file://${path.join(__dirname, 'video.html')}`;

  if (customVideoUrl) {
    url += `?video=${encodeURIComponent(customVideoUrl)}`;
  }

  videoWindow.loadURL(url);

  videoWindow.on('closed', () => {
    videoWindow = null;
  });
});

ipcMain.on('close-video-window', () => {
  if (videoWindow) {
    videoWindow.close(); 
    videoWindow = null;
  }
});
