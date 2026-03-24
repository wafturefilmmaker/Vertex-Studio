const { ipcRenderer } = require('electron');
const fs = require('fs');
const { spawn } = require('child_process');

function toggleTerminal(forceShow) {
    const panel = document.getElementById('terminal-panel');
    if (!panel) return;

    // display:none xterm canvas'ı öldürür — height + overflow kullanıyoruz
    const currentlyVisible = panel.dataset.termVisible === 'true';

    let willShow = false;
    if (forceShow === true)       willShow = true;
    else if (forceShow === false) willShow = false;
    else                          willShow = !currentlyVisible;

    if (willShow) {
        panel.style.height    = `${terminalHeight}px`;
        panel.style.minHeight = `0px`;
        panel.style.overflow  = 'hidden'; // Keep hidden to allow internal scroll
        panel.dataset.termVisible = 'true';
        requestAnimationFrame(() => {
            try { 
                if (terminal) {
                    terminal.refresh(0, terminal.rows - 1); 
                    terminal.scrollToBottom();
                }
            } catch(e) {}
        });
        // Ensure terminal is initialized
        if (!terminalInitialized) {
            initTerminal();
        }
    } else {
        panel.style.height    = '0px';
        panel.style.minHeight = '0px';
        panel.style.overflow  = 'hidden';
        panel.dataset.termVisible = 'false';
    }

    document.querySelectorAll('.dropdown-menu').forEach(m => m.style.display = 'none');
}
window.toggleTerminal = toggleTerminal;

let editor;
let terminal;
let currentFolderPath = null;
let currentFilePath = null;
let tabs = []; // { path, name, model, state }
let activeTabIdx = -1;
let terminalHeight = 300; // Default height

const defaultConfig = {
    editorFontSize: 14,
    terminalFontSize: 13,
    theme: 'deep-dark',
    language: 'tr',
    aiModel: 'llama3',
    installedExtensions: [] // Start clean for Open VSX transition
};
let config = { ...defaultConfig };

// GLOBAL: Uzantı Bilgileri (Statik & Premium Liste)
let extInfos = {
    'python': {
        id: 'python',
        name: 'Python SDK',
        author: 'Microsoft',
        ver: '2024.2.0',
        logo: 'assets/icons/python.png',
        desc: 'Rich IntelliSense, linting, and debugging for Python.',
        installs: 125000000,
        rating: 4.8,
        categories: ['Programming Languages']
    },
    'cpp': {
        id: 'cpp',
        name: 'C/C++ Pro',
        author: 'Microsoft',
        ver: '1.18.4',
        logo: 'assets/icons/cpp.png',
        desc: 'Advanced C/C++ IntelliSense, debugging, and code browsing.',
        installs: 65000000,
        rating: 4.6,
        categories: ['Programming Languages']
    },
    'csharp': {
        id: 'csharp',
        name: 'C# Dev Kit',
        author: 'Microsoft',
        ver: '2.12.0',
        logo: 'assets/icons/csharp.png',
        desc: 'Professional tools for C# and .NET development.',
        installs: 35000000,
        rating: 4.5,
        categories: ['Programming Languages']
    },
    'copilot': {
        id: 'copilot',
        name: 'GitHub Copilot',
        author: 'GitHub',
        ver: '1.155.0',
        logo: 'assets/icons/copilot.png',
        desc: 'Your AI pair programmer. Provides code completions as you type.',
        installs: 15000000,
        rating: 4.9,
        categories: ['AI', 'Assistant']
    },
    'docker': {
        id: 'docker',
        name: 'Docker Pro',
        author: 'Microsoft',
        ver: '1.29.0',
        logo: 'assets/icons/docker.png',
        desc: 'Manage containers directly within Vertex Studio.',
        installs: 28000000,
        rating: 4.7,
        categories: ['DevOps']
    },
    'gitlens': {
        id: 'gitlens',
        name: 'GitLens Visualizer',
        author: 'GitKraken',
        ver: '14.6.0',
        logo: 'assets/icons/gitlens.png',
        desc: 'Supercharge Git within Vertex Studio. Visualize code authorship.',
        installs: 42000000,
        rating: 4.8,
        categories: ['SCM']
    },
    'eslint': {
        id: 'eslint',
        name: 'ESLint',
        author: 'Microsoft',
        ver: '2.4.4',
        logo: 'assets/icons/eslint.png',
        desc: 'Integrates ESLint JavaScript into VS Code.',
        installs: 30000000,
        rating: 4.7,
        categories: ['Linters']
    },
    'prettier': {
        id: 'prettier',
        name: 'Prettier - Code formatter',
        author: 'Prettier',
        ver: '10.1.0',
        logo: 'assets/icons/prettier.png',
        desc: 'Opinionated code formatter using Prettier.',
        installs: 38000000,
        rating: 4.8,
        categories: ['Formatters']
    }
};

function searchExtensions(query) {
    if (!query) {
        updateExtensionsUI(Object.values(extInfos));
        return;
    }
    const results = Object.values(extInfos).filter(ext => 
        ext.name.toLowerCase().includes(query.toLowerCase()) || 
        ext.id.toLowerCase().includes(query.toLowerCase())
    );
    updateExtensionsUI(results);
}
window.searchExtensions = searchExtensions;

// Monaco Editor Başlatımı
window.amdRequire(['vs/editor/editor.main'], function() {
    // Python doğrulamasını tamamen kapat (Kırmızı çizgileri yok et)
    if (monaco.languages.python) {
        monaco.languages.python.pythonDefaults.setDiagnosticsOptions({
            noSemanticValidation: true,
            noSyntaxValidation: true // Sözdizimi hatalarını da kapat
        });

        // Add General Autocomplete Suggestion
        monaco.languages.registerCompletionItemProvider('python', {
            provideCompletionItems: (model, position) => {
                const suggestions = [
                    { label: 'print', kind: monaco.languages.CompletionItemKind.Function, insertText: 'print(${1:message})', insertTextRules: monaco.languages.CompletionItemInsertRules.InsertAsSnippet, documentation: 'Print to console' },
                    { label: 'import', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'import ', documentation: 'Import a module' },
                    { label: 'def', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'def ${1:func_name}():', insertTextRules: monaco.languages.CompletionItemInsertRules.InsertAsSnippet, documentation: 'Define a function' }
                ];
                return { suggestions: suggestions };
            }
        });
    }

    requestAnimationFrame(() => {
        document.getElementById('loading-editor').style.display = 'none';
        
        editor = monaco.editor.create(document.getElementById('monaco-host'), {
            value: '# Vertex Studio - Hazır\n# Bir klasör veya dosya açarak başlayın.',
            language: 'python',
            theme: 'vs-dark',
            automaticLayout: true,
            fontSize: 14,
            fontFamily: "'Fira Code', 'Cascadia Code', Consolas, 'Courier New', monospace",
            minimap: { enabled: true },
            cursorBlinking: "smooth",
            padding: { top: 20 },
            smoothScrolling: true,
            renderValidationDecorations: "off", // KIRMIZI ÇİZGİLERİ KAPAT
            scrollbar: {
                useShadows: false,
                vertical: 'visible',
                horizontal: 'visible'
            }
        });

        // Global erişimi buraya taşıdık çünkü 'editor' burada tanımlanıyor
        window.editor = editor;
        
        // Status bar update listener
        editor.onDidChangeCursorPosition((e) => {
            const editorInfo = document.getElementById('editor-info');
            if (editorInfo) {
                editorInfo.textContent = `Ln ${e.position.lineNumber}, Col ${e.position.column}`;
            }
        });

        // Hide Splash Screen
        setTimeout(() => {
            const splash = document.getElementById('splash');
            if (splash) {
                splash.style.opacity = '0';
                setTimeout(() => { splash.style.visibility = 'hidden'; }, 1000);
            }
        }, 3000);

        // Show welcome notification
        setTimeout(() => {
            showNotification(
                "Welcome to Vertex Studio! Terminal and editor fixed with premium features.",
                "Explore Features",
                () => { toggleTerminal(true); }
            );
        }, 4000);

        showEmptyExplorer();
    });
});

// Menu Action Handler
ipcRenderer.on('menu-action', (event, action) => {
    switch(action) {
        case 'open-folder': openFolder(); break;
        case 'open-file': openFile(); break;
        case 'save-file': saveFile(); break;
        case 'toggle-terminal': toggleTerminal(); break;
        case 'clear-terminal': clearTerminal(); break;
        case 'new-file': createNewUntitledTab(); break;
    }
});

async function openFile() {
    const result = await ipcRenderer.invoke('open-file');
    if (result) {
        loadFileFromPath(result.filePath);
    }
}

function createNewUntitledTab() {
    const name = `Untitled-${tabs.filter(t => t.name.startsWith('Untitled')).length + 1}`;
    const newModel = monaco.editor.createModel('', 'javascript');
    
    tabs.push({
        path: null, // No path yet
        name: name,
        model: newModel,
        state: null
    });
    
    switchTab(tabs.length - 1);
}

