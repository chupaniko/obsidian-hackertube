import assert from "node:assert/strict";
import test from "node:test";
import { applyReaction, parseReactions, plotsFor, rankingPreferences, reactionInfo } from "../src/reactions.js";
import { createRotation } from "../src/rotation.js";

const youtube = { url: "https://www.youtube.com/shorts/abcdefghijk", title: "Surfing and Wipeout | News", channel: "@Scout", viewCount: 0 };
const tiktok = { url: "https://www.tiktok.com/@Scout/video/7391894349702843654", title: "A good day", plots: [" Surfing ", "surfing"], channel: "Scout Outdoors", viewCount: 0 };

test("repeat likes change shared topic weights across platforms, edited dislikes replace one contribution", () => {
  let state = parseReactions();
  applyReaction(state, youtube, "like");
  state = parseReactions(JSON.stringify(state));
  applyReaction(state, youtube, "like");
  assert.equal(reactionInfo(state, youtube).likes, 2);
  assert.deepEqual(plotsFor(youtube), ["surfing", "wipeout"]);
  assert.equal(rankingPreferences(state).score(tiktok), 2);
  applyReaction(state, tiktok, "dislike", ["surfing", "wipeout"]);
  assert.equal(rankingPreferences(state).score(youtube), 2);
  applyReaction(state, tiktok, "dislike", ["WIPEOUT"]);
  applyReaction(state, tiktok, "dislike", ["wipeout"]);
  assert.deepEqual({...state.dislikedPlots}, {wipeout: 1});
  assert.equal(rankingPreferences(state).score(tiktok), 2);
  assert.deepEqual(reactionInfo(state, tiktok).dislikePlots, ["wipeout"]);
});

test("a platform block applies in the same rotation and survives JSON round-trip", () => {
  const state = parseReactions();
  const neutral = { ...youtube, url: "https://www.youtube.com/shorts/00000000000", title: "Neutral" };
  const rotation = createRotation([neutral, tiktok, youtube], undefined, undefined, { seed: 0 });
  assert.equal(rotation.peek(), tiktok);
  applyReaction(state, youtube, "like");
  rotation.setPreferences(rankingPreferences(state));
  assert.equal(rotation.peek(), youtube);
  applyReaction(state, youtube, "block");
  rotation.setPreferences(rankingPreferences(parseReactions(JSON.stringify(state))));
  assert.equal(rotation.peek(), tiktok);
  assert.equal(rotation.isAvailable(neutral), false);
  assert.equal(rotation.isBlocked(tiktok), false);
  applyReaction(state, tiktok, "block");
  rotation.setPreferences(rankingPreferences(state));
  assert.equal(rotation.peek(), undefined);
});

test("hand-edited JSON preserves extra keys and literal plot names", () => {
  const state = parseReactions('{"memo":"ok","likedPlots":{"__proto__":2}}');
  applyReaction(state, tiktok, "like", ["__proto__", "constructor"]);
  assert.equal(state.memo, "ok");
  assert.equal(state.likedPlots["__proto__"], 3);
  assert.equal(rankingPreferences(state).score(tiktok), 4);
  assert.throws(() => parseReactions('{"likedPlots":{"surfing":"2"}}'));
  assert.throws(() => parseReactions('{"likes":null}'));
});

test("Subscribe persists one reference per platform channel and can be undone", () => {
  let state = parseReactions();
  const sameChannel = { ...youtube, url: "https://www.youtube.com/shorts/00000000000", channel: "scout" };
  applyReaction(state, youtube, "subscribe");
  applyReaction(state, sameChannel, "subscribe");
  state = parseReactions(JSON.stringify(state));
  assert.deepEqual({ ...state.subscribedChannels }, { "youtube:scout": youtube.url });
  assert.equal(reactionInfo(state, sameChannel).subscribed, true);
  assert.equal(reactionInfo(state, tiktok).subscribed, false);
  applyReaction(state, sameChannel, "unsubscribe");
  assert.equal(reactionInfo(state, youtube).subscribed, false);
  applyReaction(state, tiktok, "subscribe");
  applyReaction(state, tiktok, "block");
  applyReaction(state, tiktok, "subscribe");
  assert.equal(reactionInfo(state, tiktok).subscribed, false);
  assert.deepEqual({ ...state.subscribedChannels }, {});
  assert.deepEqual(state.blockedChannels, ["tiktok:scout"]);
});

