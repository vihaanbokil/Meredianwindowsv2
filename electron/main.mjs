import {
  app,
  BrowserWindow,
  ipcMain,
  Notification,
  dialog,
  shell,
  Tray,
  Menu,
  nativeImage,
  globalShortcut,
  session as electronSession
} from "electron";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { exec, spawn } from "node:child_process";
import { decryptJson, encryptJson, hashPassword, verifyPassword } from "./crypto.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = !app.isPackaged;
const CHROME_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

app.userAgentFallback = CHROME_USER_AGENT;
if (process.platform === "win32") {
  app.setAppUserModelId(app.isPackaged ? "com.meredian.desktop" : process.execPath);
}

app.on("web-contents-created", (_event, contents) => {
  contents.setUserAgent(CHROME_USER_AGENT);

  contents.setWindowOpenHandler(({ url }) => {
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        width: 580,
        height: 720,
        autoHideMenuBar: true,
        backgroundColor: "#ffffff",
        webPreferences: {
          partition: "persist:meredian-school-google",
          userAgent: CHROME_USER_AGENT
        }
      }
    };
  });
});

app.on("browser-window-created", (_event, win) => {
  try {
    win.removeMenu();
  } catch {}
});

let mainWindow;
let focusWidgetWindow = null;
let tray;
let isQuitting = false;
let hotkeyProcess = null;
let session = null;
let reminderTimer;
let focusTimer;
let autoCrawlTimer;
let autoCrawlInFlight = false;
const DEFAULT_CRAWL_PERMISSIONS = [
  "classroom.google.com",
  "web.toddleapp.com",
  "canvas.instructure.com",
  "managebac.com",
  "mail.google.com",
  "google.com"
];
let focusState = {
  active: false,
  mode: "pomodoro",
  remainingMs: 0,
  running: false,
  blockedApps: [],
  blockedSites: []
};

function dataDir() {
  return app.getPath("userData");
}

function backendDir() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "backend")
    : path.join(__dirname, "..", "backend");
}

function readJson(file, fallback) {
  const target = path.join(dataDir(), file);
  if (!fs.existsSync(target)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(target, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(path.join(dataDir(), file), JSON.stringify(value, null, 2), "utf8");
}

function uploadsDir() {
  const dir = path.join(dataDir(), "revision-files");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function uiIndex() {
  return path.join(__dirname, "..", "dist", "index.html");
}

function loadInterface() {
  const dist = uiIndex();
  const useVite = process.env.MEREDIAN_DEV === "1" || process.argv.includes("--dev");
  if (useVite) {
    mainWindow.loadURL("http://127.0.0.1:5173");
    return;
  }
  if (fs.existsSync(dist)) {
    mainWindow.loadFile(dist);
    return;
  }
  mainWindow.loadURL("http://127.0.0.1:5173");
}

function createWindow() {
  if (mainWindow) {
    showHelm();
    return;
  }
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 740,
    backgroundColor: "#041525",
    title: "Meredian",
    icon: path.join(__dirname, process.platform === "win32" ? "icon.ico" : "icon.png"),
    autoHideMenuBar: true,
    show: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      sandbox: false
    }
  });

  loadInterface();
  mainWindow.webContents.on("did-fail-load", () => {
    const dist = uiIndex();
    if (fs.existsSync(dist) && !mainWindow.webContents.getURL().startsWith("file:")) {
      mainWindow.loadFile(dist);
    }
  });
  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function showHelm() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.moveTop();
  mainWindow.setAlwaysOnTop(true);
  app.focus({ steal: true });
  mainWindow.focus();
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setAlwaysOnTop(false);
  }, 400);
}

function registerHelmHotkey() {
  const okCtrlAlt = globalShortcut.register("Control+Alt+M", showHelm);
  const okAltShift = globalShortcut.register("Alt+Shift+M", showHelm);
  if (!okCtrlAlt) console.warn("Could not register Control+Alt+M");
  if (!okAltShift) console.warn("Could not register Alt+Shift+M");
  const hotkeyScript = path.join(__dirname, "win-hotkey.ps1");
  if (hotkeyProcess || !fs.existsSync(hotkeyScript)) return;
  hotkeyProcess = spawn(
    "powershell.exe",
    ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", hotkeyScript],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }
  );
  hotkeyProcess.stdout.setEncoding("utf8");
  hotkeyProcess.stdout.on("data", (chunk) => {
    if (String(chunk).includes("HOTKEY")) showHelm();
  });
  hotkeyProcess.on("error", () => {
    hotkeyProcess = null;
  });
}