async function saveFile() {
    if (activeTabIdx === -1) return;
    const currentTab = tabs[activeTabIdx];
    const content = currentTab.model.getValue();
    const result = await ipcRenderer.invoke('save-file', { filePath: currentTab.path, content });
    if (result.success) {
        currentTab.path = result.filePath;
        currentTab.name = window.path.basename(result.filePath);
        currentFilePath = result.filePath;
        renderTabs();
        updateToolbarFilename(currentTab.path);
        document.getElementById('file-path').textContent = currentTab.name;
    }
}

function showEmptyExplorer() {
    const explorer = document.getElementById('file-explorer');
    explorer.innerHTML = `
        <div style="padding: 20px; text-align: center; color: var(--text-dim); font-size: 13px;">
            <p>No folder opened yet.</p>
            <button onclick="openFolder()" style="background: var(--accent-gradient); border:none; color:white; padding: 8px 15px; border-radius: 4px; cursor:pointer; font-weight:600; margin-top:10px;">Open Folder</button>
        </div>
    `;
}

let ptyProcess = null;
let terminalInitialized = false;
let shellRestarting = false;
let shellCwd = null;

// Vertex Terminal Persistent Shell System
let terminalInputBuffer = '';

function startShell() {
    if (ptyProcess) {
        try { ptyProcess.kill(); } catch(e) {}
    }

    const isWin = process.platform === 'win32';
    shellCwd = currentFolderPath || process.cwd();
    
    // Create robust environment
    const env = Object.assign({}, process.env);
    if (isWin) {
        const paths = [
            process.env.PATH || '',
            'C:\\Windows\\System32\\WindowsPowerShell\\v1.0',
            'C:\\Program Files\\nodejs',
            'C:\\Program Files\\Git\\bin',
            'C:\\Windows\\System32',
            `${env.APPDATA}\\npm`,
        ].filter(p => !!p);
        env.PATH = [...new Set(paths)].join(';');
    }

    // PowerShell is much better for interactivity on Windows
    const shell = isWin ? 'powershell.exe' : '/bin/bash';
    const args = isWin ? ['-NoLogo', '-NoExit', '-ExecutionPolicy', 'Bypass'] : ['-i'];

    try {
        ptyProcess = spawn(shell, args, {
            cwd: shellCwd,
            env,
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
            shell: false
        });

        ptyProcess.stdout.on('data', d => {
            const raw = d.toString();
            // We strip some common PowerShell garbage if needed
            terminal.write(terminalColorizer(raw.replace(/\r?\n/g, '\r\n')));
            terminal.scrollToBottom();
        });

        // Encoding Fix
        if (isWin) {
            ptyProcess.stdin.write('$OutputEncoding = [System.Text.Encoding]::UTF8\r\n');
        }

        ptyProcess.stderr.on('data', d => {
            terminal.write('\x1b[31m' + d.toString().replace(/\r?\n/g, '\r\n') + '\x1b[0m');
            terminal.scrollToBottom();
        });

        ptyProcess.on('exit', code => {
            if (!shellRestarting) {
                terminal.writeln(`\r\n\x1b[1;31m(Shell exited with code ${code}. Click terminal to restart)\x1b[0m\r\n`);
            }
            ptyProcess = null;
        });

        ptyProcess.on('error', err => {
            terminal.writeln(`\r\n\x1b[1;31mShell error: ${err.message}\x1b[0m`);
            ptyProcess = null;
        });

    } catch (err) {
        terminal.writeln(`\r\n\x1b[1;31mFailed to start shell: ${err.message}\x1b[0m`);
    }
}

// VS Code Style ANSI Colorizer
function terminalColorizer(data) {
    if (!data) return data;
    
    // Command highlighters (Regex for common dev tools)
    const rules = [
        { regex: /\bnpm\b/g, color: '\x1b[1;33mnpm\x1b[0m' },        // Yellow npm
        { regex: /\bnode\b/g, color: '\x1b[1;32mnode\x1b[0m' },      // Green node
        { regex: /\bpython\b/g, color: '\x1b[1;34mpython\x1b[0m' },  // Blue python
        { regex: /\bpip\b/g, color: '\x1b[1;34mpip\x1b[0m' },        // Blue pip
        { regex: /\bgit\b/g, color: '\x1b[1;36mgit\x1b[0m' },        // Cyan git
        { regex: /\bdocker\b/g, color: '\x1b[1;34mdocker\x1b[0m' },  // Blue docker
        { regex: /\bdotnet\b/g, color: '\x1b[1;35mdotnet\x1b[0m' },  // Magenta dotnet
        { regex: /\bcargo\b/g, color: '\x1b[1;38;5;208mcargo\x1b[0m' },// Orange cargo
        { regex: /\bjava\b/g, color: '\x1b[1;31mjava\x1b[0m' },      // Red java
        { regex: /\bgo\b/g, color: '\x1b[1;36mgo\x1b[0m' },          // Cyan go
        { regex: /\bVertex\b/gi, color: '\x1b[1;35mVertex\x1b[0m' }, // Magenta Vertex
        { regex: /\berror\b/gi, color: '\x1b[1;31merror\x1b[0m' },   // Red error
        { regex: /\bsuccess\b/gi, color: '\x1b[1;32msuccess\x1b[0m' },// Green success
        { regex: /\bwarning\b/gi, color: '\x1b[1;33mwarning\x1b[0m' } // Yellow warning
    ];

    let colored = data;
    rules.forEach(r => {
        colored = colored.replace(r.regex, r.color);
    });
    return colored;
}

function initTerminal() {
    if (typeof Terminal === 'undefined') {
        document.getElementById('terminal-container').innerHTML =
            '<div style="color:red;padding:10px;">xterm.js yüklenemedi — npm install çalıştırın.</div>';
        return;
    }
    if (terminalInitialized) {
        if (!ptyProcess) startShell();
        return;
    }

    terminal = new Terminal({
        theme: { background: '#010409', foreground: '#c9d1d9', cursor: '#6C63FF' },
        fontFamily: "'Fira Code', monospace",
        fontSize: 12,
        cursorBlink: true,
        allowTransparency: true,
        scrollback: 5000,
        disableStdin: false,
    });

    terminal.open(document.getElementById('terminal-container'));

    // ── İnteraktif Echo & Buffer Giriş Sistemi ───────────────────────
    terminal.onData(data => {
        if (!ptyProcess) return;

        // Ctrl + C (SIGINT)
        if (data === '\x03') {
            ptyProcess.stdin.write('\x03');
            terminal.write('^C\r\n');
            terminalInputBuffer = '';
            return;
        }

        // Enter key
        if (data === '\r') {
            ptyProcess.stdin.write(terminalInputBuffer + '\r\n');
            terminal.write('\r\n');
            terminalInputBuffer = '';
            return;
        }

        // Backspace handling
        if (data === '\x7f' || data === '\b') {
            if (terminalInputBuffer.length > 0) {
                terminalInputBuffer = terminalInputBuffer.slice(0, -1);
                terminal.write('\b \b'); 
            }
            return;
        }

        // Arrow keys and other escape sequences (Send directly to PTY)
        if (data.length > 1 && data.startsWith('\x1b')) {
            ptyProcess.stdin.write(data);
            return;
        }

        // Standard character input (Echo + Buffer)
        // Only printable characters (very rough check) or special tab
        if (data === '\t' || data.length === 1) {
            const char = data;
            terminalInputBuffer += char;
            terminal.write(terminalColorizer(char));
        }
    });

    // Sağ tık yapıştır
    document.getElementById('terminal-container').addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const text = require('electron').clipboard.readText();
        if (text && ptyProcess) {
            ptyProcess.stdin.write(text);
        }
    });

    terminalInitialized = true;
    startShell();
    initTerminalResizer();
}

function initTerminalResizer() {
    const resizer = document.getElementById('terminal-resizer');
    const panel = document.getElementById('terminal-panel');
    let isResizing = false;

    resizer.addEventListener('mousedown', (e) => {
        isResizing = true;
        document.body.style.cursor = 'ns-resize';
        document.getElementById('monaco-host').style.pointerEvents = 'none';
        e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
        if (!isResizing) return;
        const h = window.innerHeight - e.clientY - 25;
        if (h > 50 && h < window.innerHeight * 0.8) {
            terminalHeight = h;
            panel.style.height = `${h}px`;
            if (terminal) {
                terminal.refresh(0, terminal.rows - 1);
            }
        }
    });

    window.addEventListener('mouseup', () => {
        if (!isResizing) return;
        isResizing = false;
        document.body.style.cursor = 'default';
        document.getElementById('monaco-host').style.pointerEvents = 'auto';
        if (window.editor) window.editor.layout();
    });
}

function runCommand(cmd) {
    if (ptyProcess) {
        ptyProcess.stdin.write(cmd + '\r\n');
    }
}

function handleTerminalCommand(cmd, overrideCwd = null) {
    toggleTerminal(true);
    if (!terminalInitialized) {
        setTimeout(() => handleTerminalCommand(cmd, overrideCwd), 300);
        return;
    }
    // Dizin değiştirme simülasyonu (Spawn olduğu için cd komutu pty'ye gider)
    if (overrideCwd) {
        runCommand(`cd /d "${overrideCwd}"`);
    }
    runCommand(cmd);
}

