import { appendBatch, repository, syncBatches } from "./sync.js";
import { PluginSettingTab, Setting, requestUrl, SecretComponent } from "obsidian";
import { Menu, Notice, Component, ItemView, MarkdownRenderChild, MarkdownRenderer, Platform, Plugin, TFile } from "obsidian";
import { archiveVideo, readCatalog, parseVideoUrl, recordView } from "./catalog.js";
import { mountFeed } from "./feed.js";
import { createShowHistory } from "./show-history.js";
import { mountTikTokPlayer } from "./player.js";
import { createRotation } from "./rotation.js";
import { watchObsidianYouTube } from "./obsidian-youtube-progress.js";
import { applyReaction, parseReactions, rankingPreferences, reactionInfo } from "./reactions.js";

import demoCatalog from "../demo/catalog.json";

const VIEW_TYPE = "hackertube-feed";

class HackertubeView extends ItemView {
  private unmount?: () => void;
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Hackertube"; }
  getIcon() { return "film"; }

  constructor(leaf: import("obsidian").WorkspaceLeaf, private paths: Paths, private owner: Plugin) { super(leaf); }

  async onOpen() {
    const CATALOG_PATH = this.paths.folder + "/catalog.json";
    const REACTIONS_PATH = this.paths.folder + "/reactions.json";
    this.contentEl.addClass("ht-root");
    if (Platform.isIosApp) this.contentEl.addClass("ht-ios");
    const root = this.contentEl.createDiv({ cls: "ht-mount" });
    const vault = this.app.vault;

    try {
      const catalog = vault.getAbstractFileByPath(CATALOG_PATH);
      if (!(catalog instanceof TFile)) throw new Error(`Нужен файл ${CATALOG_PATH}.`);
      let catalogText = await vault.read(catalog);
      const showHistory = createShowHistory(root.ownerDocument.defaultView, vault.getName());
      let catalogDoc = readCatalog(catalogText);
      const initial = catalogDoc.select((await this.owner.loadData())?.feedIds?.[CATALOG_PATH]);
      let selectedId = initial.id;
      const rotation = createRotation(initial.videos, undefined, undefined, {
        recentlyShown: showHistory.recentUrls,
      });
      if (!root.isConnected) return;
      function replaceCatalog(next: typeof catalogDoc) {
        catalogDoc = next;
        const selection = catalogDoc.select(selectedId);
        selectedId = selection.id;
        rotation.replace(selection.videos);
      }

      const openFeeds = (button: HTMLElement, video?) => {
        const menu = new Menu().setUseNativeMenu(false);
        if (typeof video?.word === "string" && video.word.trim()) {
          menu.addItem(item => item.setTitle(video.word.trim()).setDisabled(true));
          menu.addSeparator();
        }
        for (const option of catalogDoc.feeds) {
          menu.addItem(item => item.setTitle(option.name).setChecked(option.id === selectedId)
            .onClick(async () => {
              if (option.id === selectedId) return;
              try {
                const state = await this.owner.loadData();
                await this.owner.saveData({ ...state, feedIds: { ...state?.feedIds, [CATALOG_PATH]: option.id } });
                selectedId = option.id;
                replaceCatalog(catalogDoc);
                feed.reset();
              } catch (error) {
                new Notice("Не удалось переключить ленту: " + error.message);
              }
            }));
        }
        const rect = button.getBoundingClientRect();
        menu.showAtPosition({ x: rect.left, y: rect.bottom }, button.ownerDocument);
      };

      async function saveProgress(video, update) {
        const file = vault.getAbstractFileByPath(CATALOG_PATH);
        if (!(file instanceof TFile)) throw new Error(`Нужен файл ${CATALOG_PATH}.`);
        let entry;
        let latest: typeof catalogDoc;
        let refreshRotation = false;
        const written = await vault.process(file, (contents) => {
          latest = readCatalog(contents);
          entry = update(latest.videos, video.url);
          refreshRotation = contents !== catalogText || update === archiveVideo;
          return latest.serialize();
        });
        catalogDoc = latest;
        if (refreshRotation) replaceCatalog(latest);
        catalogText = written;
        return entry;
      }

      let reactions = parseReactions();
      let reactionRead = 0;
      let feed: ReturnType<typeof mountFeed>;
      const prefError = root.ownerDocument.createElement("p");
      prefError.className = "ht-empty";
      async function refreshReactions() {
        const version = ++reactionRead;
        try {
          const file = vault.getAbstractFileByPath(REACTIONS_PATH);
          if (file && !(file instanceof TFile)) throw new Error(REACTIONS_PATH);
          const next = parseReactions(file instanceof TFile ? await vault.read(file) : "{}");
          if (version !== reactionRead || !root.isConnected) return;
          reactions = next;
          rotation.setPreferences(rankingPreferences(next));
          prefError.textContent = "";
          prefError.remove();
          feed?.refresh();
        } catch (err) {
          if (version !== reactionRead || !root.isConnected) return;
          prefError.textContent = "Не удалось прочитать реакции: " + err.message;
          root.append(prefError);
        }
      }
      async function react(video, kind, plots) {
        let file = vault.getAbstractFileByPath(REACTIONS_PATH);
        if (!file) {
          try {
            file = await vault.create(REACTIONS_PATH, "{}\n");
          } catch (err) {
            file = vault.getAbstractFileByPath(REACTIONS_PATH);
            if (!file) throw err;
          }
        }
        if (!(file instanceof TFile)) throw new Error(REACTIONS_PATH);
        await vault.process(file, (contents) => {
          const next = parseReactions(contents);
          applyReaction(next, video, kind, plots);
          return JSON.stringify(next, null, 2) + "\n";
        });
        await refreshReactions();
      }
      const watchReactions = file => {
        if (file.path === REACTIONS_PATH) void refreshReactions();
      };
      const prefWatchers = [vault.on("create", watchReactions), vault.on("modify", watchReactions), vault.on("delete", watchReactions)];
      prefWatchers.push(vault.on("rename", (file, oldPath) => {
        if (oldPath === REACTIONS_PATH || file.path === REACTIONS_PATH) void refreshReactions();
      }));
      const stopWatchingReactions = () => {
        reactionRead++;
        for (const watcher of prefWatchers) vault.offref(watcher);
      };
      this.unmount = stopWatchingReactions;
      await refreshReactions();
      if (!root.isConnected || !this.unmount) return;
      feed = mountFeed(root, rotation, {
        openFeeds,
        createPlayer: Platform.isIosApp ? this.mountObsidianPlayer.bind(this) : undefined,
        desktopTikTok: Platform.isDesktopApp,
        onShown: (video) => showHistory.record(video.url),
        getReaction: video => reactionInfo(reactions, video),
        onReaction: react,
        onWatched: (video) => saveProgress(video, recordView),
        onArchive: (video) => saveProgress(video, archiveVideo),
      });

      if (prefError.textContent && !prefError.isConnected) root.append(prefError);
      const error = root.ownerDocument.createElement("p");
      error.className = "ht-empty";
      let readVersion = 0;
      const watcher = vault.on("modify", async (file) => {
        if (!(file instanceof TFile) || file.path !== CATALOG_PATH) return;
        const version = ++readVersion;
        try {
          const latest = await vault.read(file);
          if (version !== readVersion || !root.isConnected || latest === catalogText) return;
          replaceCatalog(readCatalog(latest));
          catalogText = latest;
          error.remove();
          feed.refreshCatalog();
        } catch (issue) {
          if (version !== readVersion || !root.isConnected) return;
          error.textContent = issue.message;
          root.append(error);
        }
      });
      this.unmount = () => {
        stopWatchingReactions();
        readVersion++;
        vault.offref(watcher);
        feed.dispose();
      };
    } catch (error) {
      root.createEl("p", { text: error.message, cls: "ht-empty" });
    }
  }

