#!/usr/bin/env python3
"""Plan or merge verified YouTube and TikTok clips into the Hackertube catalog."""

import argparse
import json
import math
import re
import sys
import tempfile
import unicodedata
from collections import Counter
from datetime import date
from functools import lru_cache
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


PLATFORM_TARGETS = {
    "youtube": ("www.youtube.com", 3),
    "tiktok": ("www.tiktok.com", 1),
}
ID_PATTERN = re.compile(r"[A-Za-z0-9_-]{11}")
DATE_PATTERN = re.compile(r"\d{4}-\d{2}-\d{2}")
YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com"}
TIKTOK_PATH = re.compile(r"/@([A-Za-z0-9._]+)/video/([1-9][0-9]{0,19})/?")


def word_key(value):
    if not isinstance(value, str):
        raise ValueError("Each target and candidate must have a word.")
    text = unicodedata.normalize("NFKC", value).lower().replace("’", "'").replace("‘", "'")
    key = " ".join(text.split())
    if not key:
        raise ValueError("A target word cannot be blank.")
    return key


def canonical_url(value):
    if not isinstance(value, str):
        raise ValueError("Each video must have a YouTube or TikTok URL.")
    url = urlsplit(value)
    if url.scheme not in {"http", "https"}:
        raise ValueError(f"Invalid video URL: {value}")
    if url.hostname in {"tiktok.com", "www.tiktok.com"}:
        match = TIKTOK_PATH.fullmatch(url.path)
        default_port = 443 if url.scheme == "https" else 80
        if not match or url.username is not None or url.password is not None or url.port not in (None, default_port):
            raise ValueError(f"Invalid TikTok post URL: {value}")
        return f"https://www.tiktok.com/@{match[1]}/video/{match[2]}"
    video_id = ""
    if url.hostname == "youtu.be":
        video_id = url.path.strip("/")
    elif url.hostname in YOUTUBE_HOSTS:
        if url.path == "/watch":
            video_id = parse_qs(url.query).get("v", [""])[0]
        else:
            match = re.fullmatch(r"/(?:shorts|embed)/([^/]+)/?", url.path)
            if match:
                video_id = match[1]
    if not ID_PATTERN.fullmatch(video_id):
        raise ValueError(f"Invalid YouTube URL: {value}")
    return f"https://www.youtube.com/shorts/{video_id}"


def video_key(value):
    url = urlsplit(canonical_url(value))
    return url.hostname, url.path.rsplit("/", 1)[-1]


@lru_cache(maxsize=1)
def plot_stopwords():
    path = Path(__file__).resolve().parents[1] / "src/plot-stopwords.json"
    return set(json.loads(path.read_bytes()))


def plot_tags(row):
    values = row.get("plots")
    if values is not None and (not isinstance(values, list) or not all(isinstance(v, str) for v in values)):
        raise ValueError("plots must be an array of strings.")
    tags = [" ".join(unicodedata.normalize("NFKC", value).lower().split()) for value in (values or [])]
    explicit = list(dict.fromkeys(tag for tag in tags if tag))
    if explicit:
        return explicit
    title = unicodedata.normalize("NFKC", row.get("title", "").partition("|")[0]).lower()
    tokens = re.findall(r"[a-z0-9]+", title)
    words = (w for w in tokens if len(w) >= 3 and not w.isdigit() and w not in plot_stopwords())
    return list(dict.fromkeys(words))[:6]