function applyAutoLaunch(enabled) {
  app.setLoginItemSettings({
    openAtLogin: Boolean(enabled),
    openAsHidden: false,
    path: process.execPath,
    args: app.isPackaged ? [] : [path.join(__dirname, "..")]
  });
}

function sendToWindow(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function broadcastFocus(channel, payload) {
  sendToWindow(channel, payload);
  if (focusWidgetWindow && !focusWidgetWindow.isDestroyed()) {
    focusWidgetWindow.webContents.send(channel, payload);
  }
}

function createFocusWidgetWindow() {
  if (focusWidgetWindow && !focusWidgetWindow.isDestroyed()) {
    focusWidgetWindow.show();
    focusWidgetWindow.focus();
    return;
  }
  focusWidgetWindow = new BrowserWindow({
    width: 280,
    height: 126,
    alwaysOnTop: true,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: false,
    backgroundColor: "#00000000",
    title: "Meredian Focus",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  focusWidgetWindow.setAlwaysOnTop(true, "floating");

  const dist = uiIndex();
  const useVite = process.env.MEREDIAN_DEV === "1" || process.argv.includes("--dev");
  if (useVite || !fs.existsSync(dist)) {
    focusWidgetWindow.loadURL("http://127.0.0.1:5173/?focusWidget=1");
  } else {
    focusWidgetWindow.loadFile(dist, { query: { focusWidget: "1" } });
  }

  focusWidgetWindow.on("closed", () => {
    focusWidgetWindow = null;
  });
}

function notify(title, body) {
  const settings = readJson("settings.json", { reminderSound: true });
  const silent = settings.reminderSound === false;
  if (Notification.isSupported()) {
    const iconPath = path.join(__dirname, "icon.png");
    const toast = new Notification({
      title,
      body,
      silent,
      ...(fs.existsSync(iconPath) ? { icon: iconPath } : {})
    });
    toast.on("click", showHelm);
    toast.show();
  } else if (process.platform === "win32" && tray) {
    tray.displayBalloon({ iconType: "info", title, content: body });
  }
  sendToWindow("notice", { title, body, at: Date.now() });
}

function reminderLeadMs(task) {
  const difficulty = Number(task.difficulty || 3);
  const lengthMin = Number(task.lengthMinutes || 45);
  const base = 3 * 24 * 60 * 60 * 1000;
  const difficultyBoost = ((difficulty - 1) / 4) * 2 * 24 * 60 * 60 * 1000;
  const lengthBoost = Math.min(lengthMin / 180, 1) * 24 * 60 * 60 * 1000;
  return Math.round(base + difficultyBoost + lengthBoost);
}

function tickReminders() {
  if (!session) return;
  const store = readJson("workspace.json", { tasks: [], notices: [] });
  const now = Date.now();
  let changed = false;
  for (const task of store.tasks || []) {
    if (task.done || !task.due) continue;
    const due = new Date(task.due).getTime();
    if (Number.isNaN(due)) continue;
    const lead = reminderLeadMs(task);
    const first = due - lead;
    const dayOf = due - 2 * 60 * 60 * 1000;
    const marks = task.remindersSent || [];
    const fire = (key, title, body) => {
      if (marks.includes(key)) return;
      notify(title, body);
      marks.push(key);
      task.remindersSent = marks;
      changed = true;
    };
    if (now >= first && now < due) {
      fire(
        "lead",
        "Meredian · Due Soon",
        `${task.title} is due soon. Difficulty ${task.difficulty}/5 · ${task.lengthMinutes || 45} min. Plan it now.`
      );
    }
    if (now >= dayOf && now < due) {
      fire(
        "day-of",
        "Meredian · Due in 2 Hours",
        `${task.title} is due in about two hours.`
      );
    }
    if (now >= due && !task.done) {
      fire("overdue", "Meredian overdue", `${task.title} has passed its due time.`);
    }
  }
  if (changed) writeJson("workspace.json", store);
}

function tickFocus() {
  if (!focusState.active || !focusState.running) return;
  if (focusState.mode === "stopwatch") {
    focusState.remainingMs += 1000;
  } else {
    focusState.remainingMs = Math.max(0, focusState.remainingMs - 1000);
  }
  broadcastFocus("focus:tick", { ...focusState });
  if (focusState.mode !== "stopwatch" && focusState.remainingMs <= 0) {
    focusState.running = false;
    notify("Focus Timer complete", "Your focus session is complete. Take a short break.");
    broadcastFocus("focus:tick", { ...focusState });
  }
  if (focusState.blockedApps?.length) {
    const list = focusState.blockedApps.map((n) => n.toLowerCase());
    exec("tasklist /fo csv /nh", { windowsHide: true }, (error, stdout) => {
      if (error || !stdout) return;
      const running = stdout
        .split(/\r?\n/)
        .map((line) => line.replace(/^"|"$/g, "").split('","')[0]?.replaceAll('"', "").toLowerCase())
        .filter(Boolean);
      const hits = [...new Set(running.filter((name) => list.some((blocked) => name.includes(blocked.replace(".exe", "")))))];
      if (!hits.length) return;
      sendToWindow("focus:blocked", { apps: hits });
      if (focusState.enforce) {
        for (const appName of hits) {
          spawn("taskkill", ["/IM", appName, "/F"], { windowsHide: true });
        }
      }
    });
  }
}

function createTray() {
  const trayPath = path.join(__dirname, "tray.png");
  const image = fs.existsSync(trayPath)
    ? nativeImage.createFromPath(trayPath)
    : nativeImage.createFromPath(path.join(__dirname, "icon.png"));
  tray = new Tray(image);
  tray.setToolTip("Meredian · Win+Alt+M");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Meredian\tWin+Alt+M", click: showHelm },
      {
        label: "Restart Meredian",
        click: () => {
          isQuitting = true;
          app.relaunch();
          app.exit(0);
        }
      },
      { type: "separator" },
      {
        label: "Quit",
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    ])
  );
  tray.on("click", showHelm);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    showHelm();
  });

  app.whenReady().then(() => {
    const googleSession = electronSession.fromPartition("persist:meredian-school-google");
    googleSession.setUserAgent(CHROME_USER_AGENT);
    googleSession.webRequest.onBeforeSendHeaders((details, callback) => {
      details.requestHeaders["User-Agent"] = CHROME_USER_AGENT;
      delete details.requestHeaders["sec-ch-ua"];
      delete details.requestHeaders["sec-ch-ua-mobile"];
      delete details.requestHeaders["sec-ch-ua-platform"];
      callback({ cancel: false, requestHeaders: details.requestHeaders });
    });

    const settings = readJson("settings.json", { theme: "abyss-current", openAtLogin: true });
    applyAutoLaunch(settings.openAtLogin !== false);
    createWindow();
    createTray();
    registerHelmHotkey();
    reminderTimer = setInterval(tickReminders, 30_000);
    setTimeout(tickReminders, 4000);
    focusTimer = setInterval(tickFocus, 1000);
    autoCrawlTimer = setInterval(tickAutoCrawl, 60_000);
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showHelm();
    });
  });
}

