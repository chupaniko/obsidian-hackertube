import { createPlaybackProgress } from "./playback-progress.js";

const PLAYER_ORIGIN = "https://www.youtube-nocookie.com";

export function watchObsidianYouTube(window, frame, videoId, onWatched) {
  const progress = createPlaybackProgress(onWatched);
  let currentVideoId;
  let playing = false;
  let duration;
  let rate = 1;

  // Obsidian's HTTPS wrapper forwards the URL parameters to one nested YouTube iframe.
  // Subscribe directly to the player, as the wrapper does not forward playback events.
  function subscribe() {
    frame.contentWindow?.frames[0]?.postMessage(JSON.stringify({
      event: "listening", id: "hackertube", channel: "widget",
    }), PLAYER_ORIGIN);
  }

  function stopHandshake() {
    window.clearInterval(interval);
    window.clearTimeout(timeout);
  }

  function receive(event) {
    if (event.origin !== PLAYER_ORIGIN || !event.source ||
        event.source !== frame.contentWindow?.frames[0] ||
        typeof event.data !== "string") return;
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message?.id !== "hackertube" || message.channel !== "widget") return;
    if (message.event !== "initialDelivery" && message.event !== "infoDelivery") return;
    const info = message.info;
    if (!info) return;
    if (message.event === "initialDelivery") stopHandshake();

    if (info.videoData?.video_id && info.videoData.video_id !== currentVideoId) {
      currentVideoId = info.videoData.video_id;
      progress.reset();
    }
    if (Number.isFinite(info.duration)) duration = info.duration;
    if (Number.isFinite(info.playbackRate) && info.playbackRate > 0) rate = info.playbackRate;
    if (typeof info.playerState === "number") {
      const next = info.playerState === 1;
      if (next !== playing) progress.reset();
      playing = next;
    }
    if (playing && currentVideoId === videoId && Number.isFinite(info.currentTime)) {
      progress.sample(info.currentTime, duration, window.performance.now(), rate);
    }
  }

  const interval = window.setInterval(subscribe, 250);
  const timeout = window.setTimeout(stopHandshake, 12000);
  window.addEventListener("message", receive);
  subscribe();

  return () => {
    stopHandshake();
    window.removeEventListener("message", receive);
  };
}