class ReactionPreferences:
    """Project the shared reactions.json into channel filters and per-video weights."""

    @classmethod
    def read(cls, resource_dir, explicit=None):
        path = explicit or resource_dir / "reactions.json"
        data = {} if explicit is None and not path.exists() else json.loads(path.read_bytes())
        return cls(data)

    def __init__(self, data):
        if not isinstance(data, dict):
            raise ValueError("Reactions must be an object.")
        for field in ("likedPlots", "dislikedPlots"):
            counts = data.get(field, {})
            if not isinstance(counts, dict) or not all(type(v) is int and v >= 0 for v in counts.values()):
                raise ValueError(f"{field} must map plot tags to nonnegative counts.")
        blocked = data.get("blockedChannels", [])
        if not isinstance(blocked, list) or not all(isinstance(v, str) for v in blocked):
            raise ValueError("blockedChannels must be an array of channel keys.")
        self.blocked = {" ".join(unicodedata.normalize("NFKC", channel).lower().split())
                        for channel in blocked if channel.strip()}
        subscriptions = data.get("subscribedChannels", {})
        if not isinstance(subscriptions, dict) or not all(isinstance(url, str) for url in subscriptions.values()):
            raise ValueError("subscribedChannels must map channel keys to video URLs.")
        self.subscriptions = {
            " ".join(unicodedata.normalize("NFKC", channel).lower().split()): canonical_url(url)
            for channel, url in subscriptions.items()
        }
        self.subscriptions = {channel: url for channel, url in self.subscriptions.items()
                              if channel and channel not in self.blocked}
        self.youtube_channel_ids = {}
        self.liked = data.get("likedPlots", {})
        self.disliked = data.get("dislikedPlots", {})
        self.custom = data.get("customPlots", {})
        if not isinstance(self.custom, dict) or not all(
            isinstance(tags, list) and all(isinstance(tag, str) for tag in tags) for tags in self.custom.values()
        ):
            raise ValueError("customPlots must map video keys to arrays of tags.")

    @staticmethod
    def channel_key(row):
        source = urlsplit(canonical_url(row["url"]))
        if source.hostname == "www.tiktok.com":
            return "tiktok:" + source.path.split("/")[1][1:].lower()
        channel = " ".join(unicodedata.normalize("NFKC", row.get("channel", "")).lower().split()).removeprefix("@")
        return "youtube:" + channel if channel else ""

    def is_blocked(self, row):
        return bool(self.blocked) and self.channel_key(row) in self.blocked

    def bind_youtube_channels(self, candidates):
        references = {video_key(url)[1]: key for key, url in self.subscriptions.items()
                      if key.startswith("youtube:")}
        if references:
            self.youtube_channel_ids.update(
                (references[row["videoId"]], row["channelId"]) for row in candidates
                if row.get("videoId") in references and row.get("channelId")
            )

    def is_subscribed(self, row):
        if not self.subscriptions:
            return False
        key = self.channel_key(row)
        channel_id = row.get("channelId")
        if key.startswith("youtube:") and channel_id:
            if channel_id in self.youtube_channel_ids.values():
                return True
            if key in self.youtube_channel_ids:
                return False
        return key in self.subscriptions

    def score(self, row):
        if not self.liked and not self.disliked:
            return 0
        host, identity = video_key(row["url"])
        provider = "tiktok" if host == "www.tiktok.com" else "youtube"
        tags = self.custom.get(f"{provider}:{identity}")
        if tags is None:
            tags = plot_tags(row)
        return sum(self.liked.get(tag, 0) - self.disliked.get(tag, 0) for tag in set(tags))

    def rank(self, rows):
        weighted = [(self.score(row), row) for row in rows if not self.is_blocked(row)]
        return sorted(weighted, key=lambda item: (not self.is_subscribed(item[1]), -item[0]))


def validate_due(value):
    if value is None:
        return None
    if not isinstance(value, str) or not DATE_PATTERN.fullmatch(value):
        raise ValueError("srDue must be a YYYY-MM-DD date or null.")
    date.fromisoformat(value)
    return value


def is_archived(row):
    archived = row.get("archived")
    return archived if isinstance(archived, bool) else (row.get("viewCount") or 0) >= 5


def validated_candidate(row, targets):
    entertainment = row.get("feed") == "entertainment"
    if entertainment and "word" in row:
        word_key(row["word"])
    if entertainment and "wordAt" in row and "word" not in row:
        raise ValueError("wordAt requires a word.")
    key = None if entertainment else word_key(row.get("word"))
    if not entertainment and key not in targets:
        raise ValueError(f"Missing target for: {row['word']}")
    url = canonical_url(row.get("url"))
    if (entertainment or urlsplit(url).hostname == "www.tiktok.com") and (
        row.get("evidence") not in ("audio", "captions") or
        (not entertainment and row.get("meaningConfirmed") is not True) or row.get("playbackConfirmed") is not True
    ):
        raise ValueError(f"Missing verified speech, meaning or playback for {url}.")
    duration = row.get("durationSeconds")
    timestamp = row.get("wordAt")
    if type(duration) not in (int, float) or not math.isfinite(duration) or not 0 < duration <= 180:
        raise ValueError(f"Invalid duration for {url}.")
    if "word" in row and (type(timestamp) not in (int, float) or not math.isfinite(timestamp) or not 0 <= timestamp < duration):
        raise ValueError(f"Invalid spoken timestamp for {url}.")
    for field in ("title", "channel"):
        if not isinstance(row.get(field), str) or not row[field].strip():
            raise ValueError(f"Missing {field} for {url}.")
    hint = {}
    if "word" in row:
        hint = {"word": (row["word"] if entertainment else targets[key]["word"]).strip(),
                "wordAt": timestamp}
    return key, {
        "url": url,
        "title": row["title"].strip(),
        "channel": row["channel"].strip(),
        **hint,
        "viewCount": 0,
        "lastViewedAt": None,
        "archived": False,
        "durationSeconds": duration,
        "plots": plot_tags(row),
    }


def vocabulary_id(data):
    if isinstance(data, dict):
        return next((f["id"] for f in data["feedList"] if f["name"] == "vocab"), None)
    return 2


def in_vocabulary(row, vocab_id):
    return "feedCategory" not in row or vocab_id in row["feedCategory"]


