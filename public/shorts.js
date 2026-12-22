import { passagesOf, passageStream } from "./passages.js";
import { coverOf, hueOf, sizeOf } from "./feed.js";

// Page tints that match the bundled cover art, by tile.
const tints = [140, 188, 222, 42, 22, 8, 85, 275, 205];

// Short passages get larger type. Each line is a paragraph of the book.
export function setPassage(quote, text) {
  quote.dataset.length =
    text.length <= 90 ? "short" : text.length <= 130 ? "medium" : "long";
  quote.replaceChildren(
    ...text.split("\n").map((line) => {
      const p = document.createElement("p");
      p.textContent = line;
      return p;
    }),
  );
}

export function createShorts(box, deps) {
  const { el, icon, mark, load, order, read, share, inProgress } = deps;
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
    node.style.setProperty("--hue", tints[b.tile] ?? hueOf(b));
    const quote = el("blockquote", "");
    setPassage(quote, text);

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
    const save = el("button", "", "shortSave");
    const link = el("button", "", "shortIcon");
    link.innerHTML = icon("share");
    link.setAttribute("aria-label", "이 대목 링크 복사");
    link.onclick = () => share(item);
    const open = el("button", "", "ds-btn ds-btn--primary shortRead");
    open.onclick = () => read(item);
    about.append(coverOf(b, el), book, link, open);
    node.append(save, quote, about);
    const update = () => {
      mark(save, b);
      open.textContent = inProgress(b) ? "이어 읽기" : "읽기";
      open.setAttribute(
        "aria-label",
        inProgress(b) ? "읽던 곳부터 이어 읽기" : "이 대목부터 읽기",
      );
    };
    update();
    return { node, update };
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
    deps.moved(0);
    const books = order();
    if (target) {
      const [bookId, part, at] = target.split("/");
      const book = books.find((b) => b.id === bookId);
      if (book && /^\d+$/.test(part) && +part < book.count) {
        const text = await load(book, +part).catch(() => "");
        if (id !== session) return;
        const found = passagesOf(text).find((p) => p.at === +at);
        if (found) append({ book, part: +part, ...found });
      }
      if (!slides.length) deps.missing();
    }
    next = passageStream(books, load);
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
    deps.moved(current);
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
    update: () => slides.forEach((s) => s.update()),
  };
}