app.on("window-all-closed", () => {
  /* stay in the tray so Win+Alt+M still opens the helm */
});

app.on("before-quit", () => {
  isQuitting = true;
  globalShortcut.unregisterAll();
  if (hotkeyProcess) {
    try {
      hotkeyProcess.kill();
    } catch {
      /* already gone */
    }
    hotkeyProcess = null;
  }
  clearInterval(reminderTimer);
  clearInterval(focusTimer);
  clearInterval(autoCrawlTimer);
  if (focusWidgetWindow && !focusWidgetWindow.isDestroyed()) {
    focusWidgetWindow.destroy();
    focusWidgetWindow = null;
  }
});

function requireSession() {
  if (!session) throw new Error("Sign in first.");
  return session;
}

ipcMain.handle("auth:session", () => {
  if (!session) return null;
  return {
    id: session.id,
    name: session.name,
    email: session.email,
    schoolGmail: session.schoolGmail || session.email,
    school: session.school
  };
});

ipcMain.handle("auth:signup", (_e, payload) => {
  const users = readJson("users.json", []);
  const schoolGmail = String(payload.schoolGmail || payload.email || "").trim().toLowerCase();
  if (!schoolGmail || !payload.password || !payload.name) {
    throw new Error("Name, School Gmail and password are required.");
  }
  if (users.some((u) => u.email === schoolGmail || u.schoolGmail === schoolGmail)) {
    throw new Error("An account with that School Gmail already exists.");
  }
  const { salt, hash } = hashPassword(payload.password);
  const user = {
    id: `u_${Date.now()}`,
    name: payload.name.trim(),
    email: schoolGmail,
    schoolGmail,
    school: payload.school?.trim() || "",
    salt,
    hash,
    createdAt: new Date().toISOString()
  };
  users.push(user);
  writeJson("users.json", users);
  session = { ...user, secret: payload.password };
  const workspace = {
    tasks: [],
    curriculum: { subjects: [], exams: [], notes: "" },
    lms: { provider: "school-gmail", portalUrl: "https://mail.google.com" },
    files: [],
    papers: []
  };
  writeJson("workspace.json", workspace);
  writeJson("vault.enc.json", { blob: encryptJson({ credentials: [] }, payload.password) });
  return { id: user.id, name: user.name, email: user.email, schoolGmail: user.schoolGmail, school: user.school };
});