  mountObsidianPlayer(container, video, { onWatched, onError }) {
    const component = this.addChild(new Component());
    const embed = container.ownerDocument.createElement("div");
    embed.className = "ht-obsidian-player";
    const url = `https://www.youtube.com/watch?v=${video.id}`;
    let disposed = false;
    let stopWatching;

    MarkdownRenderer.render(this.app, `![](${url})`, embed, "", component).then(() => {
      if (disposed) return;

      const frame = embed.querySelector("iframe.external-embed");
      if (frame) {
        const source = new URL(frame.src);
        if (source.origin === "https://releases.obsidian.md" &&
            source.pathname === "/youtube" && source.searchParams.get("v") === video.id) {
          // Obsidian's embed page forwards these parameters to YouTube's player.
          source.searchParams.set("autoplay", "1");
          source.searchParams.set("playsinline", "1");
          source.searchParams.set("enablejsapi", "1");
          frame.allow = frame.allow ? `${frame.allow}; autoplay *` : "autoplay *";
          frame.src = source.href;
          stopWatching = watchObsidianYouTube(container.ownerDocument.defaultView, frame, video.id, onWatched);
        }
      }

      container.append(embed);
    }).catch(() => {
      if (!disposed) onError("Не удалось открыть встроенный плеер Obsidian.");
    });

    return () => {
      disposed = true;
      stopWatching?.();
      embed.remove();
      this.removeChild(component);
    };
  }

