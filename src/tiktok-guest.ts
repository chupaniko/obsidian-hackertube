const sessions = new WeakMap();
const blank = "about:blank";

function getPlayerSession(window, remote) {
  if (sessions.has(window)) return sessions.get(window);
  const partition = `hackertube-tiktok-${window.crypto.randomUUID()}`;
  const session = remote.session.fromPartition(partition);
  const activeUrls = new Map();
  session.webRequest.onBeforeRequest((request, reply) => {
    const cancel = request.resourceType === "mainFrame" && request.url !== blank &&
      (request.method !== "GET" || activeUrls.get(request.webContentsId) !== request.url);
    reply({ cancel });
  });
  session.setPermissionCheckHandler(remote.createFunctionWithReturnValue(false));
  session.setPermissionRequestHandler((_guest, _permission, reply) => reply(false));
  const state = { partition, activeUrls };
  sessions.set(window, state);
  return state;
}

export function mountTikTokGuest(container, url, title, onError) {
  const document = container.ownerDocument;
  const window = document.defaultView;
  const remote = window.electron?.remote;
  const view = document.createElement("webview");
  if (!remote?.session || !remote?.webContents || !remote.createFunctionWithReturnValue ||
      typeof view.getWebContentsId !== "function") return;

  const { partition, activeUrls } = getPlayerSession(window, remote);
  view.setAttribute("partition", partition);
  view.setAttribute("webpreferences", "sandbox=yes,contextIsolation=yes");
  view.setAttribute("aria-label", title);
  view.setAttribute("src", blank);
  let guestId;
  let disposed = false;

  function dispose() {
    if (disposed) return;
    disposed = true;
    window.clearTimeout(attachTimeout);
    activeUrls.delete(guestId);
    view.remove();
  }

  function fail(message) {
    if (disposed) return;
    dispose();
    onError(message);
  }

  const attachError = "TikTok: встроенный просмотр Obsidian недоступен.";
  const attachTimeout = window.setTimeout(() => fail(attachError), 5000);
  view.addEventListener("dom-ready", async () => {
    if (disposed) return;
    window.clearTimeout(attachTimeout);
    try {
      guestId = view.getWebContentsId();
      const guest = remote.webContents.fromId(guestId);
      const prefs = guest.getLastWebPreferences();
      if (!prefs.sandbox || !prefs.webSecurity || !prefs.contextIsolation || prefs.preload ||
          prefs.nodeIntegration || prefs.nodeIntegrationInWorker || prefs.nodeIntegrationInSubFrames) {
        fail(attachError);
        return;
      }
      guest.setWindowOpenHandler(remote.createFunctionWithReturnValue({ action: "deny" }));
      activeUrls.set(guestId, url);
      await view.loadURL(url);
    } catch {
      fail("TikTok: не удалось загрузить плеер в Obsidian.");
    }
  }, { once: true });

  function checkNavigation(event) {
    if (!event.isMainFrame || event.url === url || (!guestId && event.url === blank)) return;
    fail("TikTok: переход за пределы плеера остановлен.");
  }

  view.addEventListener("did-start-navigation", checkNavigation);
  view.addEventListener("did-navigate-in-page", checkNavigation);
  view.addEventListener("render-process-gone", () => fail(attachError));
  container.replaceChildren(view);
  return dispose;
}