ipcMain.handle("auth:login", (_e, payload) => {
  const users = readJson("users.json", []);
  const key = String(payload.schoolGmail || payload.email || "").trim().toLowerCase();
  const matches = users.filter(
    (u) =>
      String(u.email || "").trim().toLowerCase() === key ||
      String(u.schoolGmail || "").trim().toLowerCase() === key
  );
  if (matches.length === 0) {
    throw new Error(`No Meredian account found for ${key}. Try signing up or check your School Gmail.`);
  }
  const user = matches.find((u) => verifyPassword(String(payload.password || ""), u.salt, u.hash));
  if (!user) {
    throw new Error("Incorrect Meredian master password. (Note: this is the password you created for Meredian, not your Google/Toddle password.)");
  }
  session = { ...user, secret: payload.password };
  return { id: user.id, name: user.name, email: user.email, schoolGmail: user.schoolGmail || user.email, school: user.school };
});

ipcMain.handle("auth:update-profile", (_e, payload) => {
  requireSession();
  const users = readJson("users.json", []);
  const idx = users.findIndex((u) => u.id === session.id);
  if (idx !== -1) {
    if (payload.name) users[idx].name = payload.name.trim();
    if (payload.school) users[idx].school = payload.school.trim();
    if (payload.schoolGmail) {
      users[idx].schoolGmail = payload.schoolGmail.trim().toLowerCase();
      users[idx].email = payload.schoolGmail.trim().toLowerCase();
    }
    writeJson("users.json", users);
    session = { ...session, ...users[idx] };
  }
  return {
    id: session.id,
    name: session.name,
    email: session.email,
    schoolGmail: session.schoolGmail || session.email,
    school: session.school
  };
});

ipcMain.handle("auth:logout", () => {
  session = null;
  focusState.active = false;
  return true;
});

ipcMain.handle("settings:get", () => {
  const settings = readJson("settings.json", {
    theme: "abyss-current",
    openAtLogin: true,
    reminderSound: true
  });
  return settings;
});

ipcMain.handle("settings:set", (_e, patch) => {
  const settings = {
    ...readJson("settings.json", { theme: "abyss-current", openAtLogin: true }),
    ...patch
  };
  writeJson("settings.json", settings);
  if (Object.prototype.hasOwnProperty.call(patch, "openAtLogin")) {
    applyAutoLaunch(settings.openAtLogin);
  }
  return settings;
});

ipcMain.handle("workspace:get", () => {
  requireSession();
  return readJson("workspace.json", { tasks: [], curriculum: {}, lms: {}, files: [], papers: [] });
});

ipcMain.handle("workspace:set", (_e, workspace) => {
  requireSession();
  writeJson("workspace.json", workspace);
  return workspace;
});

