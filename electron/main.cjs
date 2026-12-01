const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');

const isSmokeTest = process.argv.includes('--smoke-test');
const smokeOutputArg = process.argv.find((arg) => arg.startsWith('--smoke-out='));
const smokeOutDir = smokeOutputArg
  ? smokeOutputArg.slice('--smoke-out='.length)
  : path.join(process.cwd(), 'dist-release', 'smoke-artifacts');

// Isolate smoke-test userData so automated packaging checks never touch the user's real %APPDATA%/DMplan
if (isSmokeTest) {
  app.setPath('userData', path.join(smokeOutDir, 'smoke-userdata'));
}

// Crisp HiDPI support on Ubuntu Wayland / X11
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
}

function getStoreFilePath() {
  return path.join(app.getPath('userData'), 'dmplan-store.json');
}

function getBackupDirPath() {
  return path.join(app.getPath('userData'), 'backups');
}

async function ensureDir(dirPath) {
  await fsp.mkdir(dirPath, { recursive: true });
}

async function readStoreSafe() {
  const storePath = getStoreFilePath();
  const backupPath = `${storePath}.bak`;
  try {
    if (fs.existsSync(storePath)) {
      const raw = await fsp.readFile(storePath, 'utf-8');
      JSON.parse(raw);
      return raw;
    }
  } catch (err) {
    console.error('[DMplan] Primary store read failed, trying backup:', err);
  }
  try {
    if (fs.existsSync(backupPath)) {
      const raw = await fsp.readFile(backupPath, 'utf-8');
      JSON.parse(raw);
      return raw;
    }
  } catch (err) {
    console.error('[DMplan] Backup store read failed:', err);
  }
  return null;
}

async function writeStoreAtomic(jsonString) {
  JSON.parse(jsonString); // Validate JSON before writing
  const userDataDir = app.getPath('userData');
  await ensureDir(userDataDir);
  const storePath = getStoreFilePath();
  const tmpPath = `${storePath}.tmp`;
  const backupPath = `${storePath}.bak`;

  await fsp.writeFile(tmpPath, jsonString, 'utf-8');
  if (fs.existsSync(storePath)) {
    await fsp.copyFile(storePath, backupPath);
  }
  try {
    await fsp.rename(tmpPath, storePath);
  } catch {
    // Fallback if Windows antivirus transiently holds a read handle on storePath
    await fsp.copyFile(tmpPath, storePath);
    await fsp.unlink(tmpPath).catch(() => {});
  }

  // Create daily snapshot in backups/
  const todayKey = new Date().toISOString().slice(0, 10);
  const backupsDir = getBackupDirPath();
  await ensureDir(backupsDir);
  const dailySnap = path.join(backupsDir, `dmplan-${todayKey}.json`);
  if (!fs.existsSync(dailySnap)) {
    await fsp.writeFile(dailySnap, jsonString, 'utf-8');
  }
  return { ok: true, path: storePath };
}

function registerIpcHandlers() {
  ipcMain.handle('dmplan:getPlatformInfo', () => ({
    platform: process.platform,
    arch: process.arch,
    userDataPath: app.getPath('userData'),
    storeFilePath: getStoreFilePath(),
    appVersion: app.getVersion(),
    isElectron: true,
  }));

  ipcMain.handle('dmplan:loadDatabase', async () => {
    return await readStoreSafe();
  });

  ipcMain.handle('dmplan:saveDatabase', async (_event, jsonString) => {
    return await writeStoreAtomic(jsonString);
  });

  ipcMain.handle('dmplan:openDataFolder', async () => {
    const dir = app.getPath('userData');
    await ensureDir(dir);
    await shell.openPath(dir);
    return dir;
  });

  ipcMain.handle('dmplan:exportFile', async (event, options) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: options?.title || '导出 DMplan 数据',
      defaultPath: options?.defaultName || 'dmplan-backup.json',
      filters: options?.filters || [
        { name: 'JSON / Markdown / CSV', extensions: ['json', 'md', 'csv', 'tsv'] },
      ],
    });
    if (canceled || !filePath) return { canceled: true };
    await fsp.writeFile(filePath, options.content ?? '', 'utf-8');
    return { canceled: false, filePath };
  });

  ipcMain.handle('dmplan:importFile', async (event, options) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: options?.title || '导入学习资料或牌组',
      properties: ['openFile', 'multiSelections'],
      filters: options?.filters || [
        {
          name: '支持的学习文件 (.md, .json, .csv, .tsv, .txt)',
          extensions: ['md', 'markdown', 'json', 'csv', 'tsv', 'txt'],
        },
      ],
    });
    if (canceled || !filePaths || filePaths.length === 0) {
      return { canceled: true, files: [] };
    }
    const files = await Promise.all(
      filePaths.map(async (fp) => ({
        name: path.basename(fp),
        path: fp,
        content: await fsp.readFile(fp, 'utf-8'),
      }))
    );
    return { canceled: false, files };
  });
}

async function createMainWindow() {
  const iconCandidate = path.join(__dirname, '../build/icons/512x512.png');
  const mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 980,
    minHeight: 660,
    title: 'DMplan',
    backgroundColor: '#F6F8FA',
    autoHideMenuBar: true,
    show: !isSmokeTest,
    icon: fs.existsSync(iconCandidate) ? iconCandidate : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const devUrl = process.env.DMPLAN_DEV_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    await mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  if (isSmokeTest) {
    await new Promise((r) => setTimeout(r, 1500));
    const domCheck = await mainWindow.webContents.executeJavaScript(`({
      title: document.title,
      rootHtmlLength: document.getElementById('root')?.innerHTML?.length || 0,
      textSample: document.body.innerText.slice(0, 300)
    })`);
    await ensureDir(smokeOutDir);
    const image = await mainWindow.webContents.capturePage();
    const screenshotPath = path.join(smokeOutDir, 'desktop-smoke.png');
    const reportPath = path.join(smokeOutDir, 'desktop-smoke.json');
    await fsp.writeFile(screenshotPath, image.toPNG());
    await fsp.writeFile(
      reportPath,
      JSON.stringify(
        {
          ok: domCheck.rootHtmlLength > 200,
          platform: process.platform,
          arch: process.arch,
          userDataPath: app.getPath('userData'),
          ...domCheck,
          screenshotPath,
          timestamp: new Date().toISOString(),
        },
        null,
        2
      ),
      'utf-8'
    );
    app.exit(domCheck.rootHtmlLength > 200 ? 0 : 1);
  }
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  await createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
