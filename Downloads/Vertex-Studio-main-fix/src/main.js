const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { chat } = require('./ai');

// GPU ve OOM hatalarını önlemek için donanım hızlandırmayı kapat
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('max-old-space-size', '4096');

let mainWindow;

function createMenu() {
    const template = [
        {
            label: 'File',
            submenu: [
                { label: 'New File', accelerator: 'CmdOrCtrl+N', click: () => mainWindow.webContents.send('menu-action', 'new-file') },
                { label: 'Open File...', accelerator: 'CmdOrCtrl+O', click: () => mainWindow.webContents.send('menu-action', 'open-file') },
                { label: 'Open Folder...', accelerator: 'CmdOrCtrl+K CmdOrCtrl+O', click: () => mainWindow.webContents.send('menu-action', 'open-folder') },
                { type: 'separator' },
                { label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => mainWindow.webContents.send('menu-action', 'save-file') },
                { type: 'separator' },
                { role: 'quit' }
            ]
        },
        {
            label: 'Edit',
            submenu: [
                { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
                { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
                { role: 'selectAll' }
            ]
        },
        {
            label: 'View',
            submenu: [
                { role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' },
                { type: 'separator' },
                { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
                { type: 'separator' },
                { role: 'togglefullscreen' }
            ]
        },
        {
            label: 'Terminal',
            submenu: [
             { label: 'New Terminal', click: () => mainWindow.webContents.send('menu-action', 'toggle-terminal') },
             { label: 'Clear Terminal', click: () => mainWindow.webContents.send('menu-action', 'clear-terminal') }
            ]
        },
        {
            label: 'Help',
            submenu: [
                { label: 'Vertex Studio Website', click: async () => { await require('electron').shell.openExternal('https://vertex-studio.app') } }
            ]
        }
    ];

    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        minWidth: 960,
        minHeight: 640,
        backgroundColor: '#0D1117',
        frame: false, // Frameless for custom title bar
        titleBarStyle: 'hidden',
        maximizable: true,
        fullscreenable: true,
        icon: path.join(__dirname, 'logo.png'),
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false
        }
    });

    mainWindow.loadFile(path.join(__dirname, 'index.html'));
    createMenu();

    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

app.on('ready', createWindow);

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

// IPC Dinleyicisi - Klasör Aç
ipcMain.handle('open-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openDirectory']
    });
    
    if (!result.canceled && result.filePaths.length > 0) {
        const folderPath = result.filePaths[0];
        const files = fs.readdirSync(folderPath).map(file => ({
            name: file,
            path: path.join(folderPath, file),
            isDirectory: fs.statSync(path.join(folderPath, file)).isDirectory()
        }));
        return { folderPath, files };
    }
    return null;
});

// IPC Dinleyicisi - Dosya Aç
ipcMain.handle('open-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openFile']
    });
    if (!result.canceled && result.filePaths.length > 0) {
        const filePath = result.filePaths[0];
        const content = fs.readFileSync(filePath, 'utf8');
        return { filePath, content };
    }
    return null;
});

// IPC Dinleyicisi - Dosya Kaydet
ipcMain.handle('save-file', async (event, { filePath, content }) => {
    let targetPath = filePath;
    if (!targetPath) {
        const result = await dialog.showSaveDialog(mainWindow);
        if (result.canceled) return { success: false };
        targetPath = result.filePath;
    }
    fs.writeFileSync(targetPath, content, 'utf8');
    return { success: true, filePath: targetPath };
});

// Window Control Handlers
ipcMain.on('window-close', () => mainWindow.close());
ipcMain.on('window-min', () => mainWindow.minimize());
ipcMain.on('window-max', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
    } else {
        mainWindow.maximize();
    }
});

// File System Operations
ipcMain.handle('delete-item', async (event, fullPath) => {
    try {
        if (fs.statSync(fullPath).isDirectory()) {
            fs.rmSync(fullPath, { recursive: true, force: true });
        } else {
            fs.unlinkSync(fullPath);
        }
        return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('rename-item', async (event, { oldPath, newPath }) => {
    try {
        fs.renameSync(oldPath, newPath);
        return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('create-file', async (event, filePath) => {
    try {
        fs.writeFileSync(filePath, '', 'utf8');
        return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('create-folder', async (event, folderPath) => {
    try {
        fs.mkdirSync(folderPath, { recursive: true });
        return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('write-file', async (event, { filePath, content }) => {
    try {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, content, 'utf8');
        return { success: true, filePath };
    } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('read-file-path', async (event, filePath) => {
    try {
        const content = fs.readFileSync(filePath, 'utf8');
        return { success: true, filePath, content };
    } catch (e) { return { success: false, error: e.message }; }
});

ipcMain.handle('list-files-path', async (event, dirPath) => {
    try {
        const files = fs.readdirSync(dirPath).map(name => {
            const fullPath = path.join(dirPath, name);
            return {
                name,
                path: fullPath,
                isDirectory: fs.statSync(fullPath).isDirectory()
            };
        });
        return { success: true, dirPath, files };
    } catch (e) { return { success: false, error: e.message }; }
});

// AI Chat handler...
ipcMain.handle('ai-chat', async (event, { message }) => {
    try {
        const response = await chat(message);
        return { success: true, response };
    } catch (error) {
        return { success: false, error: error.message };
    }
});