def merge(catalog, request, vocab_id=2):
    raw_targets = request.get("targets", [])
    raw_videos = request.get("videos", [])
    if not isinstance(raw_targets, list) or not all(isinstance(row, dict) for row in raw_targets):
        raise ValueError("targets must be an array of objects.")
    if not isinstance(raw_videos, list) or not all(isinstance(row, dict) for row in raw_videos):
        raise ValueError("videos must be an array of objects.")

    targets = {}
    for target in raw_targets:
        key = word_key(target.get("word"))
        if key in targets:
            raise ValueError(f"Duplicate target: {target['word']}")
        if "srDue" in target:
            validate_due(target["srDue"])
        targets[key] = target

    candidates = [validated_candidate(row, targets) for row in raw_videos]
    candidates.sort(key=lambda item: item[1]["durationSeconds"] >= 60)
    known = {video_key(row["url"]) for row in catalog}
    counts = {}
    dates = {}
    schedule_updates = 0

    for row in catalog:
        if not in_vocabulary(row, vocab_id):
            continue
        word = row.get("word")
        if not isinstance(word, str) or not word.strip():
            continue
        key = word_key(word)
        target = targets.get(key)
        if not raw_targets and target is None:
            target = targets.setdefault(key, {"word": word})
        if target is None:
            continue
        if "srDue" in target and ("srDue" not in row or row["srDue"] != target["srDue"]):
            row["srDue"] = target["srDue"]
            schedule_updates += 1
        if is_archived(row):
            continue
        counts.setdefault(key, set()).add(video_key(row["url"]))
        try:
            due = validate_due(row.get("srDue"))
        except ValueError:
            continue
        if due and (key not in dates or due < dates[key]):
            dates[key] = due

    added = []
    skipped = []
    for key, candidate in candidates:
        url = candidate["url"]
        identity = video_key(url)
        if identity in known:
            skipped.append(url)
            continue
        target = targets[key] if key else {}
        if "srDue" in target:
            candidate["srDue"] = target["srDue"]
        elif key in dates:
            candidate["srDue"] = dates[key]
        catalog.append(candidate)
        known.add(identity)
        counts.setdefault(key, set()).add(identity)
        added.append(candidate)

    coverage = []
    for key, target in targets.items():
        active_ids = counts.get(key, ())
        active = Counter(host for host, _ in active_ids)
        by_platform = {
            platform: {"active": active[host], "missing": max(0, minimum - active[host])}
            for platform, (host, minimum) in PLATFORM_TARGETS.items()
        }
        coverage.append({
            "word": target["word"],
            "active": len(active_ids),
            "missing": sum(row["missing"] for row in by_platform.values()),
            "byPlatform": by_platform,
        })
    return {
        "coverage": coverage,
        "added": added,
        "addedUnder60Seconds": sum(row["durationSeconds"] < 60 for row in added),
        "skippedDuplicateUrls": skipped,
        "scheduleUpdates": schedule_updates,
    }


def assign_feeds(data, rows, entertainment):
    if isinstance(data, list):
        defaults = Path(__file__).resolve().parents[1] / "src/feeds.json"
        data = {"catalog": rows, "feedList": json.loads(defaults.read_bytes())}
    feeds = data.get("feedList")
    if not isinstance(feeds, list) or not all(isinstance(f, dict) and
            isinstance(f.get("name"), str) and type(f.get("id")) is int for f in feeds):
        raise ValueError("Invalid feedList.")
    ids = {f["name"]: f["id"] for f in feeds}
    if len(set(ids.values())) != len(feeds) or not {"main", "vocab", "entertainment"} <= ids.keys():
        raise ValueError("Expected distinct main, vocab and entertainment feeds.")
    for row in rows:
        if "feedCategory" not in row:
            word = row.get("word")
            child = "vocab" if isinstance(word, str) and word.strip() and row["url"] not in entertainment else "entertainment"
            row["feedCategory"] = [ids["main"], ids[child]]
    return data


def save_if_unchanged(path, original, catalog):
    mode = path.stat().st_mode & 0o777
    staged = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as output:
            staged = Path(output.name)
            json.dump(catalog, output, ensure_ascii=False, indent=2)
            output.write("\n")
        staged.chmod(mode)
        if path.read_bytes() != original:
            raise ValueError("Catalog changed during preparation. Re-read it and review the merge.")
        staged.replace(path)
    finally:
        if staged:
            staged.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog", required=True, type=Path, help="Path to the working catalog.")
    parser.add_argument("--apply", action="store_true", help="Write the merge after validating it.")
    args = parser.parse_args()
    try:
        path = args.catalog.resolve()
        original = path.read_bytes()
        data = json.loads(original)
        catalog = data.get("catalog") if isinstance(data, dict) else data
        request = json.load(sys.stdin)
        if not isinstance(catalog, list) or not all(isinstance(row, dict) for row in catalog):
            raise ValueError("Catalog must be an array of objects.")
        if not isinstance(request, dict):
            raise ValueError("Input must be a JSON object.")
        result = merge(catalog, request, vocabulary_id(data))
        changed = bool(result["added"] or result["scheduleUpdates"])
        entertainment = {canonical_url(row["url"]) for row in request.get("videos", [])
                         if row.get("feed") == "entertainment"}
        if result["added"] and (isinstance(data, dict) or request.get("useFeeds") is True or entertainment):
            added_urls = {row["url"] for row in result["added"]}
            data = assign_feeds(data, catalog, entertainment & added_urls)
        if args.apply and changed:
            save_if_unchanged(path, original, data)
        print(json.dumps({"written": args.apply and changed, **result}, ensure_ascii=False, indent=2))
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