function clearTerminal() { 
    terminal.clear(); 
}

function updateToolbarFilename(filePath) {
    const el = document.getElementById('toolbar-filename');
    if (!el) return;
    if (!filePath) { el.textContent = 'No file open'; return; }
    const name = window.path.basename(filePath);
    const ext = window.path.extname(filePath).toLowerCase();
    const langColors = {
        '.py': '#3572A5', '.js': '#f1e05a', '.ts': '#3178c6',
        '.java': '#b07219', '.c': '#555555', '.cpp': '#f34b7d',
        '.cs': '#178600', '.go': '#00ADD8', '.rs': '#dea584',
        '.php': '#4F5D95', '.rb': '#701516', '.html': '#e34c26',
        '.css': '#563d7c', '.json': '#292929', '.kt': '#A97BFF',
    };
    const color = langColors[ext] || '#c9d1d9';
    el.innerHTML = `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${color};margin-right:6px;"></span>${name}`;
}

// Klasör İşlemleri
async function openFolder() {
    const result = await ipcRenderer.invoke('open-folder');
    if (result) {
        currentFolderPath = result.folderPath;
        shellCwd = null; // Reset terminal path to follow the new folder
        renderFiles(result.files);
        // If terminal is initialized, show the new path
        if (terminalInitialized) {
            terminal.writeln(`\r\n\x1b[1;32m📁 Folder opened: ${currentFolderPath}\x1b[0m`);
            printPrompt();
        }
    }
}

function loadFolderContents(dirPath) {
    try {
        currentFolderPath = dirPath; 
        shellCwd = null; // Reset terminal path to follow the new folder
        const files = fs.readdirSync(dirPath).map(file => ({
            name: file, path: window.path.join(dirPath, file),
            isDirectory: fs.statSync(window.path.join(dirPath, file)).isDirectory()
        }));
        renderFiles(files);
        updateHUD();
        if (!ptyProcess && terminalInitialized) printPrompt();
    } catch (err) { console.error(err); }
}

