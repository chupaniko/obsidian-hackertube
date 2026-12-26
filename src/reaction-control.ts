import { LIKE_LIMIT } from "./reactions.js";

export function createReactionControl({ create, video, getReaction, onReaction, refresh, restoreFocus }) {
  const control = create("div", "ht-reaction");
  const toggle = create("button", "ht-reaction-toggle", "Reaction");
  const menu = create("div", "ht-reaction-menu");
  menu.hidden = true;
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", "Reaction");
  toggle.setAttribute("aria-expanded", "false");
  const like = create("button");
  const dislike = create("button", "", "Dislike");
  const subscribe = create("button");
  const block = create("button", "", "Don't recommend channel");
  const message = create("span", "ht-reaction-error");
  message.setAttribute("role", "alert");
  menu.append(like, dislike, subscribe, block, message);

  const dialog = create("dialog", "ht-reaction-dialog");
  const form = create("form");
  const label = create("label");
  const input = create("textarea");
  input.rows = 3;
  label.append("Темы ролика через запятую", input);
  const submit = create("button");
  const cancel = create("button", "", "Отмена");
  cancel.type = "button";
  const error = create("span", "ht-reaction-error");
  error.setAttribute("role", "alert");
  form.append(label, submit, cancel, error);
  dialog.append(form);
  control.append(toggle, menu, dialog);
  let editing;
  let pending = 0;
  let repeatingLike = false;
  let writes = Promise.resolve();

  function closeMenu() {
    menu.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  }

  function update() {
    const { likes, canBlock, subscribed } = getReaction(video);
    like.textContent = likes ? `Like · ${likes}` : "Like";
    like.title = likes >= LIKE_LIMIT ? "Reset likes for this video" : "";
    like.setAttribute("aria-label", like.title ? `${like.textContent}. ${like.title}` : like.textContent);
    like.disabled = pending > 0 && !repeatingLike;
    subscribe.textContent = subscribed ? "Unsubscribe" : "Subscribe";
    subscribe.disabled = !canBlock || pending > 0;
    block.disabled = !canBlock || pending > 0;
    dislike.disabled = submit.disabled = pending > 0;
  }

  async function react(kind: string, plots?: string[]) {
    if (pending && (kind !== "like" || !repeatingLike)) return;
    repeatingLike = kind === "like" && !dialog.open;
    pending++;
    update();
    const fromDialog = dialog.open;
    const report = fromDialog ? error : message;
    report.textContent = "";
    try {
      const write = writes.then(() => onReaction(video, kind, plots));
      writes = write.catch(() => {});
      await write;
      if (dialog.open) dialog.close();
      if (control.isConnected && kind !== "like") {
        closeMenu();
        if (kind === "block") restoreFocus();
        else toggle.focus({ preventScroll: true });
      }
      refresh();
    } catch (issue) {
      report.textContent = issue.message || "Не удалось сохранить реакцию.";
    } finally {
      pending--;
      if (control.isConnected) {
        update();
        if (fromDialog && !dialog.open && !menu.hidden && kind === "like") like.focus({ preventScroll: true });
      }
    }
  }

  function edit(kind, plots) {
    editing = kind;
    dialog.setAttribute("aria-label", kind === "like" ? "Like" : "Dislike");
    submit.textContent = kind === "like" ? "Сохранить Like" : "Сохранить Dislike";
    input.value = plots.join(", ");
    input.setCustomValidity("");
    error.textContent = "";
    dialog.showModal();
    input.focus();
  }

  toggle.addEventListener("click", () => {
    if (!menu.hidden) return closeMenu();
    message.textContent = "";
    update();
    menu.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    like.focus({ preventScroll: true });
  });
  control.addEventListener("keydown", (event) => {
    if (menu.hidden) return;
    // Arrows navigate text and menu controls without scrolling the feed.
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.stopPropagation();
      if (dialog.open) return;
      event.preventDefault();
      const buttons = [like, dislike, subscribe, block].filter(button => !button.disabled);
      const index = buttons.indexOf(event.target);
      const step = event.key === "ArrowDown" ? 1 : -1;
      buttons[(index + step + buttons.length) % buttons.length]?.focus({ preventScroll: true });
    } else if (event.key === "Escape" && !dialog.open) {
      closeMenu();
      toggle.focus({ preventScroll: true });
      event.stopPropagation();
    } else if (event.key === "Tab" && !dialog.open) {
      const document = control.ownerDocument;
      document.defaultView.setTimeout(() => {
        if (!control.contains(document.activeElement)) closeMenu();
      }, 0);
    }
  });
  like.addEventListener("click", () => {
    const { likes, plots } = getReaction(video);
    if (likes >= LIKE_LIMIT || plots.length) react("like");
    else edit("like", plots);
  });
  dislike.addEventListener("click", () => {
    const { dislikePlots, plots } = getReaction(video);
    edit("dislike", dislikePlots ?? plots);
  });
  subscribe.addEventListener("click", () => react(getReaction(video).subscribed ? "unsubscribe" : "subscribe"));
  block.addEventListener("click", () => react("block"));
  cancel.addEventListener("click", () => dialog.close());
  input.addEventListener("input", () => input.setCustomValidity(""));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const plots = input.value.split(/[,\n]/).map(value => value.trim()).filter(Boolean);
    if (!plots.length) {
      input.setCustomValidity("Укажи хотя бы одну тему.");
      input.reportValidity();
      return;
    }
    react(editing, plots);
  });

  return {
    control,
    update,
    close() {
      if (dialog.open) dialog.close();
      closeMenu();
    },
  };
}
