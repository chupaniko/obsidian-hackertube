interface PlayerOptions {
  onError: (message: string) => void;
  onWatched?: () => void;
  desktop?: boolean;
}
import { createPlaybackProgress } from "./playback-progress.js";
import { mountTikTokGuest } from "./tiktok-guest.js";

const apiPromises = new WeakMap();
const audioByWindow = new WeakMap();
const AUDIO_KEY = "hackertube.playerAudio";
const TIKTOK_PLAYER_ERROR_TYPES = {
  1001: "INVALID_VIDEO",
  2001: "SERVER_ERROR",
  3001: "PLAYBACK_ERROR",
  3002: "AUTOPLAY_ERROR",
};
const TIKTOK_PLAYER_ERROR_MESSAGES = {
  1001: "ролик не найден в embed",
  2001: "TikTok не отдал данные ролика",
  3001: "не удалось воспроизвести ролик",
};

function formatTikTokPlayerError(value) {
  const code = Number.isInteger(value?.errorCode) ? value.errorCode : undefined;
  const reportedType = typeof value?.errorType === "string" ? value.errorType : undefined;
  const type = TIKTOK_PLAYER_ERROR_TYPES[code] ?? reportedType;
  const detail = `${code ?? "unknown code"} ${type ?? "unknown error type"}`;

  if (type === "AUTOPLAY_ERROR") {
    return `TikTok: autoplay blocked (${detail}). Нажми Play, чтобы запустить ролик.`;
  }

  const message = TIKTOK_PLAYER_ERROR_MESSAGES[code] ?? "ошибка плеера";
  return `TikTok: ${message} (${detail}).`;
}

export function mountTikTokPlayer(container, video, { onError, onWatched, desktop = false }: PlayerOptions) {
  if (!/^[1-9]\d{0,19}$/.test(video.id)) {
    onError("TikTok: некорректный ID ролика.");
    return;
  }
  const origin = "https://www.tiktok.com";
  const url = `${origin}/player/v1/${video.id}?autoplay=1&description=1`;
  if (desktop) {
    try {
      const unmount = mountTikTokGuest(container, url, video.title, onError);
      if (unmount) return unmount;
    } catch {
      onError("TikTok: не удалось подготовить встроенный просмотр Obsidian.");
      return;
    }
  }
  const window = container.ownerDocument.defaultView;
  const frame = container.ownerDocument.createElement("iframe");
  frame.src = url;
  frame.title = video.title;
  frame.allow = "autoplay; fullscreen";
  frame.allowFullscreen = true;
  frame.referrerPolicy = "strict-origin-when-cross-origin";

  const progress = onWatched && createPlaybackProgress(onWatched);
  let playing = false;

  function handleMessage(event) {
    if (event.source !== frame.contentWindow || event.origin !== origin ||
        event.data?.["x-tiktok-player"] !== true) return;
    if (event.data.type === "onPlayerError") {
      playing = false;
      progress?.reset();
      onError(formatTikTokPlayerError(event.data.value));
    } else if (event.data.type === "onStateChange") {
      const next = event.data.value === 1;
      if (next !== playing) progress?.reset();
      playing = next;
    } else if (playing && event.data.type === "onCurrentTime") {
      const { currentTime, duration } = event.data.value ?? {};
      progress?.sample(currentTime, duration, window.performance.now());
    }
  }

  window.addEventListener("message", handleMessage);
  container.replaceChildren(frame);
  return () => {
    window.removeEventListener("message", handleMessage);
    frame.remove();
  };
}

function getAudio(window) {
  if (audioByWindow.has(window)) return audioByWindow.get(window);

  const audio = { volume: undefined, muted: false };
  try {
    const saved = JSON.parse(window.localStorage.getItem(AUDIO_KEY));
    if (Number.isInteger(saved?.volume) && saved.volume >= 0 && saved.volume <= 100 &&
        typeof saved.muted === "boolean") {
      Object.assign(audio, saved);
    }
  } catch {
    // Some WebViews disable local storage. The in-memory preference still works.
  }
  audioByWindow.set(window, audio);
  return audio;
}

function getYouTubeAPI(window) {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromises.has(window)) return apiPromises.get(window);

  const promise = new Promise((resolve, reject) => {
    const script = window.document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;

    const poll = window.setInterval(() => {
      if (window.YT?.Player) {
        finish();
        resolve(window.YT);
      }
    }, 100);
    const timeout = window.setTimeout(fail, 8000);

    function finish() {
      window.clearInterval(poll);
      window.clearTimeout(timeout);
    }

    function fail() {
      finish();
      script.remove();
      reject(new Error("YouTube не загрузился."));
    }

    script.addEventListener("error", fail, { once: true });
    window.document.head.append(script);
  });
  apiPromises.set(window, promise);
  promise.catch(() => apiPromises.delete(window));
  return promise;
}

export function mountPlayer(container, video, { onWatched, onError }: PlayerOptions) {
  const window = container.ownerDocument.defaultView;
  const audio = getAudio(window);
  let player;
  let ready = false;
  let disposed = false;
  let timer;
  let readyTimeout;
  let counted = false;
  const progress = createPlaybackProgress(() => {
    counted = true;
    onWatched();
    stopSampling();
  });

  function sample() {
    progress.sample(player.getCurrentTime(), player.getDuration(), window.performance.now());
  }

  function stopSampling() {
    window.clearInterval(timer);
    timer = undefined;
  }

  getYouTubeAPI(window).then((YT) => {
    if (disposed) return;
    const frame = container.ownerDocument.createElement("iframe");
    frame.title = video.title;
    frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    const url = new URL(`https://www.youtube.com/embed/${video.id}`);
    url.search = new URLSearchParams({
      enablejsapi: "1",
      playsinline: "1",
      rel: "0",
    }).toString();
    if (["http:", "https:"].includes(window.location.protocol)) {
      url.searchParams.set("origin", window.location.origin);
    }
    frame.src = url.href;
    container.replaceChildren(frame);

    readyTimeout = window.setTimeout(() => {
      if (!disposed) onError("Плеер не ответил.");
    }, 10000);
    player = new YT.Player(frame, {
      events: {
        onReady: ({ target }) => {
          if (disposed) return;
          window.clearTimeout(readyTimeout);
          if (audio.volume !== undefined) target.setVolume(audio.volume);
          if (audio.muted) target.mute();
          else target.unMute();
          ready = true;
          target.playVideo();
        },
        onStateChange: ({ data }) => {
          if (disposed) return;
          stopSampling();
          if (data === YT.PlayerState.PLAYING && !counted) {
            progress.reset();
            sample();
            timer = window.setInterval(sample, 250);
          }
        },
        onError: ({ data }) => {
          if (disposed) return;
          ready = false;
          window.clearTimeout(readyTimeout);
          stopSampling();
          onError(`YouTube не запустил ролик (${data}).`);
        },
      },
    });
  }).catch(() => {
    if (!disposed) onError("Плеер недоступен.");
  });

  return () => {
    disposed = true;
    stopSampling();
    window.clearTimeout(readyTimeout);
    if (ready) {
      const volume = player.getVolume();
      const muted = player.isMuted();
      if (Number.isInteger(volume) && volume >= 0 && volume <= 100 &&
          typeof muted === "boolean" && (volume !== audio.volume || muted !== audio.muted)) {
        Object.assign(audio, { volume, muted });
        try {
          window.localStorage.setItem(AUDIO_KEY, JSON.stringify(audio));
        } catch {
          // The next card can still use the in-memory preference.
        }
      }
    }
    player?.destroy();
    container.replaceChildren();
  };
}