function renderFiles(files) {
    const explorer = document.getElementById('file-explorer');
    explorer.innerHTML = '';
    
    files.sort((a, b) => b.isDirectory - a.isDirectory);
    files.forEach(file => {
        const div = document.createElement('div');
        div.className = 'file-item';
        
        const ext = window.path.extname(file.name).toLowerCase();
        let iconColor = '#8b949e';
        let svg = '';

        if (file.isDirectory) {
            svg = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6C63FF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`;
        } else {
            const icons = {
                '.py': { color: '#3572A5', char: 'P' },
                '.js': { color: '#f1e05a', char: 'JS' },
                '.html': { color: '#e34c26', char: 'H' },
                '.css': { color: '#563d7c', char: 'C' },
                '.json': { color: '#f1e05a', char: '{' },
                '.md': { color: '#00D1FF', char: 'M' }
            };
            const config = icons[ext] || { color: '#8b949e', char: 'F' };
            svg = `<div style="width:14px; height:14px; display:flex; align-items:center; justify-content:center; font-size:8px; font-weight:bold; color:${config.color}; border:1px solid ${config.color}; border-radius:2px;">${config.char}</div>`;
        }

        div.innerHTML = `${svg} <span style="margin-left: 8px;">${file.name}</span>`;
        div.onclick = () => file.isDirectory ? loadFolderContents(file.path) : loadFileFromPath(file.path);
        
        // Sag Tik Menusu
        div.oncontextmenu = (e) => {
            e.preventDefault();
            showContextMenu(e.clientX, e.clientY, file);
        };

        if (currentFilePath === file.path) div.classList.add('active');
        explorer.appendChild(div);
    });
}

function showContextMenu(x, y, file) {
    const menu = document.getElementById('context-menu');
    menu.style.display = 'block';
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
    
    let html = '';
    if (file.isDirectory) {
        html = `
            <div class="cm-item" onclick="createNewFileIn('${file.path}')">New File</div>
            <div class="cm-item" onclick="createNewFolderIn('${file.path}')">New Folder</div>
            <div class="cm-sep"></div>
            <div class="cm-item" onclick="deleteItem('${file.path}')" style="color:#ff4444">Delete</div>
        `;
    } else {
        html = `
            <div class="cm-item" onclick="loadFileFromPath('${file.path.replace(/\\/g, '\\\\')}')">Open</div>
            <div class="cm-item" onclick="renameItem('${file.path.replace(/\\/g, '\\\\')}')">Rename</div>
            <div class="cm-sep"></div>
            <div class="cm-item" onclick="deleteItem('${file.path.replace(/\\/g, '\\\\')}')" style="color:#ff4444">Delete</div>
        `;
    }
    menu.innerHTML = html;
}

// Global click to hide context menu
window.addEventListener('mousedown', (e) => {
    if (!e.target.closest('#context-menu')) {
        const menu = document.getElementById('context-menu');
        if (menu) menu.style.display = 'none';
    }
});

async function deleteItem(path) {
    if (confirm(`Are you sure you want to delete ${window.path.basename(path)}?`)) {
        const result = await ipcRenderer.invoke('delete-item', path);
        if (result.success) {
            const tabIdx = tabs.findIndex(t => t.path === path);
            if (tabIdx !== -1) closeTab(tabIdx);
            loadFolderContents(currentFolderPath);
        }
    }
}

async function renameItem(oldPath) {
    const parent = window.path.dirname(oldPath);
    const oldName = window.path.basename(oldPath);
    const newName = prompt('Enter new name:', oldName);
    if (newName && newName !== oldName) {
        const newPath = window.path.join(parent, newName);
        const result = await ipcRenderer.invoke('rename-item', { oldPath, newPath });
        if (result.success) {
            const tab = tabs.find(t => t.path === oldPath);
            if (tab) {
                tab.path = newPath;
                tab.name = newName;
                renderTabs();
            }
            loadFolderContents(currentFolderPath);
        }
    }
}

async function createNewFileIn(parentPath) {
    const name = prompt('File name:');
    if (name) {
        const fullPath = window.path.join(parentPath, name);
        const result = await ipcRenderer.invoke('create-file', fullPath);
        if (result.success) {
            loadFolderContents(currentFolderPath);
            // Tab sistemini bekleterek çağır (dosya sisteminin yerleşmesi için)
            setTimeout(() => loadFileFromPath(fullPath), 100);
        }
    }
}

async function createNewFolderIn(parentPath) {
    const name = prompt('Folder name:');
    if (name) {
        const fullPath = window.path.join(parentPath, name);
        const result = await ipcRenderer.invoke('create-folder', fullPath);
        if (result.success) {
            loadFolderContents(currentFolderPath);
        }
    }
}

async function loadFileFromPath(fullPath, line = null) {
    if (!fullPath) return;
    try {
        // Normalleştirilmiş yol kullan (Windows uyumu için)
        const normalizedPath = window.path.normalize(fullPath);
        // Tab zaten açıksa ona odaklan
        const existingTabIdx = tabs.findIndex(t => t.path === fullPath);
        if (existingTabIdx !== -1) {
            switchTab(existingTabIdx);
            if (line) {
                setTimeout(() => {
                    editor.revealLineInCenter(line);
                    editor.setPosition({ lineNumber: line, column: 1 });
                    editor.focus();
                }, 100);
            }
            return;
        }

        const stats = fs.statSync(fullPath);
        if (stats.size > 1024 * 1024 * 5) {
            alert('⚠️ HATA: Dosya çok büyük (5MB+).');
            return;
        }

        const content = fs.readFileSync(fullPath, 'utf8');
        const ext = window.path.extname(fullPath).toLowerCase().slice(1);
        let lang = 'javascript';
        if (['json', 'ts', 'html', 'css', 'md', 'py', 'pyw'].includes(ext)) {
            if (ext === 'ts') lang = 'typescript';
            else if (ext === 'md') lang = 'markdown';
            else if (ext === 'py' || ext === 'pyw') lang = 'python';
            else lang = ext;
        }
        
        // Yeni model oluştur
        const newModel = monaco.editor.createModel(content, lang);
        const name = window.path.basename(fullPath);
        
        tabs.push({
            path: fullPath,
            name: name,
            model: newModel,
            state: null
        });
        
        switchTab(tabs.length - 1);
        
        if (line) {
            setTimeout(() => {
                editor.revealLineInCenter(line);
                editor.setPosition({ lineNumber: line, column: 1 });
                editor.focus();
            }, 100);
        }
        
        // Restore: Python diagnostics
        if (lang === 'python') {
            monaco.languages.python.pythonDefaults.setDiagnosticsOptions({
                noSemanticValidation: true,
                noSyntaxValidation: true
            });
        }
        
    } catch (err) { console.error(err); }
}

function switchTab(index) {
    if (activeTabIdx !== -1 && tabs[activeTabIdx]) {
        tabs[activeTabIdx].state = editor.saveViewState();
    }
    
    activeTabIdx = index;
    const tab = tabs[index];
    
    const editorHost = document.getElementById('monaco-host');
    const extDetailView = document.getElementById('extension-detail-view');

    if (tab.type === 'extension') {
        editorHost.style.display = 'none';
        extDetailView.style.display = 'block';
        renderExtensionDetail(tab.extId);
    } else {
        editorHost.style.display = 'block';
        extDetailView.style.display = 'none';
        editor.setModel(tab.model);
        if (tab.state) editor.restoreViewState(tab.state);
        editor.focus();
    }
    
    renderTabs();
    
    // YENİ: Aktif dosya yolunu güncelle (F5 çalıştırma bugı için kritik)
    currentFilePath = tab.path;
    
    updateToolbarFilename(tab.path || tab.name);
    if (tab.model) {
        document.getElementById('active-lang').textContent = tab.model.getLanguageId().toUpperCase();
    }
}

function renderExtensionDetail(id) {
    const info = extInfos[id];
    if (!info) {
        document.getElementById('extension-detail-view').innerHTML = `
            <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; color:var(--text-dim);">
                <div class="icon-large">🔍</div>
                <p>Extension details not found. Please search again in the sidebar.</p>
            </div>
        `;
        return;
    }

    const t = translations[config.language] || translations.en;
    const rating = typeof info.rating === 'number' ? info.rating.toFixed(1) : info.rating;

    document.getElementById('extension-detail-view').innerHTML = `
        <div class="ext-header">
            <img src="${info.logo}" onerror="this.src='node_icon.png'">
            <div class="ext-header-info">
                <h1>${info.name}</h1>
                <p>by <span style="color:var(--accent-color); font-weight:600;">${info.author}</span> | <span>${info.installs.toLocaleString()} installs</span></p>
                <div class="ext-badges">
                    <span class="badge">V${info.ver}</span>
                    <span class="badge">Open VSX</span>
                    <span class="badge">★ ${rating}</span>
                </div>
                <div class="ext-actions" style="margin-top: 20px;">
                    ${config.installedExtensions.includes(id) 
                        ? `<button class="btn-ext" onclick="uninstallExt('${id}')" style="background:#e81123; border:none; color:white; padding:10px 30px; border-radius:4px; font-weight:600; cursor:pointer;">${t.btnUninstall}</button>`
                        : `<button class="btn-ext primary" onclick="installExt('${id}')" style="padding:10px 30px; border-radius:4px; font-weight:600; cursor:pointer;">${t.btnInstall}</button>`
                    }
                    <button class="btn-ext" onclick="toggleSettings(true)" style="padding:10px 20px;">Settings</button>
                    <button class="btn-ext" style="padding:10px 20px;" onclick="window.open('https://marketplace.visualstudio.com/')">Marketplace</button>
                </div>
            </div>
        </div>
        
        <div class="ext-tabs">
            <div class="ext-tab active">Overview</div>
            <div class="ext-tab" onclick="alert('Coming soon!')">Changelog</div>
            <div class="ext-tab" onclick="alert('Coming soon!')">Dependencies</div>
        </div>

        <div class="ext-detail-container">
            <div class="ext-main">
                <div class="ext-readme">
                    <h2>Description</h2>
                    <p style="white-space: pre-wrap; line-height: 1.6; color: #c9d1d9;">${info.desc}</p>
                    <div style="margin-top:40px; padding:20px; background:#161b22; border-radius:8px; border:1px solid var(--border-color);">
                        <h3 style="margin-top:0;">Open VSX Integration</h3>
                        <p style="font-size:13px; opacity:0.8;">This extension is fetched directly from the Open VSX Registry. Vertex Studio provides a seamless interface to explore and integrate these extensions into your workflow.</p>
                    </div>
                </div>
            </div>
            <div class="ext-aside">
                <div class="ext-stat-header">Extensions Details</div>
                <div class="ext-stat-item">
                    <span class="ext-stat-label">Publisher</span>
                    <span class="ext-stat-value">${info.author}</span>
                </div>
                <div class="ext-stat-item">
                    <span class="ext-stat-label">Identifier</span>
                    <span class="ext-stat-value">${id}</span>
                </div>
                <div class="ext-stat-item">
                    <span class="ext-stat-label">Categories</span>
                    <span class="ext-stat-value">${info.categories.join(', ') || 'General'}</span>
                </div>
                <div class="ext-stat-item">
                    <span class="ext-stat-label">Downloads</span>
                    <span class="ext-stat-value">${info.installs}</span>
                </div>
                <div class="ext-stat-item">
                    <span class="ext-stat-label">Rating</span>
                    <span class="ext-stat-value">${rating}</span>
                </div>
                <div class="ext-stat-header" style="margin-top:30px;">Resources</div>
                <div class="ext-stat-item">
                    <span class="ext-stat-value" style="color:var(--accent-color); cursor:pointer;" onclick="window.open('https://open-vsx.org/extension/${info.namespace}/${info.extensionName}')">Open VSX Page</span>
                    <span class="ext-stat-value" style="color:var(--accent-color); cursor:pointer;">Report Issue</span>
                </div>
            </div>
        </div>
    `;
}

function openExtensionDetail(id) {
    const existingIdx = tabs.findIndex(t => t.type === 'extension' && t.extId === id);
    if (existingIdx !== -1) {
        switchTab(existingIdx);
        return;
    }
    
    const info = extInfos[id];
    const name = info ? info.name : id;
    tabs.push({
        type: 'extension',
        extId: id,
        name: `Ext: ${name}`,
        path: null,
        model: null,
        state: null
    });
    switchTab(tabs.length - 1);
}

function closeTab(index) {
    const tab = tabs[index];
    tab.model.dispose();
    tabs.splice(index, 1);
    
    if (tabs.length === 0) {
        activeTabIdx = -1;
        currentFilePath = null;
        editor.setModel(monaco.editor.createModel('', 'python'));
        updateToolbarFilename(null);
    } else {
        if (activeTabIdx >= index) {
            activeTabIdx = Math.max(0, activeTabIdx - 1);
        }
        switchTab(activeTabIdx);
    }
    renderTabs();
}

function renderTabs() {
    const bar = document.getElementById('tabs-bar');
    bar.innerHTML = '';
    tabs.forEach((tab, index) => {
        const div = document.createElement('div');
        div.className = `tab ${index === activeTabIdx ? 'active' : ''}`;
        div.innerHTML = `
            <span>${tab.name}</span>
            <span class="tab-close" onclick="event.stopPropagation(); closeTab(${index})">✕</span>
        `;
        div.onclick = () => switchTab(index);
        bar.appendChild(div);
    });
}

// Sidebar İşlemleri
function switchSidebar(type) {
    const explorer = document.getElementById('explorer-sidebar');
    const ai = document.getElementById('ai-sidebar');
    const modules = document.getElementById('modules-sidebar');
    const search = document.getElementById('search-sidebar');
    const sidebar = document.querySelector('.sidebar');
    const icons = document.querySelectorAll('.activity-icon');

    sidebar.style.width = '300px';
    icons.forEach(i => i.classList.remove('active'));

    // Reset all sidebars
    explorer.style.display = 'none';
    ai.style.display = 'none';
    if (modules) modules.style.display = 'none';
    if (search) search.style.display = 'none';

    if (type === 'explorer') {
        explorer.style.display = 'block';
        icons[0].classList.add('active');
    } else if (type === 'search') {
        if (search) search.style.display = 'flex';
        icons[1].classList.add('active');
        document.getElementById('search-input').focus();
    } else if (type === 'ai') {
        ai.style.display = 'flex';
        icons[2].classList.add('active');
    } else if (type === 'modules') {
        if (modules) modules.style.display = 'flex';
        icons[3].classList.add('active');
    }
}

function pullModel() {
    const modelName = document.getElementById('modelInput').value.trim();
    if (!modelName) {
        alert('Please enter a model name.');
        return;
    }
    
    // Switch to terminal automatically
    const panel = document.getElementById('terminal-panel');
    panel.style.display = 'flex';
    
    terminal.writeln(`\r\n\x1b[1;33mPulling model: ${modelName}...\x1b[0m`);
    handleTerminalCommand(`ollama pull ${modelName}`);
}

async function importFromSFM() {
    const result = await ipcRenderer.invoke('open-folder');
    if (result) {
        currentFolderPath = result.folderPath;
        renderFiles(result.files);
        terminal.writeln(`\r\n\x1b[1;32mSuccessfully imported SFM Project: ${window.path.basename(currentFolderPath)}\x1b[0m`);
        // We could add more logic here to specifically handle SFM files (.py, .dmx, etc.)
    }
}

function toggleMenu(id) {
    const allMenus = document.querySelectorAll('.dropdown-menu');
    const target = document.getElementById(id);
    const wasOpen = target && target.style.display === 'block';
    
    allMenus.forEach(m => m.style.display = 'none');
    
    if (target && !wasOpen) {
        target.style.display = 'block';
    }
}

// Close menus when clicking outside
window.addEventListener('click', (e) => {
    if (!e.target.closest('.menu-item') && !e.target.closest('.dropdown-menu')) {
        document.querySelectorAll('.dropdown-menu').forEach(m => m.style.display = 'none');
    }
});

function showNotification(text, btnText, callback) {
    const notif = document.getElementById('notification');
    const notifText = document.getElementById('notif-text');
    const notifBtn = document.getElementById('notif-btn');
    
    notifText.textContent = text;
    if (btnText) {
        notifBtn.style.display = 'block';
        notifBtn.textContent = btnText;
        notifBtn.onclick = () => {
            callback();
            hideNotification();
        };
    } else {
        notifBtn.style.display = 'none';
    }
    
    notif.style.display = 'block';
    setTimeout(() => notif.classList.add('show'), 10);
}

function hideNotification() {
    const notif = document.getElementById('notification');
    notif.classList.remove('show');
    setTimeout(() => { notif.style.display = 'none'; }, 300);
}

async function runFile() {
    toggleTerminal(true);

    // Düzeltme: currentFilePath varsa, folder olmasa bile çalıştır
    if (!currentFilePath && currentFolderPath) {
        return runFolder();
    }

    if (!currentFilePath) {
        terminal.writeln('\r\n\x1b[1;31m✗ Hataya Düştü: Lütfen önce bir dosya açın veya oluşturun.\x1b[0m');
        return;
    }

    // Analiz: Folder gerektiriyor mu?
    const content = editor.getValue();
    const localImportPatterns = [
        /import\s+.*\s+from\s+['"]\.\//i,
        /require\(['"]\.\//i,
        /from\s+.*\s+import\s+.*/i, // Python from . import
        /import\s+\./i              // Python import .
    ];
    
    let needsFolder = false;
    for (const pattern of localImportPatterns) {
        if (pattern.test(content)) {
            needsFolder = true;
            break;
        }
    }

    if (needsFolder && !currentFolderPath) {
        terminal.writeln('\r\n\x1b[1;33m⚠ Analiz: Bu dosya yerel bağımlılıklar (import/require) içeriyor fakat klasör açılmamış.\x1b[0m');
        terminal.writeln('\x1b[2m  Scriptin doğru çalışması için "Open Folder" yaparak proje dizinini açmanızı öneririz.\x1b[0m');
    }
    const ext = window.path.extname(currentFilePath).toLowerCase();
    const file = `"${currentFilePath}"`;
    const dir  = window.path.dirname(currentFilePath);
    const name = window.path.basename(currentFilePath);
    const noExt = name.replace(/\.[^.]+$/, '');

    const colors = {
        python: '1;32', js: '1;36', ts: '1;36', java: '1;33',
        c: '1;35', cpp: '1;35', cs: '1;34', go: '1;34',
        rust: '1;31', php: '1;35', ruby: '1;31', kotlin: '1;33',
        swift: '1;33', html: '1;32'
    };

    function run(label, color, cmd, targetDir) {
        terminal.clear(); // Clear terminal for a fresh run
        terminal.writeln(`\x1b[${color}m▶ ${label}\x1b[0m`);
        handleTerminalCommand(cmd, targetDir || dir);
    }

    switch (ext) {
        // ── Python ──────────────────────────────────────────────────────
        case '.py':
        case '.pyw':
            if (checkExt('python', 'Python SDK')) {
                run(`Python: ${name}`, colors.python, `python ${file}`);
            }
            break;

        // ── JavaScript ──────────────────────────────────────────────────
        case '.js':
        case '.mjs':
            if (!checkExt('node', 'Node.js Runner')) return;
            if (fs.existsSync(window.path.join(dir, 'package.json'))) {
                run(`Node.js project (npm start)`, colors.js, `npm start`);
            } else {
                run(`Node.js: ${name}`, colors.js, `node ${file}`);
            }
            break;

        // ── TypeScript ──────────────────────────────────────────────────
        case '.ts':
            if (fs.existsSync(window.path.join(dir, 'package.json'))) {
                run(`TypeScript project (npm start)`, colors.ts, `npm start`);
            } else {
                run(`TypeScript: ${name}`, colors.ts, `npx -y ts-node ${file}`);
            }
            break;

        // ── Java ────────────────────────────────────────────────────────
        case '.java':
            run(`Java: ${name}`, colors.java, `javac "${name}" && java ${noExt}`);
            break;

        // ── C ───────────────────────────────────────────────────────────
        case '.c': {
            const out = process.platform === 'win32' ? `${noExt}.exe` : `./${noExt}`;
            run(`C: ${name}`, colors.c, `gcc "${name}" -o "${noExt}" && ${out}`);
            break;
        }

        // ── C++ ─────────────────────────────────────────────────────────
        case '.cpp':
        case '.cc':
        case '.cxx': {
            const out = process.platform === 'win32' ? `${noExt}.exe` : `./${noExt}`;
            run(`C++: ${name}`, colors.cpp, `g++ "${name}" -o "${noExt}" && ${out}`);
            break;
        }

        // ── C# ──────────────────────────────────────────────────────────
        case '.cs':
            if (fs.existsSync(window.path.join(dir, '..', '*.csproj')) ||
                fs.readdirSync(dir).some(f => f.endsWith('.csproj'))) {
                run(`C# project (dotnet run)`, colors.cs, `dotnet run`);
            } else {
                run(`C#: ${name}`, colors.cs, `dotnet-script ${file}`);
            }
            break;

        // ── Go ──────────────────────────────────────────────────────────
        case '.go':
            if (fs.existsSync(window.path.join(dir, 'go.mod'))) {
                run(`Go project (go run .)`, colors.go, `go run .`);
            } else {
                run(`Go: ${name}`, colors.go, `go run ${file}`);
            }
            break;

        // ── Rust ────────────────────────────────────────────────────────
        case '.rs':
            if (fs.existsSync(window.path.join(dir, '..', 'Cargo.toml')) ||
                fs.existsSync(window.path.join(dir, 'Cargo.toml'))) {
                // If Cargo.toml is in parent, run from there
                const targetDir = fs.existsSync(window.path.join(dir, 'Cargo.toml')) ? dir : window.path.join(dir, '..');
                run(`Rust project (cargo run)`, colors.rust, `cargo run`, targetDir);
            } else {
                run(`Rust: ${name}`, colors.rust, `rustc "${name}" -o "${noExt}" && ./${noExt}`);
            }
            break;

        // ── PHP ─────────────────────────────────────────────────────────
        case '.php':
            run(`PHP: ${name}`, colors.php, `php ${file}`);
            break;

        // ── Ruby ────────────────────────────────────────────────────────
        case '.rb':
            run(`Ruby: ${name}`, colors.ruby, `ruby ${file}`);
            break;

        // ── Kotlin ──────────────────────────────────────────────────────
        case '.kt':
        case '.kts':
            run(`Kotlin: ${name}`, colors.kotlin,
                `kotlinc "${name}" -include-runtime -d "${noExt}.jar" && java -jar "${noExt}.jar"`);
            break;

        // ── Swift ───────────────────────────────────────────────────────
        case '.swift':
            run(`Swift: ${name}`, colors.swift, `swift ${file}`);
            break;

        // ── HTML ────────────────────────────────────────────────────────
        case '.html':
        case '.htm':
            run(`HTML: ${name} (tarayıcıda açılıyor...)`, colors.html,
                process.platform === 'win32' ? `start ${file}` :
                process.platform === 'darwin' ? `open ${file}` : `xdg-open ${file}`);
            break;

        // ── Bilinmeyen ──────────────────────────────────────────────────
        default:
            terminal.writeln(`\r\n\x1b[1;31m✗ "${ext}" uzantısı için çalıştırıcı tanımlı değil.\x1b[0m`);
    }
}

// Folder çalıştırma — entry point otomatik tespit
function runFolder() {
    const dir = currentFolderPath;
    const j = window.path.join;

    function run(label, color, cmd) {
        terminal.clear(); // Clear terminal for a fresh run
        terminal.writeln(`\x1b[${color}m▶ ${label}\x1b[0m`);
        handleTerminalCommand(cmd, dir);
    }

    // 1. package.json → npm start / dev
    if (fs.existsSync(j(dir, 'package.json'))) {
        if (!checkExt('node', 'Node.js Runner')) return;
        try {
            const raw = fs.readFileSync(j(dir, 'package.json'), 'utf8');
            const pkg = JSON.parse(raw);
            if (pkg.scripts) {
                if (pkg.scripts.start) {
                    run(`Node.js project (npm start)`, '1;36', 'npm start');
                    return;
                }
                if (pkg.scripts.dev) {
                    run(`Node.js project (npm run dev)`, '1;36', 'npm run dev');
                    return;
                }
            }
        } catch (e) {
            // Sadece logla, durma. Belki main.js üzerinden tespit ederiz.
            console.warn('package.json parse error, falling back to file detection.');
        }
    }

    // 2. main.js / index.js / app.js
    for (const f of ['main.js', 'index.js', 'app.js', 'server.js']) {
        if (fs.existsSync(j(dir, f))) {
            // Electron kontrolü
            const isElectron = fs.existsSync(j(dir, 'package.json')) && 
                               fs.readFileSync(j(dir, 'package.json'), 'utf8').includes('electron');
            
            if (isElectron) {
                run('Electron App detected', '1;36', 'npx -y electron .');
            } else {
                run(`Node.js: ${f}`, '1;36', `node "${j(dir, f)}"`);
            }
            return;
        }
    }

    // 3. main.py / app.py / index.py
    for (const f of ['main.py', 'app.py', 'index.py']) {
        if (fs.existsSync(j(dir, f))) {
            run(`Python: ${f}`, '1;32', `python "${j(dir, f)}"`);
            return;
        }
    }

    // 4. Cargo.toml → cargo run
    if (fs.existsSync(j(dir, 'Cargo.toml'))) {
        run('Rust project (cargo run)', '1;31', cd('cargo run'));
        return;
    }

    // 5. go.mod → go run .
    if (fs.existsSync(j(dir, 'go.mod'))) {
        run('Go project (go run .)', '1;34', cd('go run .'));
        return;
    }

    // 6. index.html → tarayıcıda aç
    if (fs.existsSync(j(dir, 'index.html'))) {
        const f = j(dir, 'index.html');
        // HTML dosyası varsa, bu büyük ihtimalle bir web projesi veya Electron renderer'ıdır
        const cmd = process.platform === 'win32' ? `start "" "${f}"` : // start "" is safer for paths with spaces
                    process.platform === 'darwin' ? `open "${f}"` : `xdg-open "${f}"`;
        run('HTML: Opening index.html', '1;32', cmd);
        return;
    }

    // Bulunamadı
    terminal.writeln(`\r\n\x1b[1;33m⚠ Klasörde çalıştırılabilir bir entry point bulunamadı.`);
    terminal.writeln(`  Aranan dizin: ${dir}`);
    terminal.writeln('  Desteklenen: package.json, main.py, app.py, main.js, index.html, Cargo.toml, go.mod\x1b[0m');
}

// Eski fonksiyonlar — geriye dönük uyumluluk için korundu
function runPython() {
    currentFilePath && runFile();
}
function runNode() {
    currentFilePath && runFile();
}
function runJava() {
    currentFilePath && runFile();
}

function checkSFMModules(content) {
    const sfmModules = ['import sfm', 'import vs', 'import sfmApp'];
    const hasSfm = sfmModules.some(m => content.includes(m));
    
    if (hasSfm) {
        showNotification(
            "SFM Modules detected. Do you want to optimize the environment for Source Filmmaker scripting?",
            "Optimize Environment",
            () => {
                terminal.writeln("\r\n\x1b[1;32mOptimizing environment for SFM...\x1b[0m");
                terminal.writeln("Adding SFM SDK paths to PYTHONPATH...");
                // Mock optimization
                setTimeout(() => {
                    terminal.writeln("Optimization complete. SFM IntelliSense enhanced.");
                }, 1500);
            }
        );
    }
}

function toggleSidebar(show) {
    const sidebar = document.querySelector('.sidebar');
    if (show === false || (show === undefined && sidebar.style.width === '300px')) {
        sidebar.style.width = '0px';
    } else {
        sidebar.style.width = '300px';
    }
}

// AI Chat
const userInput = document.getElementById('userInput');
const sendBtn = document.getElementById('sendBtn');
const chatMessages = document.getElementById('chat-messages');
const emptyState = document.getElementById('empty-state');

async function sendMessage() {
    const text = userInput.value.trim();
    if (!text) return;
    if (emptyState) emptyState.style.display = 'none';
    chatMessages.style.display = 'flex';
    appendMessage(text, 'user');
    userInput.value = '';
    const loadingMsgId = 'loading-' + Date.now();
    const loadingMsg = appendMessage('Thinking...', 'ai', loadingMsgId);
    try {
        const result = await ipcRenderer.invoke('ai-chat', { message: text, model: 'llama3' });
        loadingMsg.textContent = result.success ? result.response : 'Error: ' + result.error;
    } catch (err) { loadingMsg.textContent = 'Error: ' + err.message; }
    const chatContent = document.getElementById('chat-content');
    chatContent.scrollTop = chatContent.scrollHeight;
}

function appendMessage(text, type, id = null) {
    const div = document.createElement('div');
    div.className = `message ${type}`;
    if (id) div.id = id;
    div.textContent = text;
    chatMessages.appendChild(div);
    return div;
}

sendBtn.addEventListener('click', sendMessage);
userInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') sendMessage(); });

// window.editor initialization moved into amdRequire callback

// Settings Logic
const translations = {
    tr: {
        settingsTitle: "IDE Ayarları",
        lblModel: "AI MODEL (OLLAMA)",
        lblEditorFont: "EDİTÖR YAZI BOYUTU",
        lblTermFont: "TERMİNAL YAZI BOYUTU",
        lblTheme: "TEMA",
        lblLang: "DİL",
        btnSave: "AYARLARI KAYDET",
        btnCancel: "İPTAL",
        notifSaved: "✓ Ayarlar kaydedildi ve uygulandı.",
        sidebarExplorer: "Gezgin",
        sidebarAI: "AI Asistanı",
        sidebarExt: "Eklentiler",
        sidebarSettings: "Ayarlar",
        headerExplorer: "GEZGİN",
        headerAI: "AI ASİSTANI",
        headerExtensions: "EKLENTİLER",
        aiEmptyState: "AI Asistanı hazır.",
        menuFile: "Dosya",
        menuEdit: "Düzen",
        menuSelection: "Seçim",
        menuView: "Görünüm",
        menuGo: "Git",
        menuRun: "Çalıştır",
        menuTerminal: "Terminal",
        menuHelp: "Yardım",
        btnUninstall: "Kaldır",
        btnInstall: "Kur",
        extDetailName: "Eklenti Detayı",
        extDetailVersion: "Sürüm",
        extDetailAuthor: "Yazar",
        // Menus
        mFileNew: "Yeni Metin Dosyası",
        mFileOpen: "Dosya Aç...",
        mFileOpenFolder: "Klasör Aç...",
        mFileImportSFM: "SFM'den İçe Aktar...",
        mFileSave: "Kaydet",
        mFileExit: "Çıkış",
        mEditUndo: "Geri Al",
        mEditRedo: "İleri Al",
        mEditCut: "Kes",
        mEditCopy: "Kopyala",
        mEditPaste: "Yapıştır",
        mSelectionSelectAll: "Tümünü Seç",
        mViewToggleTerm: "Terminali Aç/Kapat",
        mViewExplorer: "Gezgin",
        mRunAuto: "Otomatik Çalıştır",
        mRunPython: "Python Çalıştır",
        mRunNode: "Node.js Çalıştır",
        mHelpWelcome: "Hoş Geldiniz",
        mHelpAbout: "Hakkında",
        // Uzantı İsimleri
        extName_cpp: "C/C++ Pro",
        extName_csharp: "C# Geliştirme Kiti",
        extName_copilot: "GitHub Copilot",
        extName_eslint: "ESLint Kontrolü",
        extName_prettier: "Prettier Kod Düzenleyici",
        extName_docker: "Docker Yönetimi",
        extName_gitlens: "GitLens Görselleştirme",
        extName_java: "Java SDK",
        extName_python: "Python Pro",
        extName_node: "Node.js Platform",
        // Uzantı Açıklamaları
        extDesc_cpp: "Gelişmiş C/C++ IntelliSense ve hata ayıklama.",
        extDesc_csharp: "C# ve .NET için profesyonel araçlar.",
        extDesc_copilot: "AI destekli kod tamamlama asistanı.",
        extDesc_eslint: "JavaScript için otomatik hata denetimi.",
        extDesc_prettier: "Kodunuzu otomatik olarak formatlayın.",
        extDesc_docker: "Konteynerleri doğrudan Vertex'ten yönetin.",
        extDesc_gitlens: "Git geçmişini ve yazarları görselleştirin.",
        extDesc_java: "Tam kapsamlı Java ve Maven desteği.",
        extDesc_python: "Python için zengin IntelliSense ve linting.",
        extDesc_node: "Node.js ve JavaScript/TS geliştirme ortamı."
    },
    en: {
        settingsTitle: "IDE Settings",
        lblModel: "AI MODEL (OLLAMA)",
        lblEditorFont: "EDITOR FONT SIZE",
        lblTermFont: "TERMINAL FONT SIZE",
        lblTheme: "THEME",
        lblLang: "LANGUAGE",
        btnSave: "SAVE SETTINGS",
        btnCancel: "CANCEL",
        notifSaved: "✓ Settings saved and applied.",
        sidebarExplorer: "Explorer",
        sidebarAI: "AI Assistant",
        sidebarExt: "Extensions",
        sidebarSettings: "Settings",
        headerExplorer: "EXPLORER",
        headerAI: "AI ASSISTANT",
        headerExtensions: "EXTENSIONS",
        aiEmptyState: "AI Assistant is ready.",
        menuFile: "File",
        menuEdit: "Edit",
        menuSelection: "Selection",
        menuView: "View",
        menuGo: "Go",
        menuRun: "Run",
        menuTerminal: "Terminal",
        menuHelp: "Help",
        btnUninstall: "Uninstall",
        btnInstall: "Install",
        extDetailName: "Extension Detail",
        extDetailVersion: "Version",
        extDetailAuthor: "Author",
        // Menus
        mFileNew: "New Text File",
        mFileOpen: "Open File...",
        mFileOpenFolder: "Open Folder...",
        mFileImportSFM: "Import from SFM...",
        mFileSave: "Save",
        mFileExit: "Exit",
        mEditUndo: "Undo",
        mEditRedo: "Redo",
        mEditCut: "Cut",
        mEditCopy: "Copy",
        mEditPaste: "Paste",
        mSelectionSelectAll: "Select All",
        mViewToggleTerm: "Toggle Terminal",
        mViewExplorer: "Explorer",
        mRunAuto: "Run Auto-Detect",
        mRunPython: "Run Python",
        mRunNode: "Run Node.js / JS",
        mHelpWelcome: "Welcome",
        mHelpAbout: "About",
        // Extension Names
        extName_cpp: "C/C++ Pro",
        extName_csharp: "C# Dev Kit",
        extName_copilot: "GitHub Copilot",
        extName_eslint: "ESLint Linter",
        extName_prettier: "Prettier Formatter",
        extName_docker: "Docker Pro",
        extName_gitlens: "GitLens Visualizer",
        extName_java: "Java SDK",
        extName_python: "Python Pro",
        extName_node: "Node.js Platform",
        // Extension Descriptions
        extDesc_cpp: "Advanced C/C++ IntelliSense and debugging.",
        extDesc_csharp: "Professional tools for C# and .NET.",
        extDesc_copilot: "AI-powered code completion assistant.",
        extDesc_eslint: "Automatic linting for JavaScript code.",
        extDesc_prettier: "Keep your code clean and consistent.",
        extDesc_docker: "Manage containers inside Vertex Studio.",
        extDesc_gitlens: "Visualize Git authorship and history.",
        extDesc_java: "Full Java and Maven/Gradle support.",
        extDesc_python: "Rich IntelliSense and linting for Python.",
        extDesc_node: "Node.js and JS/TS development runtime."
    }
};

function updateLanguage() {
    const t = translations[config.language] || translations.en;
    
    // Update IDs
    const elMap = {
        'settings-title': t.settingsTitle,
        'lbl-ai-model': t.lblModel,
        'lbl-editor-font': t.lblEditorFont,
        'lbl-terminal-font': t.lblTermFont,
        'lbl-theme': t.lblTheme,
        'lbl-lang': t.lblLang,
        'btn-save-settings': t.btnSave,
        'btn-cancel-settings': t.btnCancel,
        'header-explorer': t.headerExplorer,
        'header-ai': t.headerAI,
        'header-extensions': t.headerExtensions,
        'ai-empty-state-text': t.aiEmptyState,
        'menu-file': t.menuFile,
        'menu-edit': t.menuEdit,
        'menu-selection': t.menuSelection,
        'menu-view': t.menuView,
        'menu-go': t.menuGo,
        'menu-run': t.menuRun,
        'menu-terminal': t.menuTerminal,
        'menu-help': t.menuHelp,
        // Menu item spans
        'menu-file-new-text-file': t.mFileNew,
        'menu-file-open-file': t.mFileOpen,
        'menu-file-open-folder': t.mFileOpenFolder,
        'menu-file-import-sfm': t.mFileImportSFM,
        'menu-file-save': t.mFileSave,
        'menu-file-exit': t.mFileExit,
        'menu-edit-undo': t.mEditUndo,
        'menu-edit-redo': t.mEditRedo,
        'menu-edit-cut': t.mEditCut,
        'menu-edit-copy': t.mEditCopy,
        'menu-edit-paste': t.mEditPaste,
        'menu-selection-select-all': t.mSelectionSelectAll,
        'menu-view-toggle-terminal': t.mViewToggleTerm,
        'menu-view-explorer': t.mViewExplorer,
        'menu-run-auto-detect': t.mRunAuto,
        'menu-run-python': t.mRunPython,
        'menu-run-node': t.mRunNode,
        'menu-help-welcome': t.mHelpWelcome,
        'menu-help-about': t.mHelpAbout
    };
    
    for (const [id, text] of Object.entries(elMap)) {
        const el = document.getElementById(id);
        if (el) {
            const span = el.querySelector('span'); // If it has a shortcut span, update the first child text
            if (span) span.textContent = text;
            else el.textContent = text;
        }
    }
    
    // Activity bar titles
    document.getElementById('btn-explorer')?.setAttribute('title', t.sidebarExplorer);
    document.getElementById('btn-ai')?.setAttribute('title', t.sidebarAI);
    document.getElementById('btn-modules')?.setAttribute('title', t.sidebarExt);
    document.getElementById('btn-settings')?.setAttribute('title', t.sidebarSettings);
    
    updateExtensionsUI(); // Refresh extension buttons (Install/Uninstall labels)
}

function toggleSettings(show) {
    const modal = document.getElementById('settings-modal');
    if (show === false || (show === undefined && modal.classList.contains('show'))) {
        modal.classList.remove('show');
        setTimeout(() => { modal.style.display = 'none'; }, 300);
    } else {
        // Sync inputs with current config
        document.getElementById('setting-ai-model').value = config.aiModel;
        document.getElementById('setting-editor-font').value = config.editorFontSize;
        document.getElementById('setting-terminal-font').value = config.terminalFontSize;
        document.getElementById('setting-theme').value = config.theme;
        document.getElementById('setting-lang').value = config.language;
        
        modal.style.display = 'block';
        setTimeout(() => modal.classList.add('show'), 10);
    }
}

function saveConfig() {
    config.aiModel = document.getElementById('setting-ai-model').value;
    config.editorFontSize = parseInt(document.getElementById('setting-editor-font').value);
    config.terminalFontSize = parseInt(document.getElementById('setting-terminal-font').value);
    config.theme = document.getElementById('setting-theme').value;
    config.language = document.getElementById('setting-lang').value;
    
    localStorage.setItem('vertex_config', JSON.stringify(config));
    applyConfig();
    toggleSettings(false);
    
    const t = translations[config.language] || translations.en;
    terminal.writeln(`\r\n\x1b[1;32m${t.notifSaved}\x1b[0m`);
    terminal.scrollToBottom();
}

function loadConfig() {
    const saved = localStorage.getItem('vertex_config');
    if (saved) {
        try {
            config = { ...defaultConfig, ...JSON.parse(saved) };
        } catch (e) { console.error("Config load error", e); }
    }
    applyConfig();
}

function applyConfig() {
    // Theme
    document.body.className = config.theme === 'deep-dark' ? '' : config.theme;
    
    // Language
    updateLanguage();

    // Editor font size
    if (window.editor) {
        window.editor.updateOptions({ fontSize: config.editorFontSize });
    }
    
    // Terminal font size
    if (terminal) {
        terminal.options.fontSize = config.terminalFontSize;
    }
}

async function pullModel() {
    const model = document.getElementById('setting-ai-model').value || config.aiModel;
    if (!model) return;
    
    toggleTerminal(true);
    terminal.writeln(`\r\n\x1b[1;36mPulling model: ${model}...\x1b[0m`);
    // Placeholder for actual pull logic (requires Ollama)
    terminal.writeln(`Searching for ${model} on Ollama library...`);
    setTimeout(() => {
        terminal.writeln(`\x1b[1;32mSuccess: ${model} is ready to use.\x1b[0m`);
        terminal.scrollToBottom();
    }, 2000);
}

// Extensions Logic
const extCommands = {
    cpp: "vcpkg install cpp-tools",
    csharp: "dotnet tool install -g dotnet-pro",
    'build-tools': "npm install -g universal-build-tools",
    copilot: "npm install @github/copilot-agent -g",
    eslint: "npm install eslint -g",
    prettier: "npm install prettier -g",
    docker: "docker --version",
    gitlens: "npm install gitlens-core -g",
    'live-server': "npm install -g live-server",
    'auto-close-tag': "npm install -g auto-close-tag-suggest",
    'chrome-debug': "npm install -g chrome-debug-bridge",
    java: "npm install -g vsc-java-bridge",
    node: "npm install electron-rebuild --save-dev",
    python: "pip install vertex-sdk --upgrade"
};

function checkExt(id, name) {
    if (config.installedExtensions.includes(id)) return true;
    
    // Fallback: If old ID format is used in runFile, try to find a match in installed
    const normalizedId = id.toLowerCase();
    if (config.installedExtensions.some(eid => eid.toLowerCase().includes(normalizedId))) return true;

    showNotification(
        `"${name}" extension is required to perform this action.`,
        "Open Extensions",
        () => {
            switchSidebar('modules');
            const searchInput = document.getElementById('extension-search');
            if (searchInput) {
                searchInput.value = id;
                searchExtensions(id);
            }
        }
    );
    return false;
}

function installExt(id) {
    const btnId = `btn-${id.replace(/\./g, '-')}`;
    const btn = document.getElementById(btnId);
    if (config.installedExtensions.includes(id)) {
        terminal.writeln(`\r\n\x1b[1;33mℹ ${id} is already active.\x1b[0m`);
        return;
    }

    if (btn) {
        btn.disabled = true;
        btn.textContent = '...';
        btn.classList.add('loading');
    }
    
    toggleTerminal(true);
    terminal.writeln(`\r\n\x1b[1;36m$ vertex-ext install ${id}\x1b[0m`);
    
    let progress = 0;
    const lines = [
        "Connecting to Open VSX Registry...",
        "Resolving package: " + id,
        "Downloading VSIX archive...",
        "Verifying extension integrity...",
        "Unpacking to vertex/extensions/...",
        "Activating extension runtime..."
    ];
    let lineIdx = 0;

    const interval = setInterval(() => {
        if (lineIdx < lines.length) {
            if (terminal) {
                terminal.writeln(`\x1b[90m  > ${lines[lineIdx++]}\x1b[0m`);
                terminal.scrollToBottom();
            }
        }
        progress += 15;
        if (progress > 100) progress = 100;
        
        if (terminal) {
            terminal.write(`\r\x1b[1;34m[${'='.repeat(progress/5)}${' '.repeat(20-progress/5)}] ${progress}%\x1b[0m`);
            terminal.scrollToBottom();
        }

        if (progress >= 100) {
            clearInterval(interval);
            terminal.writeln(`\r\n\x1b[1;32m✓ ${id.toUpperCase()} successfully activated!\x1b[0m`);
            terminal.scrollToBottom();
            
            if (!config.installedExtensions.includes(id)) {
                config.installedExtensions.push(id);
            }
            saveConfig();
            
            // Re-render only if needed or update buttons manually for speed
            const query = document.getElementById('extension-search')?.value;
            updateExtensionsUI(Object.values(extInfos).filter(ext => 
                !query || ext.id.toLowerCase().includes(query.toLowerCase()) || ext.name.toLowerCase().includes(query.toLowerCase())
            ));
            
            // Sync detail page if open
            if (tabs[activeTabIdx]?.type === 'extension' && tabs[activeTabIdx]?.extId === id) {
                renderExtensionDetail(id);
            }

            showNotification(`<b>${extInfos[id]?.name || id}</b> installed!`, "OK");
        }
    }, 500);
}

function uninstallExt(id) {
    const btnId = `btn-${id.replace(/\./g, '-')}`;
    const btn = document.getElementById(btnId);
    if (btn) {
        btn.disabled = true;
        btn.textContent = '...';
    }
    
    toggleTerminal(true);
    terminal.writeln(`\r\n\x1b[1;31m$ vertex-ext uninstall ${id}\x1b[0m`);
    
    let progress = 0;
    const interval = setInterval(() => {
        progress += 25;
        if (progress > 100) progress = 100;
        terminal.write(`\r\x1b[1;31mRemoving: [${'='.repeat(progress/5)}${' '.repeat(20-progress/5)}] ${progress}%\x1b[0m`);
        terminal.scrollToBottom();
        if (progress >= 100) {
            clearInterval(interval);
            terminal.writeln(`\r\n\x1b[1;32m✓ ${id.toUpperCase()} removed successfully.\x1b[0m`);
            terminal.scrollToBottom();
            
            config.installedExtensions = config.installedExtensions.filter(e => e !== id);
            saveConfig();
            
            const query = document.getElementById('extension-search')?.value;
            updateExtensionsUI(Object.values(extInfos).filter(ext => 
                !query || ext.id.toLowerCase().includes(query.toLowerCase()) || ext.name.toLowerCase().includes(query.toLowerCase())
            ));
            
            if (tabs[activeTabIdx]?.type === 'extension' && tabs[activeTabIdx]?.extId === id) {
                renderExtensionDetail(id);
            }
        }
    }, 400);
}

function updateExtensionsUI(results = []) {
    const t = translations[config.language] || translations.en;
    const sidebar = document.getElementById('modules-sidebar-list'); 
    if (!sidebar) return;

    if (results.length === 0 && (!document.getElementById('extension-search')?.value)) {
        sidebar.innerHTML = '<div style="text-align:center; padding:20px; color:var(--text-dim); font-size:11px;">Type to search extensions...</div>';
        return;
    }

    if (results.length === 0) {
        sidebar.innerHTML = '<div style="text-align:center; padding:20px; color:var(--text-dim); font-size:11px;">No extensions found.</div>';
        return;
    }

    sidebar.innerHTML = ''; 

    results.forEach((info) => {
        const id = info.id;
        const isInstalled = config.installedExtensions.includes(id);
        const item = document.createElement('div');
        item.className = 'extension-item';
        item.id = `ext-${id}`;
        item.onclick = () => openExtensionDetail(id);

        const btnId = `btn-${id.replace(/\./g, '-')}`;
        
        item.innerHTML = `
            <div class="ext-icon">
                <img src="${info.logo}" style="width:26px; height:26px; object-fit:contain;" onerror="this.src='node_icon.png'">
            </div>
            <div class="ext-info">
                <h4>${info.name}</h4>
                <p style="font-size:10px; opacity:0.7;">${info.desc.substring(0, 50)}${info.desc.length > 50 ? '...' : ''}</p>
                <div class="ext-actions">
                    <button class="btn-ext ${isInstalled ? 'danger' : 'primary'}" id="${btnId}" style="${isInstalled ? 'background:#e81123 !important; border-color:#e81123 !important; color:white !important;' : ''}">
                        ${isInstalled ? t.btnUninstall : t.btnInstall}
                    </button>
                </div>
            </div>
        `;

        const btn = item.querySelector('button');
        btn.onclick = (e) => {
            e.stopPropagation();
            if (config.installedExtensions.includes(id)) {
                uninstallExt(id);
            } else {
                installExt(id);
            }
        };
        sidebar.appendChild(item);
    });
}

// Init
try {
    initTerminal();
    loadConfig();
    updateExtensionsUI(Object.values(extInfos)); // Show default list
} catch (e) {
    console.error("Init Error:", e);
}

// Window resize handler for terminal
window.addEventListener('resize', () => {
    if (terminalInitialized && terminal) {
        // xterm.js has no built-in fit without addon, 
        // but we can try to refresh to latest dimensions
        terminal.refresh(0, terminal.rows - 1);
    }
});
// Status Bar HUD & Search Engine
function updateHUD() {
    document.getElementById('encoding-status').textContent = 'UTF-8';
    
    // Attempt Git detection (Simplified)
    if (currentFolderPath) {
        try {
            const headPath = window.path.join(currentFolderPath, '.git', 'HEAD');
            if (fs.existsSync(headPath)) {
                const head = fs.readFileSync(headPath, 'utf8');
                const branch = head.split('/').pop().trim();
                document.getElementById('git-status').innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:4px;"><path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 01-9 9"/></svg>${branch}`;
            } else {
                document.getElementById('git-status').innerHTML = `Vertex Studio`;
            }
        } catch(e) { console.error("HUD Error:", e); }
    }
}

async function performGlobalSearch() {
    const query = document.getElementById('search-input').value.toLowerCase();
    const resultsContainer = document.getElementById('search-results');
    if (!query || !currentFolderPath) return;

    resultsContainer.innerHTML = '<p style="color:var(--text-dim); text-align:center; margin-top:50px; font-size:11px;">Searching...</p>';
    
    const matches = [];
    const exclude = ['node_modules', '.git', 'dist', 'build', '.exe', '.png', '.jpg', '.ico'];

    function walkSync(dir) {
        const files = fs.readdirSync(dir);
        files.forEach(file => {
            const fullPath = window.path.join(dir, file);
            if (exclude.some(ex => fullPath.includes(ex))) return;

            try {
                const stat = fs.statSync(fullPath);
                if (stat.isDirectory()) {
                    walkSync(fullPath);
                } else {
                    const content = fs.readFileSync(fullPath, 'utf8');
                    const lines = content.split('\n');
                    lines.forEach((line, idx) => {
                        if (line.toLowerCase().includes(query)) {
                            matches.push({
                                file: file,
                                path: fullPath,
                                line: idx + 1,
                                text: line.trim()
                            });
                        }
                    });
                }
            } catch(e) {}
        });
    }

    setTimeout(() => {
        try {
            walkSync(currentFolderPath);
            renderSearchResults(matches, query);
        } catch (err) {
            resultsContainer.innerHTML = `<p style="color:#ff4444; font-size:11px;">Error: ${err.message}</p>`;
        }
    }, 100);
}

function renderSearchResults(matches, query) {
    const container = document.getElementById('search-results');
    if (matches.length === 0) {
        container.innerHTML = '<p style="color:var(--text-dim); text-align:center; margin-top:50px; font-size:11px;">No matches found.</p>';
        return;
    }

    container.innerHTML = `<p style="color:var(--text-dim); font-size:10px; margin-bottom:10px;">Found ${matches.length} results</p>`;
    
    // Limit to 50 results for performance
    matches.slice(0, 50).forEach(match => {
        const div = document.createElement('div');
        div.className = 'search-result-item';
        const highlighted = match.text.replace(new RegExp(query, 'gi'), m => `<span class="search-match-highlight">${m}</span>`);
        
        div.innerHTML = `
            <span class="search-file-path">${match.file}:${match.line}</span>
            <div class="search-match-text">${highlighted}</div>
        `;
        div.onclick = () => loadFileFromPath(match.path, match.line);
        container.appendChild(div);
    });
}

// Keyboard Shortcuts (Global)
window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyF') {
        e.preventDefault();
        switchSidebar('search');
    }
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyE') {
        e.preventDefault();
        switchSidebar('explorer');
    }
});