ipcMain.handle("workspace:reset", () => {
  requireSession();
  const fresh = {
    tasks: [],
    curriculum: { subjects: [], exams: [], notes: "" },
    lms: { provider: "school-gmail", portalUrl: "https://mail.google.com" },
    files: [],
    papers: []
  };
  writeJson("workspace.json", fresh);
  return fresh;
});

ipcMain.handle("vault:list", () => {
  requireSession();
  const packed = readJson("vault.enc.json", null);
  if (!packed?.blob) return [];
  try {
    return decryptJson(packed.blob, session.secret).credentials || [];
  } catch {
    throw new Error("Vault could not be unlocked.");
  }
});

ipcMain.handle("vault:save", (_e, credentials) => {
  requireSession();
  writeJson("vault.enc.json", { blob: encryptJson({ credentials }, session.secret) });
  return true;
});

ipcMain.handle("patterns:list", () => {
  const dir = path.join(backendDir(), "paper-patterns");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .map((name) => {
      const full = path.join(dir, name);
      const markdown = fs.readFileSync(full, "utf8");
      const title = markdown.split(/\r?\n/).find((line) => line.startsWith("# "))?.slice(2) || name;
      return { id: name, title, markdown };
    });
});

ipcMain.handle("files:save", async (_e, incoming) => {
  requireSession();
  const workspace = readJson("workspace.json", { files: [] });
  if ((workspace.files || []).length + incoming.length > 30) {
    throw new Error("Revision holds 30 files at most.");
  }
  const saved = [];
  for (const file of incoming) {
    const safe = `${Date.now()}_${file.name.replace(/[^\w.\- ]+/g, "_")}`;
    const dest = path.join(uploadsDir(), safe);
    fs.writeFileSync(dest, Buffer.from(file.data, "base64"));
    let extracted = "";
    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith(".txt") || lowerName.endsWith(".md") || lowerName.endsWith(".csv") || lowerName.endsWith(".json")) {
      extracted = Buffer.from(file.data, "base64").toString("utf8");
    } else if (lowerName.endsWith(".docx")) {
      try {
        const mammoth = await import("mammoth");
        const result = await mammoth.extractRawText({ path: dest });
        extracted = result.value || "";
      } catch (docErr) {
        console.error("DOCX extraction error:", docErr);
      }
    } else if (lowerName.endsWith(".pdf")) {
      try {
        const { PDFParse } = await import("pdf-parse");
        const dataBuffer = fs.readFileSync(dest);
        const parser = new PDFParse({ data: dataBuffer });
        const res = await parser.getText();
        extracted = res?.text || (typeof res === "string" ? res : "");
        if (typeof parser.destroy === "function") await parser.destroy();
      } catch (pdfErr) {
        console.error("PDF extraction error:", pdfErr);
      }
    }
    saved.push({
      id: `f_${Date.now()}_${Math.random().toString(16).slice(2)}`,
      name: file.name,
      path: dest,
      size: file.size,
      extracted: extracted.slice(0, 20000),
      uploadedAt: new Date().toISOString()
    });
  }
  workspace.files = [...(workspace.files || []), ...saved];
  writeJson("workspace.json", workspace);
  return workspace.files;
});

ipcMain.handle("files:remove", (_e, id) => {
  requireSession();
  const workspace = readJson("workspace.json", { files: [] });
  const found = (workspace.files || []).find((f) => f.id === id);
  if (found?.path && fs.existsSync(found.path)) fs.unlinkSync(found.path);
  workspace.files = (workspace.files || []).filter((f) => f.id !== id);
  writeJson("workspace.json", workspace);
  return workspace.files;
});

ipcMain.handle("files:pick-downloads", async () => {
  requireSession();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Analyze personal downloads",
    properties: ["openFile", "multiSelections"],
    filters: [
      { name: "Academic files", extensions: ["pdf", "docx", "txt", "csv", "ics", "json", "md"] }
    ]
  });
  if (result.canceled) return [];
  return result.filePaths.map((filePath) => {
    const name = path.basename(filePath);
    const dueMatch = name.match(/(20\d{2}[-_.]?\d{2}[-_.]?\d{2})/);
    const due = dueMatch
      ? dueMatch[1].replace(/[_.]/g, "-").replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3")
      : null;
    return {
      title: name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "),
      source: "download",
      filePath,
      due: due ? `${due}T16:00:00` : null
    };
  });
});