  async onClose() {
    this.unmount?.();
    this.unmount = undefined;
    this.contentEl.empty();
  }
}

const defaults = {
  "folder": "resources/hackertube",
  repository: "",
  secret: ""
};
type Paths = typeof defaults;
function cleanPath(raw: string): string {
  const value = raw.trim().replace(/\\/g, "/");
  if (!value || /[:*?"<>|\x00-\x1f]/.test(value) || value.split("/").some(part => !part.trim() || part.startsWith("."))) {
    throw Error("Use a vault-relative path without empty, hidden or parent segments.");
  }
  return value;
}

function pathSettings(owner: Plugin, current: Paths, apply: (next: Paths) => Promise<void>) {
  return new class extends PluginSettingTab {
    display() {
      const el = this.containerEl;
      el.empty();
      const draft = { ...current };
      el.createEl("p", {text:"Paths are relative to the vault. Applying a path never moves or replaces existing files."});
      new Setting(el).setName("Catalog and reactions folder").setDesc("Contains catalog.json and reactions.json. Close the feed before applying.")
        .addText(input => input.setValue(draft.folder).onChange(value => { draft.folder = value; }));
      new Setting(el).setName("GitHub repository")
        .setDesc("Optional. Import new files from batches/ at startup. Leave blank to disable.")
        .addText(input => input.setPlaceholder("owner/repo").setValue(draft.repository)
          .onChange(value => { draft.repository = value; }));
      if (owner.app.secretStorage && SecretComponent) {
        const setting = new Setting(el).setName("GitHub token")
          .setDesc("For private repositories only. Select a secret with read access to repository contents.");
        new SecretComponent(owner.app, setting.controlEl).setValue(draft.secret)
          .onChange(value => { draft.secret = value ?? ""; });
      }
      new Setting(el).addButton(button => button.setButtonText("Apply").setCta().onClick(async () => {
        button.setDisabled(true);
        try {
          draft.folder = cleanPath(draft.folder);
          draft.repository = repository(draft.repository);
          if (!draft.repository) draft.secret = "";
          await apply(draft);
          Object.assign(current, draft);
          this.display();
          new Notice("Settings saved");
        } catch (error) { new Notice(String(error)); }
        finally { button.setDisabled(false); }
      }));
    }
  }(owner.app, owner);
}

export default class HackertubePlugin extends Plugin {
  private paths = {...defaults};

  private importing = false;
  private stopped = false;

  private async importGitHub(manual = false) {
    const { repository: repo, folder, secret } = this.paths;
    if (!repo || this.importing || this.stopped) {
      if (manual) new Notice(repo ? "Импорт уже идёт." : "Укажите репозиторий в настройках Hackertube.");
      return;
    }
    this.importing = true;
    try {
      const token = secret ? this.app.secretStorage?.getSecret(secret) : null;
      if (secret && !token) throw Error("Выберите доступный секрет GitHub в настройках.");
      const vault = this.app.vault;
      const path = folder + "/catalog.json";
      const file = vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) throw Error("Не найден " + path);
      const key = "hackertube:batches:" + JSON.stringify([repo, path]);
      const seen = new Set<string>(this.app.loadLocalStorage?.(key) ?? []);
      const count = await syncBatches(repo, async (url, raw) => {
        if (this.stopped) throw Error("Импорт остановлен.");
        const headers = { Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json" };
        if (token) headers["Authorization"] = "Bearer " + token;
        const response = await requestUrl({ url, headers, throw: false });
        if (response.status !== 200) throw Error("GitHub HTTP " + response.status + ". Проверьте адрес и доступ.");
        return JSON.parse(response.text);
      }, seen, async batch => {
        if (this.stopped || file.path !== path) throw Error("Импорт остановлен.");
        if (!appendBatch(await vault.read(file), batch).added) return 0;
        let added = 0;
        await vault.process(file, text => {
          const result = appendBatch(text, batch);
          added = result.added;
          return result.text;
        });
        return added;
      }, () => this.app.saveLocalStorage?.(key, [...seen]));
      if (manual || count) new Notice("Hackertube · Добавлено из GitHub: " + count);
    } catch (error) {
      if (!this.stopped) new Notice("Hackertube · " + error.message);
    } finally { this.importing = false; }
  }

  private async prepareCatalog() {
    const { vault } = this.app;
    const state = (await this.loadData()) ?? {};
    const CATALOG_PATH = this.paths.folder + "/catalog.json";
    if (state.initializedFolders?.includes(this.paths.folder)) return;
    if (!vault.getAbstractFileByPath(CATALOG_PATH) && !await vault.adapter.exists(CATALOG_PATH)
        && !await vault.adapter.exists(this.paths.folder + "/reactions.json")) {
      let folder = "";
      for (const part of this.paths.folder.split("/")) {
        folder = folder ? folder + "/" + part : part;
        if (!await vault.adapter.exists(folder)) await vault.createFolder(folder);
      }
      // Vault.create refuses to replace an existing file, even during concurrent setup.
      await vault.create(CATALOG_PATH, JSON.stringify(demoCatalog, null, 2) + "\n");
    }
    await this.saveData({ ...state, initializedFolders: [...(state.initializedFolders ?? []), this.paths.folder] });
  }

  async onload() {
    this.paths = {...defaults, ...(await this.loadData())?.paths};
    this.addSettingTab(pathSettings(this, this.paths, async next => {
      if (this.app.workspace.getLeavesOfType(VIEW_TYPE).length) throw Error("Close Hackertube tabs first.");
      if (this.importing) throw Error("Дождитесь завершения импорта.");
      const previous = this.paths.folder;
      this.paths.folder = next.folder;
      try {
        await this.prepareCatalog();
        await this.saveData({...await this.loadData(), paths: next});
        Object.assign(this.paths, next);
        if (next.repository) void this.importGitHub(true);
      } catch (error) { this.paths.folder = previous; throw error; }
    }));
    try {
      await this.prepareCatalog();
    } catch (error) {
      console.error("Hackertube catalog setup failed", error);
      new Notice("Hackertube: could not initialize " + this.paths.folder);
    }
    this.stopped = false;
    this.register(() => { this.stopped = true; });
    this.app.workspace.onLayoutReady(() => { void this.importGitHub(); });
    this.addCommand({ id: "import-github", name: "Импортировать подборки из GitHub",
      callback: () => this.importGitHub(true) });
    this.registerView(VIEW_TYPE, (leaf) => new HackertubeView(leaf, this.paths, this));
    this.addRibbonIcon("film", "HackerTube", () => this.openFeed());
    this.addCommand({ id: "open-feed", name: "Открыть ленту", callback: () => this.openFeed() });
    this.registerMarkdownCodeBlockProcessor("hackertube-tiktok", (source, element, context) => {
      const url = source.trim();
      const video = parseVideoUrl(url);
      if (video?.provider !== "tiktok" || video.url !== url) {
        element.createEl("p", { text: "Нужна одна каноническая ссылка TikTok на ролик." });
        return;
      }
      const child = new MarkdownRenderChild(element);
      context.addChild(child);
      const button = element.createEl("button", { text: "Проверить воспроизведение" });
      child.registerDomEvent(button, "click", () => {
        button.remove();
        const player = element.createDiv({ cls: "ht-preview-player" });
        const unmount = mountTikTokPlayer(player, { id: video.id, title: "TikTok" }, {
          desktop: Platform.isDesktopApp,
          onError: message => element.createEl("p", { text: message }),
        });
        if (unmount) child.register(unmount);
      });
    });
  }

  async openFeed() {
    const workspace = this.app.workspace;
    const existing = workspace.getLeavesOfType(VIEW_TYPE)[0];
    const leaf = existing ?? workspace.getLeaf("tab");
    if (!existing) await leaf.setViewState({ type: VIEW_TYPE, active: true });
    await workspace.revealLeaf(leaf);
    if (Platform.isDesktopApp && leaf.view instanceof ItemView) {
      leaf.view.contentEl.querySelector<HTMLElement>(".ht-feed")?.focus({ preventScroll: true });
    }
  }
}
