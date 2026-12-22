import { passagesOf, passageStream } from "./passages.js";
import { coverOf, hueOf, sizeOf } from "./feed.js";

export function createShorts(box, deps) {
  const { el, icon, mark, load, order, read, share, inProgress } = deps;
  const reactions = new Map();
  let next,
    slides = [],
    current = 0,
    height = 0,
    filling = false,
    session = 0,
    aim = null,
    settling,
    opened;

  function slide(item) {
    const { book: b, text } = item;
    const node = el("section", "", "short");
    node.setAttribute("aria-label", b.title + "의 한 대목");
    node.style.setProperty("--hue", hueOf(b));
    const quote = el("blockquote", text);

    const about = el("div", "", "shortAbout");
    const author = el("a", b.author, "name");
    author.href = "#author/" + b.authorId;
    author.setAttribute("aria-label", b.author + " 작가 프로필");
    const byline = el("span", "", "byline");
    byline.append(
      author,
      el("span", b.genre, "category"),
      el("span", Math.max(1, Math.ceil(sizeOf(b) / 500)) + "분", "duration"),
    );
    const book = el("div", "", "shortBook");
    book.append(el("strong", b.title), byline);
    const save = el("button", "", "shortIcon");
    const link = el("button", "", "shortIcon");
    link.innerHTML = icon("share");
    link.setAttribute("aria-label", "이 대목 링크 복사");
    link.onclick = () => share(item);
    const open = el("button", "", "ds-btn ds-btn--primary shortRead");
    open.onclick = () => read(item);
    about.append(coverOf(b, el), book, open);

    const like = el("button", "", "shortIcon shortLike");
    like.onclick = () => toggleLike(item);
    const talk = el("button", "", "shortIcon");
    talk.onclick = () => deps.comments(item);
    const actions = el("div", "", "shortActions");
    actions.append(like, talk, link, save);
    node.append(quote, about, actions);
    const update = () => {
      const { liked, likes, comments } = item.reaction;
      like.innerHTML = icon("heart", liked);
      like.append(el("span", likes || ""));
      like.setAttribute("aria-label", "좋아요 " + likes + "개");
      like.setAttribute("aria-pressed", liked);
      talk.innerHTML = icon("comment");
      talk.append(el("span", comments || ""));
      talk.setAttribute("aria-label", "댓글 " + comments + "개");
      mark(save, b);
      open.textContent = inProgress(b) ? "이어 읽기" : "읽기";
      open.setAttribute(
        "aria-label",
        inProgress(b) ? "읽던 곳부터 이어 읽기" : "이 대목부터 읽기",
      );
    };
    item.update = update;
    react(item);
    return { node, update, item };
  }
  // Reading still works when reactions cannot be loaded.
  async function loadReactions(book) {
    const rows = await deps.reactions(book).catch(() => []);
    reactions.set(book.id, rows);
    return rows;
  }
  function react(item) {
    item.reaction = {
      likes: 0,
      comments: 0,
      liked: false,
      ...reactions
        .get(item.book.id)
        ?.find((r) => r.part === item.part && r.at === item.at),
    };
    item.update();
  }
  async function toggleLike(item, on = !item.reaction.liked) {
    if (item.liking || !deps.signedIn(() => toggleLike(item, true))) return;
    const before = item.reaction;
    if (before.liked === on) return;
    item.liking = true;
    item.reaction = {
      ...before,
      liked: on,
      likes: before.likes + (on ? 1 : -1),
    };
    item.update();
    try {
      const { likes } = await deps.like(item, on);
      item.reaction = { ...item.reaction, likes };
    } catch (e) {
      item.reaction = before;
      deps.failed(e);
    } finally {
      item.liking = false;
      item.update();
    }
  }
  function append(item) {
    const s = slide(item);
    slides.push(s);
    box.append(s.node);
  }
  function message(text, label, action) {
    const node = el("div", "", "short shortMessage");
    node.append(el("p", text));
    if (label) {
      const btn = el("button", label, "ds-btn ds-btn--secondary");
      btn.onclick = action;
      node.append(btn);
    }
    box.append(node);
    return node;
  }
  // Stay a few passages ahead of the reader.
  async function fill() {
    if (filling || !next) return;
    filling = true;
    const id = session;
    try {
      while (slides.length < current + 4) {
        const item = await next();
        if (id !== session) return;
        if (!item) {
          next = null;
          message(
            slides.length
              ? "준비한 대목을 모두 봤어요."
              : "아직 보여 줄 대목이 없어요.",
            slides.length ? "처음부터 다시 보기" : "",
            () => start(),
          );
          break;
        }
        append(item);
      }
    } catch {
      if (id !== session) return;
      const pending = next;
      next = null;
      const failure = message(
        "다음 대목을 불러오지 못했어요.",
        "다시 시도",
        () => {
          failure.remove();
          next = pending;
          fill();
        },
      );
    } finally {
      if (id === session) filling = false;
    }
  }
  async function start(target) {
    const id = ++session;
    filling = false;
    next = null;
    slides = [];
    current = 0;
    box.replaceChildren();
    box.scrollTop = 0;
    const books = order();
    if (target) {
      const [bookId, part, at] = target.split("/");
      const book = books.find((b) => b.id === bookId);
      if (book && /^\d+$/.test(part) && +part < book.count) {
        const [text] = await Promise.all([
          load(book, +part).catch(() => ""),
          loadReactions(book),
        ]);
        if (id !== session) return;
        const found = passagesOf(text).find((p) => p.at === +at);
        if (found) append({ book, part: +part, ...found });
      }
      if (!slides.length) deps.missing();
    }
    next = passageStream(books, load, Math.random, loadReactions);
    fill();
  }
  // Repeated key presses count from the target, not from a half-finished scroll.
  function settle() {
    clearTimeout(settling);
    settling = setTimeout(() => (aim = null), 150);
  }
  function go(step) {
    const target = Math.max(
      0,
      Math.min(box.children.length - 1, (aim ?? current) + step),
    );
    aim = target;
    settle();
    box.children[target]?.scrollIntoView({
      block: "start",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  }
  box.onscroll = () => {
    // Ignore scrolling caused by a size change. The observer restores it.
    if (!height || box.clientHeight !== height) return;
    current = Math.round(box.scrollTop / height);
    settle();
    fill();
  };
  // Hiding the feed resets its scroll position, so restore the current passage.
  new ResizeObserver(() => {
    height = box.clientHeight;
    if (!height) return;
    current = aim ?? current;
    box.scrollTop = current * height;
  }).observe(box);
  return {
    go,
    show(target) {
      if (target ? target !== opened : !session) start(target);
      opened = target || opened;
    },
    // Which passages are liked depends on the account.
    async reload() {
      const books = new Map(
        slides.map(({ item }) => [item.book.id, item.book]),
      );
      await Promise.all([...books.values()].map(loadReactions));
      for (const { item } of slides) if (!item.liking) react(item);
    },
    update: () => slides.forEach((s) => s.update()),
  };
}