ipcMain.handle("focus:get", () => {
  return { ...focusState };
});

ipcMain.handle("focus:set", (_e, next) => {
  focusState = { ...focusState, ...next };
  broadcastFocus("focus:tick", { ...focusState });
  return focusState;
});

ipcMain.handle("focus:popout", () => {
  createFocusWidgetWindow();
  return true;
});

ipcMain.handle("focus:close-popout", () => {
  if (focusWidgetWindow && !focusWidgetWindow.isDestroyed()) {
    focusWidgetWindow.close();
  }
  return true;
});

ipcMain.handle("notify:show", (_e, payload) => {
  notify(payload.title || "Meredian", payload.body || "");
  return true;
});

ipcMain.handle("shell:open", (_e, url) => {
  if (typeof url === "string" && /^https?:\/\//i.test(url)) {
    shell.openExternal(url);
  }
  return true;
});

function isDomainPermitted(targetUrl) {
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  const ws = readJson("workspace.json", {});
  const allowed = Array.isArray(ws.crawlPermissions) && ws.crawlPermissions.length
    ? ws.crawlPermissions
    : DEFAULT_CRAWL_PERMISSIONS;
  return allowed.some((d) => {
    const clean = String(d || "").toLowerCase().trim();
    return clean && (host === clean || host.endsWith(`.${clean}`) || clean.includes(host));
  });
}

function tickAutoCrawl() {
  if (!session || autoCrawlInFlight) return;
  const settings = readJson("settings.json", {});
  if (!settings.autoCrawlEnabled || !settings.autoCrawlUrl) return;
  const intervalMs = Math.max(5, Number(settings.autoCrawlIntervalMinutes || 30)) * 60 * 1000;
  const lastRun = Number(settings.autoCrawlLastRun || 0);
  if (Date.now() - lastRun < intervalMs) return;
  sendToWindow("auto-crawl:trigger", { url: settings.autoCrawlUrl });
}

ipcMain.handle("crawl:background", async (_e, payload) => {
  requireSession();
  const targetUrl = String(payload?.url || "").trim();
  const script = String(payload?.script || "");
  if (!targetUrl || !script) {
    throw new Error("Target URL and crawler script are required.");
  }
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new Error("Invalid crawl URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only HTTP and HTTPS URLs can be crawled.");
  }
  if (!isDomainPermitted(targetUrl)) {
    throw new Error(`Domain "${parsed.hostname}" is not in Permitted Web Crawler Domains.`);
  }
  if (autoCrawlInFlight) {
    return { skipped: true, reason: "A background crawl is already in progress." };
  }

  autoCrawlInFlight = true;
  let crawlWin = null;
  let timeoutId = null;

  try {
    crawlWin = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      webPreferences: {
        partition: "persist:meredian-school-google",
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        userAgent: CHROME_USER_AGENT
      }
    });

    await new Promise((resolve, reject) => {
      timeoutId = setTimeout(() => {
        reject(new Error("Background crawl timed out after 25 seconds."));
      }, 25_000);

      crawlWin.webContents.once("did-finish-load", () => {
        setTimeout(resolve, 2500);
      });
      crawlWin.webContents.once("did-fail-load", (_ev, errorCode, errorDesc) => {
        if (errorCode !== -3) {
          reject(new Error(`Failed to load page (${errorDesc || errorCode}).`));
        }
      });
      crawlWin.loadURL(targetUrl).catch(reject);
    });

    const finalUrl = crawlWin.webContents.getURL();
    const pageTitle = crawlWin.webContents.getTitle();
    const result = await crawlWin.webContents.executeJavaScript(script, true);
    return {
      skipped: false,
      tasks: Array.isArray(result?.tasks) ? result.tasks : [],
      title: result?.title || pageTitle || "",
      finalUrl
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (crawlWin && !crawlWin.isDestroyed()) {
      crawlWin.destroy();
    }
    autoCrawlInFlight = false;
  }
});

ipcMain.handle("app:restart", () => {
  isQuitting = true;
  app.relaunch();
  app.exit(0);
  return true;
});

ipcMain.handle("app:quit", () => {
  isQuitting = true;
  app.quit();
  return true;
});
