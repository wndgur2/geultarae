export const pages = {
  home: "홈",
  shorts: "쇼츠",
  new: "최신 글",
  history: "읽은 기록",
  following: "구독",
  library: "저장함",
};
export function view() {
  const key = location.hash.slice(1);
  if (key.startsWith("author/")) return "author";
  if (key.startsWith("shorts/")) return "shorts";
  return Object.hasOwn(pages, key) ? key : "home";
}
export const sizeOf = (b) => b.chars || b.text?.length || 0;
export const intro = (b) =>
  (b.text || b.excerpt || b.description || "").replace(/\s+/g, " ").trim();
export const hueOf = (b) =>
  Array.from(b.author).reduce((h, ch) => (h * 31 + ch.codePointAt(0)) % 360, 0);
// Fast to scan: exact up to 9,999, then like 1.2만.
export const countOf = (n) =>
  n < 10000
    ? n.toLocaleString("ko")
    : (Math.floor(n / 1000) / 10).toLocaleString("ko") + "만";
export function coverOf(b, el) {
  const thumb = el("span", "", "visual");
  if (b.tile !== undefined) {
    thumb.classList.add("scene", b.id);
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
    thumb.style.setProperty("--hue", hueOf(b));
  }
  if (!b.image) {
    const label = el("span", "", "coverType");
    label.ariaHidden = "true";
    label.append(
      el("span", b.title, "coverTitle"),
      el("span", b.author, "coverAuthor"),
    );
    thumb.append(label);
  }
  return thumb;
}
export function feedItem(
  b,
  { el, openBook, mark, ls, clearHistory, reason, views },
) {
  const group = el("div", "", "entry"),
    read = el("button", "", "card");
  const thumb = coverOf(b, el);
  const mins = Math.max(1, Math.ceil(sizeOf(b) / 500));
  const duration = el("span", mins + "분", "duration");
  duration.title = "예상 읽기 시간 · 분당 500자 기준";

  const description = el("span", "", "story");
  description.append(el("strong", b.title));
  const author = el("span", "", "byline");
  const link = el("a", b.author, "name");
  link.href = "#author/" + b.authorId;
  link.setAttribute("aria-label", b.author + " 작가 프로필");
  author.append(link, el("span", b.genre, "category"), duration);
  // A small number says little about a book.
  if (views >= 100) {
    const count = el("span", "조회 " + countOf(views), "views");
    count.title = "책을 연 독자 수 · 같은 독자는 하루에 한 번만 셉니다";
    author.append(count);
  }
  if (ls[b.id]) {
    const [part, offset, state] = JSON.parse(ls[b.id]);
    const fraction = (part + offset) / b.count;
    if (state === 2 && fraction === 0) duration.textContent = "완독";
    if (fraction > 0) {
      const indicator = el("span", "", "position");
      indicator.style.width = fraction * 100 + "%";
      thumb.append(indicator);
      duration.textContent = "이어 읽기";
      duration.classList.add("continue");
    }
  }

  read.append(thumb, description);
  read.onclick = () => openBook(b, false, null, thumb);
  const save = el("button", "", "bookmark");
  mark(save, b);
  const excerpt = el("span", intro(b), "excerpt");
  excerpt.onclick = read.onclick;
  group.append(read, author);
  if (reason) group.append(el("span", reason, "reason"));
  group.append(excerpt, save);
  if (view() === "history") {
    const clear = el("button", "기록 삭제", "remove");
    clear.onclick = () => clearHistory(b);
    group.append(clear);
  }
  return group;
}