test("Like cycles 9 → 10 → 0 → 1 across JSON restores and removes only its own plot weight", () => {
  const cases = [
    [youtube, tiktok],
    [tiktok, youtube],
  ];

  for (const [resetVideo, neighbor] of cases) {
    const stateForVideo = () => {
      let state = parseReactions();
      for (let i = 0; i < 5; i++) applyReaction(state, resetVideo, "like", ["shared", "old-theme"]);
      for (let i = 0; i < 4; i++) applyReaction(state, resetVideo, "like", ["shared", "new-theme"]);
      applyReaction(state, neighbor, "like", ["shared", "neighbor-theme"]);
      return state;
    };
    let state = stateForVideo();
    const resetKey = resetVideo.url.includes("tiktok.com")
      ? `tiktok:${new URL(resetVideo.url).pathname.split("/").at(-1)}`
      : `youtube:${new URL(resetVideo.url).pathname.split("/").at(-1)}`;

    assert.equal(reactionInfo(state, resetVideo).likes, 9);
    assert.equal(state.likedPlots.shared, 10);

    // The user can close Obsidian or reload the plugin between any two clicks.
    state = parseReactions(JSON.stringify(state));
    applyReaction(state, resetVideo, "like", ["shared", "new-theme"]);
    assert.equal(reactionInfo(state, resetVideo).likes, 10);
    assert.equal(state.likedPlots.shared, 11);

    state = parseReactions(JSON.stringify(state));
    applyReaction(state, resetVideo, "like", ["shared", "new-theme"]);
    assert.equal(reactionInfo(state, resetVideo).likes, 0);
    assert.equal(state.likes[resetKey], undefined);
    assert.deepEqual({ ...state.likedPlots }, { shared: 1, "neighbor-theme": 1 });
    assert.equal(reactionInfo(state, neighbor).likes, 1);

    state = parseReactions(JSON.stringify(state));
    applyReaction(state, resetVideo, "like", ["shared", "new-theme"]);
    assert.equal(reactionInfo(state, resetVideo).likes, 1);
    assert.deepEqual({ ...state.likedPlots }, { shared: 2, "neighbor-theme": 1, "new-theme": 1 });
  }
});

test("legacy Like counts display at 10 and reset only their historical contribution", () => {
  const legacy = parseReactions(JSON.stringify({
    likes: {
      "youtube:D2TXokuqjI0": 1,
      "youtube:nsZ_DLJmGmQ": 34,
      "youtube:unrelated": 12,
    },
    likedPlots: {
      tell: 1,
      central: 1,
      asians: 1,
      apart: 35,
      shark: 34,
      recognizes: 34,
      human: 34,
      bff: 34,
      year: 34,
      unrelated: 12,
    },
    dislikedPlots: {},
    dislikes: {},
    customPlots: {},
    blockedChannels: [],
  }));
  const resetVideo = {
    url: "https://www.youtube.com/shorts/nsZ_DLJmGmQ",
    title: "Shark Recognizes Her Human BFF After Over A Year Apart | The Dodo",
    channel: "@TheDodo",
  };
  const neighbor = {
    url: "https://www.youtube.com/shorts/D2TXokuqjI0",
    title: "How to tell central Asians apart",
    channel: "@GeographyNow",
  };

  assert.equal(legacy.likes["youtube:nsZ_DLJmGmQ"], 34, "stored counts above 10 remain intact until clicked");
  assert.equal(legacy.likes["youtube:unrelated"], 12);
  assert.equal(reactionInfo(legacy, resetVideo).likes, 10, "the menu caps only the displayed count");
  assert.equal(legacy.likedPlots.apart, 35);

  let restored = parseReactions(JSON.stringify(legacy));
  applyReaction(restored, resetVideo, "like");
  assert.equal(reactionInfo(restored, resetVideo).likes, 0);
  assert.equal(restored.likes["youtube:nsZ_DLJmGmQ"], undefined);
  assert.equal(restored.likes["youtube:D2TXokuqjI0"], 1);
  assert.equal(restored.likes["youtube:unrelated"], 12);
  assert.deepEqual({ ...restored.likedPlots }, { tell: 1, central: 1, asians: 1, apart: 1, unrelated: 12 });

  restored = parseReactions(JSON.stringify(restored));
  applyReaction(restored, resetVideo, "like");
  assert.equal(reactionInfo(restored, resetVideo).likes, 1);
  assert.equal(restored.likedPlots.apart, 2);
  assert.equal(restored.likes["youtube:D2TXokuqjI0"], 1);
  assert.equal(restored.likes["youtube:unrelated"], 12);
});

test("Like reset removes recorded themes after edits and works when current plots are empty", () => {
  const state = parseReactions();
  const video = { ...youtube, title: "Old title | New title" };
  const neighbor = { ...tiktok, plots: ["shared", "neighbor"] };
  for (let i = 0; i < 9; i++) applyReaction(state, video, "like", ["shared", "old-theme"]);
  applyReaction(state, neighbor, "like");
  applyReaction(state, video, "like", ["shared", "new-theme"]);
  assert.equal(reactionInfo(state, video).likes, 10);
  assert.deepEqual({ ...state.likeContributions["youtube:abcdefghijk"] }, {
    shared: 10,
    "old-theme": 9,
    "new-theme": 1,
  });

  let restored = parseReactions(JSON.stringify(state));
  restored.customPlots["youtube:abcdefghijk"] = [];
  restored = parseReactions(JSON.stringify(restored));
  applyReaction(restored, video, "like");
  assert.equal(reactionInfo(restored, video).likes, 0);
  assert.deepEqual({ ...restored.likedPlots }, { shared: 1, neighbor: 1 });
  assert.equal(restored.likes["tiktok:7391894349702843654"], 1);

  applyReaction(restored, video, "like", ["fresh-theme"]);
  assert.equal(reactionInfo(restored, video).likes, 1);
  assert.deepEqual({ ...restored.likedPlots }, { shared: 1, neighbor: 1, "fresh-theme": 1 });
});
