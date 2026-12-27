#!/usr/bin/env python3
"""Collect TikTok post URLs, review the local queue, and export verified clips."""
import argparse
from collections import Counter
import json
import math
import os
from pathlib import Path
import sqlite3
import sys

from update_catalog import (in_vocabulary, vocabulary_id, ReactionPreferences, canonical_url, is_archived, plot_tags,
                            validated_candidate, video_key, word_key)


DEFAULT_DB = Path.home() / ".codex/hackertube/tiktok-suggestions.sqlite"
VAULT_FILE = Path(__file__).resolve().parents[1] / ".vault-path"
VAULT_ROOT = os.environ.get("OBSIDIAN_VAULT") or (
    VAULT_FILE.read_text().strip() if VAULT_FILE.is_file() else "."
)
VAULT_RESOURCES = Path(VAULT_ROOT).expanduser() / "resources/hackertube"
EVIDENCE_FIELDS = ("evidence", "meaningConfirmed", "playbackConfirmed", "wordAt", "durationSeconds")


def store_batch(db, rows):
    if not isinstance(rows, list):
        raise ValueError("Input must be a JSON array.")
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Each suggestion must be an object.")
        url = canonical_url(row.get("url"))
        host, post_id = video_key(url)
        if host != "www.tiktok.com":
            raise ValueError(f"Expected a TikTok video: {url}")
        key = word_key(row.get("word"))
        previous = db.execute("SELECT data FROM suggestions WHERE id = ?", (post_id,)).fetchone()
        previous = json.loads(previous[0]) if previous else {}
        if previous and word_key(previous["word"]) != key:
            # One post keeps its original vocabulary assignment on rediscovery.
            continue
        candidate = {**previous, "url": previous.get("url", url), "word": row["word"].strip()}
        for field in ("title", "channel", "note"):
            if field in row:
                if not isinstance(row[field], str):
                    raise ValueError(f"{field} must be text for {url}.")
                candidate[field] = row[field].strip()
        candidate["plots"] = plot_tags({**candidate, "plots": row.get("plots", previous.get("plots"))})
        candidate.update({field: row[field] for field in EVIDENCE_FIELDS if field in row})

        if "evidence" in candidate and candidate["evidence"] not in ("audio", "captions"):
            raise ValueError(f"evidence must be audio or captions for {url}.")
        for field in ("meaningConfirmed", "playbackConfirmed"):
            if field in candidate and type(candidate[field]) is not bool:
                raise ValueError(f"{field} must be a boolean for {url}.")
        for field in ("durationSeconds", "wordAt"):
            if field in candidate:
                value = candidate[field]
                if type(value) not in (float, int) or not math.isfinite(value) or value < 0:
                    raise ValueError(f"Invalid {field} for {url}.")
        duration = candidate.get("durationSeconds")
        if duration is not None and (duration == 0 or candidate.get("wordAt", 0) >= duration):
            raise ValueError(f"Invalid duration or spoken timestamp for {url}.")
        if row.get("rejected") is True:
            if not candidate.get("note"):
                raise ValueError(f"A rejected candidate needs a reason: {url}")
            candidate["status"] = "rejected"
        elif not previous or previous["status"] != "rejected" or any(field in row for field in EVIDENCE_FIELDS):
            candidate["status"] = "pending"
            if (candidate.get("evidence") and candidate.get("meaningConfirmed") and candidate.get("playbackConfirmed")
                    and "wordAt" in candidate and duration is not None and duration <= 180
                    and candidate.get("title") and candidate.get("channel")):
                validated_candidate(candidate, {key: {"word": candidate["word"]}})
                candidate["status"] = "verified"
        db.execute(
            "INSERT INTO suggestions(id, data) VALUES (?, ?) "
            "ON CONFLICT(id) DO UPDATE SET data = excluded.data",
            (post_id, json.dumps(candidate, ensure_ascii=False)),
        )


def curator_request(ranked, catalog, prefs):
    vocab_id = vocabulary_id(catalog)
    if isinstance(catalog, dict):
        catalog = catalog.get("catalog")
    if not isinstance(catalog, list) or not all(isinstance(row, dict) for row in catalog):
        raise ValueError("Catalog must be an array of objects.")
    known = {video_key(row["url"]) for row in catalog}
    counts = Counter(word_key(row["word"]) for row in catalog if row.get("word") and in_vocabulary(row, vocab_id) and not is_archived(row))
    verified = [(score, row) for score, row in ranked
                if row["status"] == "verified" and video_key(row["url"]) not in known]
    verified.sort(key=lambda item: (counts[word_key(item[1]["word"])], item[1]["durationSeconds"] >= 60,
                                    not prefs.is_subscribed(item[1]), -item[0], item[1]["url"]))
    videos = [{field: row[field] for field in ("url", "word", "title", "channel", "plots", *EVIDENCE_FIELDS)}
              for _, row in verified]
    targets = {word_key(row["word"]): {"word": row["word"]} for row in videos}
    return {"targets": list(targets.values()), "videos": videos}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=DEFAULT_DB)
    actions = parser.add_subparsers(dest="action", required=True)
    collect = actions.add_parser("ingest", help="Merge a JSON array of discovered or reviewed posts.")
    collect.add_argument("input", nargs="?", type=Path, help="Read from stdin if omitted.")
    show = actions.add_parser("list", help="Write the suggestions and their review state as JSON.")
    show.add_argument("--status", choices=("pending", "verified", "rejected"))
    show.add_argument("--reactions", type=Path, help="Defaults to reactions.json in the working vault.")
    export = actions.add_parser("export", help="Write a curator request for verified, uncatalogued clips.")
    export.add_argument("--catalog", type=Path, required=True)
    export.add_argument("--reactions", type=Path, help="Defaults to reactions.json next to the catalog.")
    args = parser.parse_args()
    try:
        args.db.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(args.db) as db:
            db.execute("CREATE TABLE IF NOT EXISTS suggestions (id TEXT PRIMARY KEY, data TEXT NOT NULL)")
            if args.action == "ingest":
                data = json.loads(args.input.read_bytes()) if args.input else json.load(sys.stdin)
                db.execute("BEGIN IMMEDIATE")
                store_batch(db, data)
            rows = [json.loads(data) for data, in db.execute("SELECT data FROM suggestions ORDER BY rowid")]
        if args.action == "export":
            prefs = ReactionPreferences.read(args.catalog.parent, args.reactions)
            ranked = prefs.rank(rows)
            result = curator_request(ranked, json.loads(args.catalog.read_bytes()), prefs)
        elif args.action == "list":
            prefs = ReactionPreferences.read(VAULT_RESOURCES, args.reactions)
            ranked = prefs.rank(rows)
            result = [row for _, row in ranked if args.status is None or row["status"] == args.status]
        else:
            result = dict(Counter(row["status"] for row in rows))
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (ValueError, OSError, KeyError, sqlite3.Error) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
