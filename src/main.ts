import { Component, ItemView, MarkdownRenderChild, MarkdownRenderer, Platform, Plugin, TFile } from "obsidian";
import { archiveVideo, CATALOG_PATH, parseCatalog, parseVideoUrl, recordView } from "./catalog.js";
import { mountFeed } from "./feed.js";
import { createShowHistory } from "./show-history.js";
import { mountTikTokPlayer } from "./player.js";
import { createRotation } from "./rotation.js";
import { watchObsidianYouTube } from "./obsidian-youtube-progress.js";
import { applyReaction, parseReactions, rankingPreferences, reactionInfo, REACTIONS_PATH } from "./reactions.js";

const VIEW_TYPE = "hackertube-feed";

class HackertubeView extends ItemView {
  private unmount?: () => void;
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Hackertube"; }
  getIcon() { return "film"; }

  async onOpen() {
    this.contentEl.addClass("ht-root");
    if (Platform.isIosApp) this.contentEl.addClass("ht-ios");
    const root = this.contentEl.createDiv({ cls: "ht-mount" });
    const vault = this.app.vault;

    try {
      const catalog = vault.getAbstractFileByPath(CATALOG_PATH);
      if (!(catalog instanceof TFile)) throw new Error(`Нужен файл ${CATALOG_PATH}.`);
      let catalogText = await vault.read(catalog);
      const showHistory = createShowHistory(root.ownerDocument.defaultView, vault.getName());
      const rotation = createRotation(parseCatalog(catalogText), undefined, undefined, {
        recentlyShown: showHistory.recentUrls,
      });
      if (!root.isConnected) return;
      async function saveProgress(video, update) {
        const file = vault.getAbstractFileByPath(CATALOG_PATH);
        if (!(file instanceof TFile)) throw new Error(`Нужен файл ${CATALOG_PATH}.`);
        let entry;
        let updatedCatalog;
        const written = await vault.process(file, (contents) => {
          const latest = parseCatalog(contents);
          entry = update(latest, video.url);
          if (contents !== catalogText || update === archiveVideo) updatedCatalog = latest;
          return JSON.stringify(latest, null, 2) + "\n";
        });
        if (updatedCatalog) rotation.replace(updatedCatalog);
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
          rotation.replace(parseCatalog(latest));
          catalogText = latest;
          error.remove();
          feed.refresh();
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

export default class HackertubePlugin extends Plugin {
  onload() {
    this.registerView(VIEW_TYPE, (leaf) => new HackertubeView(leaf));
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
