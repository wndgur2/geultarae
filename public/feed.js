export const pages = {
  home: "홈",
  new: "최신 글",
  history: "읽은 기록",
  library: "저장함",
};
export function view() {
  const key = location.hash.slice(1);
  return Object.hasOwn(pages, key) ? key : "home";
}
export const sizeOf = (b) => b.chars || b.text?.length || 0;
export const intro = (b) =>
  (b.text || b.excerpt || b.description || "").replace(/\s+/g, " ").trim();
export function feedItem(b, { el, openBook, mark, ls, clearHistory }) {
  const group = el("div", "", "entry"),
    read = el("button", "", "card");
  const thumb = el("span", "", "visual");
  const hue = Array.from(b.author).reduce(
    (h, ch) => (h * 31 + ch.codePointAt(0)) % 360,
    0,
  );
  if (b.tile !== undefined) {
    thumb.classList.add("scene");
    thumb.style.backgroundPosition =
      (b.tile % 3) * 50 + "% " + Math.floor(b.tile / 3) * 50 + "%";
  } else if (b.image) {
    const image = new Image();
    image.alt = "";
    image.loading = "lazy";
    image.src = "/data/" + b.id + "/cover.jpg";
    thumb.append(image);
  } else {
    thumb.classList.add("typographic");
    thumb.style.setProperty("--hue", hue);
    const text = intro(b).split(/(?<=[.!?。])\s/)[0] || b.title;
    thumb.append(
      el("span", text.length > 54 ? text.slice(0, 53) + "…" : text, "line"),
    );
  }
  const mins = Math.max(1, Math.ceil(sizeOf(b) / 500));
  const duration = el("span", mins + "분", "duration");
  duration.title = "예상 읽기 시간 · 분당 500자 기준";
  thumb.append(duration);
  const description = el("span", "", "story");
  description.append(el("strong", b.title), el("span", intro(b), "excerpt"));
  const author = el("span", "", "byline");
  const portrait = el("span", Array.from(b.author)[0], "avatar");
  portrait.style.setProperty("--hue", hue);
  portrait.ariaHidden = "true";
  author.append(
    portrait,
    el("span", b.author, "name"),
    el("span", b.genre, "category"),
  );
  if (ls[b.id]) {
    const [part, offset] = JSON.parse(ls[b.id]);
    const fraction = (part + offset) / b.count;
    if (fraction > 0) {
      const indicator = el("span", "", "position");
      indicator.style.width = fraction * 100 + "%";
      thumb.append(indicator);
      author.append(el("span", "이어 읽기", "continue"));
    }
  }
  description.append(author);
  read.append(thumb, description);
  read.onclick = () => openBook(b);
  const save = el("button", "", "bookmark");
  mark(save, b);
  group.append(read, save);
  if (view() === "history") {
    const clear = el("button", "기록 삭제", "remove");
    clear.onclick = () => clearHistory(b);
    group.append(clear);
  }
  return group;
}
