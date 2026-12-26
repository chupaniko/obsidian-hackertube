const HISTORY_LIMIT = 12;

export function createShowHistory(window, vaultName) {
  const key = "hackertube-recent-shows:" + vaultName;
  let urls = [];
  try {
    const saved = JSON.parse(window.localStorage.getItem(key));
    if (Array.isArray(saved)) {
      urls = [...new Set(saved.filter((url) => typeof url === "string"))].slice(0, HISTORY_LIMIT);
    }
  } catch {
    // The feed can shuffle with an empty history.
  }

  return {
    get recentUrls() { return urls; },
    record(url) {
      if (urls[0] === url) return;
      urls = [url, ...urls.filter((entry) => entry !== url)].slice(0, HISTORY_LIMIT);
      try {
        window.localStorage.setItem(key, JSON.stringify(urls));
      } catch {
        // This session continues even if storage is unavailable.
      }
    },
  };
}
