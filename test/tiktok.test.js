import assert from "node:assert/strict";
import test from "node:test";
import { archiveVideo, parseCatalog, parseVideoUrl, recordView } from "../src/catalog.js";
import { mountTikTokPlayer } from "../src/player.js";
import { createRotation } from "../src/rotation.js";

const id = "6718335390845095173";
const address = `https://www.tiktok.com/@scout2015/video/${id}`;

test("a mixed catalog preserves progress and groups URL variants by provider and post ID", () => {
  const youtube = { url: "https://youtu.be/abcdefghijk", title: "YouTube" };
  const tiktok = {
    url: address.replace("www.", "") + "/?lang=en#clip", title: "TikTok",
    word: "listen", srDue: "2026-11-30", viewCount: 4, channel: "Scout",
  };
  const rows = parseCatalog(JSON.stringify([
    youtube, tiktok, { ...tiktok, url: address.replace("scout2015", "old.name") },
  ]));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].url, "https://www.youtube.com/shorts/abcdefghijk");
  assert.equal(rows[1].url, address);
  const rotation = createRotation(rows, () => new Date(2026, 10, 30));
  assert.equal(rotation.peek(), rows[1]);
  const now = new Date("2026-11-30T11:00:00Z");
  recordView(rows, address, now);
  assert.deepEqual(rows[1], {
    ...tiktok, url: address, viewCount: 5, lastViewedAt: now.toISOString(), archived: true,
  });
  assert.equal(rows[0].viewCount, 0);
  assert.equal(rotation.peek(), rows[0]);
  assert.deepEqual(parseCatalog(JSON.stringify(rows)), rows);
});

test("manual archive preserves provider-specific metadata on a TikTok row", () => {
  const rows = parseCatalog(JSON.stringify([{ url: address, title: "Clip", word: "listen" }]));
  const before = { ...rows[0] };
  assert.deepEqual(archiveVideo(rows, address), { ...before, archived: true });
});

test("TikTok parsing accepts a direct video URL and rejects unsupported paths and hosts", () => {
  assert.deepEqual(parseVideoUrl(address), { provider: "tiktok", url: address, id });
  for (const url of [
    address.replace("/video/", "/photo/"), address.replace(id, "01"),
    address.replace(id, id.repeat(2)), address.replace(id, id + "a"),
    address.replace(".com", ".com.example"), address.replace(".com", ".com:8080"),
    address.replace("www.", "user@www."), "https://vm.tiktok.com/shared/",
  ]) assert.equal(parseVideoUrl(url), null);
});

test("TikTok player distinguishes blocked autoplay from a server error and ignores other frames", () => {
  const origin = "https://www.tiktok.com";
  const window = new EventTarget();
  const frame = {
    contentWindow: {},
    remove() { this.removed = true; },
  };
  const container = {
    ownerDocument: {
      defaultView: window,
      createElement(tag) {
        assert.equal(tag, "iframe");
        return frame;
      },
    },
    replaceChildren(child) { assert.equal(child, frame); },
  };
  const errors = [];
  const unmount = mountTikTokPlayer(container, { id, title: "Clip" }, {
    onError: message => errors.push(message),
  });

  function sendError(value, { source = frame.contentWindow, eventOrigin = origin, marker = true } = {}) {
    window.dispatchEvent(Object.assign(new Event("message"), {
      source,
      origin: eventOrigin,
      data: { "x-tiktok-player": marker, type: "onPlayerError", value },
    }));
  }

  sendError({ errorCode: 3002 }, { source: {} });
  sendError({ errorCode: 3002 }, { eventOrigin: "https://example.com" });
  sendError({ errorCode: 3002 }, { marker: false });
  assert.deepEqual(errors, []);

  sendError({ errorCode: 3002 });
  sendError({ errorCode: 2001, errorType: "SERVER_ERROR" });
  assert.equal(errors.length, 2);
  assert.match(errors[0], /autoplay blocked \(3002 AUTOPLAY_ERROR\).*Нажми Play/);
  assert.match(errors[1], /2001 SERVER_ERROR/);
  assert.doesNotMatch(errors[1], /autoplay blocked|Нажми Play/);

  unmount();
  assert.equal(frame.removed, true);
  sendError({ errorCode: 3002 });
  assert.equal(errors.length, 2);
});

test("desktop TikTok opens the exact official URL in a restricted guest and revokes it on cleanup", async (t) => {
  const playerUrl = `https://www.tiktok.com/player/v1/${id}?autoplay=1&description=1`;
  const attributes = new Map();
  const view = new EventTarget();
  const guestId = 14;
  const errors = [];
  let intercept;
  let popupPolicy;
  const prefs = { sandbox: true, webSecurity: true, contextIsolation: true, nodeIntegration: false };
  const remote = {
    session: {
      fromPartition(partition) {
        assert.equal(partition, "hackertube-tiktok-test");
        return {
          webRequest: { onBeforeRequest(handler) { intercept = handler; } },
          setPermissionCheckHandler(check) { assert.equal(check(), false); },
          setPermissionRequestHandler(handler) { handler(null, "media", allow => assert.equal(allow, false)); },
        };
      },
    },
    webContents: {
      fromId(id) {
        assert.equal(id, guestId);
        return {
          getLastWebPreferences: () => prefs,
          setWindowOpenHandler(handler) { popupPolicy = handler(); },
        };
      },
    },
    createFunctionWithReturnValue: value => () => value,
  };
  Object.assign(view, {
    getWebContentsId: () => guestId,
    setAttribute(name, value) { attributes.set(name, value); },
    async loadURL(url) {
      assert.deepEqual(popupPolicy, { action: "deny" });
      assert.equal(request({ url }), false);
      this.loadedUrl = url;
    },
    remove() { this.removed = true; },
  });
  const container = {
    ownerDocument: {
      defaultView: { electron: { remote }, crypto: { randomUUID: () => "test" }, setTimeout, clearTimeout },
      createElement(tag) { assert.equal(tag, "webview"); return view; },
    },
    replaceChildren(child) { assert.equal(child, view); },
  };
  function request(details) {
    let cancelled;
    intercept({ resourceType: "mainFrame", method: "GET", url: playerUrl, webContentsId: guestId, ...details },
      response => { cancelled = response.cancel; });
    return cancelled;
  }

  const unmount = mountTikTokPlayer(container, { id, title: "Clip" }, {
    desktop: true,
    onError: message => errors.push(message),
  });
  t.after(unmount);
  assert.equal(attributes.get("src"), "about:blank");
  assert.equal(attributes.has("allowpopups"), false);
  assert.equal(attributes.get("webpreferences"), "sandbox=yes,contextIsolation=yes");
  assert.equal(request(), true);
  view.dispatchEvent(new Event("dom-ready"));
  assert.equal(view.loadedUrl, playerUrl);
  assert.equal(request(), false);
  assert.equal(request({ url: playerUrl.replace(id, "111") }), true);
  assert.equal(request({ url: "https://example.com/" }), true);
  assert.equal(request({ webContentsId: 15 }), true);
  assert.equal(request({ method: "POST" }), true);
  assert.equal(request({ resourceType: "media", url: "https://media.example/video" }), false);
  assert.deepEqual(errors, []);

  view.dispatchEvent(Object.assign(new Event("did-start-navigation"), {
    isMainFrame: true,
    url: "https://example.com/",
  }));
  assert.equal(view.removed, true);
  assert.equal(request(), true);
  assert.match(errors[0], /переход за пределы плеера остановлен/);
});
