/* 初中考纲词汇 · 桌面客户端
 * 本程序只是"壳": 不打包词库/后端/用户数据, 全部来自 NAS 上的服务端。
 * 首次启动填写 NAS 地址并存到本地, 之后直接打开该地址。
 * 基于 Electron 32 —— 最后一个支持 macOS 10.15 (Catalina) 的版本,
 * Electron 33+ 已移除 10.15 支持, 升级会导致旧 Mac 打不开。
 */
const { app, BrowserWindow, Menu, shell, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { URL } = require('url');

const CONFIG_FILE = path.join(app.getPath('userData'), 'config.json');
const isMac = process.platform === 'darwin';

let win = null;

/* ---------- 配置读写 ---------- */
function loadConfig() {
  try {
    const c = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    if (c && c.serverUrl) return c;
  } catch (e) { /* 首次启动无文件 */ }
  return null;
}

function saveConfig(url) {
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify({ serverUrl: url }, null, 2), 'utf8');
    return true;
  } catch (e) { return false; }
}

/* 规范化地址: 补 http://, 去尾部斜杠 */
function normalizeUrl(raw) {
  let u = String(raw || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
  return u.replace(/\/+$/, '');
}

/* ---------- 窗口 ---------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 360,
    minHeight: 600,
    title: '初中考纲词汇',
    backgroundColor: '#F2F2F7',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,      // 远程页面隔离, 不给 Node 权限
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  /* 远程页面加载失败(NAS 关机/地址错/网络不通) → 回到配置页并提示
   * 只处理主框架: 图片/字体等子资源失败不应把整个学习页踢回配置页 */
  win.webContents.on('did-fail-load', (e, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    if (!validatedURL || validatedURL.startsWith('file:')) return;
    if (errorCode === -3) return;                      // ERR_ABORTED: 重定向/主动取消, 忽略
    showConfig('无法连接 ' + validatedURL + '（' + errorDescription + '）');
  });

  /* 远程页面里的站内新窗口仍留在客户端; 真正的外部链接用系统浏览器打开 */
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!/^https?:\/\//i.test(url)) return { action: 'deny' };
    const cfg = loadConfig();
    let sameOrigin = false;
    try {
      sameOrigin = !!cfg && new URL(url).origin === new URL(cfg.serverUrl).origin;
    } catch (e) {}
    if (sameOrigin) {
      win.loadURL(url).catch(() => {});
      return { action: 'deny' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  /* 保留 F12 调试入口, 但不在菜单里显示, 便于排查页面控制台错误 */
  win.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12') {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  startup();
}

/* 根据有无配置决定: 打开学习页 或 显示配置页 */
function startup() {
  if (!win || win.isDestroyed()) return;
  const cfg = loadConfig();
  if (cfg && cfg.serverUrl) win.loadURL(cfg.serverUrl).catch(() => {});
  else showConfig();
}

function currentUrl() {
  try { return win && !win.isDestroyed() ? win.webContents.getURL() : ''; } catch (e) { return ''; }
}

function onConfigPage() {
  return currentUrl().startsWith('file:');
}

/* 配置页上的“重新加载”应该重新连接 NAS, 而不是刷新 file:// 配置页 */
function reloadApp() {
  if (!win || win.isDestroyed()) return;
  if (onConfigPage()) startup();
  else win.reload();
}

function showDiagnostic() {
  const cfg = loadConfig() || {};
  const detail = [
    `客户端版本：${app.getVersion()}`,
    `当前页面：${currentUrl() || '（无）'}`,
    `服务器地址：${cfg.serverUrl || '（未配置）'}`,
    `系统：${process.platform} ${process.arch}`,
    `Electron：${process.versions.electron}`,
    '',
    '若学习页按钮无反应：请确认服务器地址能访问，并先用菜单“文件 → 在浏览器中打开”验证网页功能。',
    '浏览器中也不正常 → 问题在 NAS 服务端；浏览器正常 → 按 F12 打开调试窗口，查看 Console / Network 报错。',
  ].join('\n');
  const choice = dialog.showMessageBoxSync(win, {
    type: 'info',
    title: '连接诊断',
    message: '初中考纲词汇 · 连接诊断',
    detail,
    buttons: ['关闭', '重新加载学习页', '修改服务器地址'],
    defaultId: 0,
    cancelId: 0,
  });
  if (choice === 1) reloadApp();
  if (choice === 2) showConfig();
}

function showConfig(errorMsg) {
  win.loadFile(path.join(__dirname, 'config.html'), {
    query: errorMsg ? { error: errorMsg } : {},
  }).catch(() => {});
}

/* ---------- 菜单 ----------
 * 注意: 不要用 role: 'editMenu' / 'viewMenu' / 'windowMenu' 这种整组 role,
 * 它们生成的内置菜单项标签是英文(Undo / Redo / Cut...), 无法本地化。
 * 这里逐个列出子项: role 只负责快捷键与行为, label 负责中文显示。
 */
const APP_NAME = '初中考纲词汇';

function buildMenu() {
  const template = [
    /* macOS 第一个菜单固定是应用名, role: 'appMenu' 同样是英文, 需手写 */
    ...(isMac ? [{
      label: APP_NAME,
      submenu: [
        { role: 'about', label: `关于 ${APP_NAME}` },
        { type: 'separator' },
        { role: 'services', label: '服务' },
        { type: 'separator' },
        { role: 'hide', label: `隐藏 ${APP_NAME}` },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: `退出 ${APP_NAME}` },
      ],
    }] : []),
    {
      label: '文件',
      submenu: [
        { label: '修改服务器地址', accelerator: 'CmdOrCtrl+,', click: () => showConfig() },
        { label: '重新加载', accelerator: 'CmdOrCtrl+R', click: reloadApp },
        { type: 'separator' },
        { label: '在浏览器中打开', click: () => { const c = loadConfig(); if (c) shell.openExternal(c.serverUrl); } },
        { type: 'separator' },
        { label: '退出', role: 'quit' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'delete', label: '删除' },
        { type: 'separator' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '查看',
      submenu: [
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '切换全屏' },
      ],
    },
    {
      label: '窗口',
      submenu: isMac
        ? [
            { role: 'minimize', label: '最小化' },
            { role: 'zoom', label: '缩放' },
            { type: 'separator' },
            { role: 'front', label: '前置全部窗口' },
          ]
        : [
            { role: 'minimize', label: '最小化' },
            { role: 'close', label: '关闭' },
          ],
    },
    {
      label: '帮助',
      submenu: [
        { label: '连接诊断', click: showDiagnostic },
        { type: 'separator' },
        { label: `关于 ${APP_NAME}`, click: () => app.showAboutPanel() },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ---------- IPC(配置页调用) ---------- */
ipcMain.handle('get-config', () => loadConfig() || { serverUrl: '' });

ipcMain.handle('save-config', (e, raw) => {
  const u = normalizeUrl(raw);
  if (!u) return { ok: false, error: '请填写服务器地址' };
  if (!/^https?:\/\/\S+$/i.test(u)) return { ok: false, error: '地址格式不对，应类似 http://192.168.1.100:8800' };
  if (!saveConfig(u)) return { ok: false, error: '配置保存失败' };
  return { ok: true, url: u };
});

ipcMain.handle('open-app', () => {
  const cfg = loadConfig();
  if (!cfg) return false;
  win.loadURL(cfg.serverUrl).catch(() => {});
  return true;
});

/* ---------- 生命周期 ---------- */
app.whenReady().then(() => {
  /* "帮助 → 关于" 面板内容 */
  app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: app.getVersion(),
    copyright: 'Copyright © 2026',
  });
  buildMenu();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

/* 客户端壳: 关窗即退出(不作为后台常驻) */
app.on('window-all-closed', () => app.quit());
