import { bookMotion } from "./motion.js";
import { buildIndex, rank, homeFeed } from "./recommend.js";
import { isBlank, pictureOf, shuffle } from "./passages.js";
import { createShorts } from "./shorts.js";
import { feedItem, view, pages as headings, intro } from "./feed.js";
import { originals } from "./originals.js";
const $ = (s) => document.querySelector(s),
  el = (tag, t, c) =>
    Object.assign(document.createElement(tag), {
      textContent: t,
      className: c || "",
    });
const paths = {
  follow:
    "M15 21v-2a6 6 0 0 0-12 0v2 M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M19 7v8 M15 11h8",
  plus: "M12 4v16M4 12h16",
  home: "M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z",
  history: "M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2",
  spark:
    "M12 2c1 7 3 9 10 10-7 1-9 3-10 10-1-7-3-9-10-10 7-1 9-3 10-10Z M20 2v5 M17.5 4.5h5",

  shorts: "M4 7.5h16v9H4z M7 3.5h10 M7 20.5h10",
  share:
    "M12 15V4 M7.5 8.5 12 4l4.5 4.5 M5 13.5V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4.5",
  more: "M12 5.5v.01 M12 12v.01 M12 18.5v.01",
  back: "M20 12H4 M10 6l-6 6 6 6",
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  search: "M21 21l-5-5 M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
  pen: "M14 5l5 5M3 21l5-1L21 7q2-2-4-5L4 15z",
  save: "M5 3h14v18l-7-5-7 5z",
  read: "M12 6q-5-3-10-1v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15",
  upload: "M12 16V3m-6 6 6-6 6 6M3 16v5h18v-5",
};
const icon = (k, on = false) =>
  '<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="' +
  (on ? "currentColor" : "none") +
  '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  paths[k] +
  '"/></svg>';
document
  .querySelectorAll("i")
  .forEach((i) => (i.innerHTML = icon(i.dataset.icon)));
let ls = localStorage,
  following = new Set(JSON.parse(ls.following || "[]")),
  saved = new Set(JSON.parse(ls.saved || "[]")),
  me = { name: "" },
  limit = 36,
  editing = null,
  opening = 0;
const note = (t) => window.ds.toast(t);
const genres = ["전체", "소설", "에세이", "인문", "자기계발", "여행", "기타"],
  search = $("#search input"),
  reader = $("#reader"),
  editor = $("#editor"),
  form = $("form"),
  article = $("article"),
  toc = $("#toc");
let books = [],
  views = {},
  genre = "전체",
  current,
  part,
  page,
  pages,
  token = 0,
  activityTimer;
async function api(path, data, format) {
  const res = await fetch(
    "/api/" + path,
    data
      ? {
          method: "POST",
          keepalive: path === "sync",
          headers: {
            "X-Yeobaek": "1",
            "X-Account": me.name,
            "X-Format": format || "",
          },
          body: format ? data : JSON.stringify(data),
        }
      : {},
  );
  const val = await res.json();
  if (!res.ok) throw Error(val.error);
  return val;
}
const active = () =>
  me.name &&
  current &&
  api("activity", { id: current.id }).catch(() =>
    note("활동 기록을 저장하지 못했어요."),
  );
let queue = Promise.resolve();
function sync(id) {
  if (!me.name) return;
  const data = { id, saved: saved.has(id), pos: JSON.parse(ls[id] || "null") };
  queue = queue
    .then(() => api("sync", data))
    .catch(() =>
      note(
        "저장한 글과 읽은 기록을 동기화하지 못했어요. 로그인 상태를 확인하세요.",
      ),
    );
}
function mark(btn, b) {
  btn.innerHTML = icon("save", saved.has(b.id));
  btn.setAttribute("aria-label", saved.has(b.id) ? "저장 취소" : "나중에 읽기");
  btn.setAttribute("aria-pressed", saved.has(b.id));
  btn.onclick = () => {
    if (saved.has(b.id)) saved.delete(b.id);
    else saved.add(b.id);
    ls.saved = JSON.stringify([...saved]);
    if (!ls[b.id]) ls["time" + b.id] = Date.now();
    sync(b.id);
    mark(btn, b);
    render();
    if (!reader.open)
      note(saved.has(b.id) ? "저장함에 담았어요." : "저장을 취소했어요.");
  };
}
let readingOrder = [];
function clearHistory(b) {
  dialog(
    "읽은 기록 삭제",
    el(
      "p",
      "《" + b.title + "》의 읽던 위치를 지울까요? 저장 여부는 바뀌지 않아요.",
    ),
    button("취소", () => panel.close()),
    button(
      "삭제",
      () => {
        delete ls[b.id];
        delete ls["time" + b.id];
        if (saved.has(b.id)) ls["time" + b.id] = Date.now();
        sync(b.id);
        panel.close();
        render();
      },
      "danger",
    ),
  );
}
const introductions = {
  s0: "숲에 녹음기를 들고 갑니다. 돌아와서야 들리는 소리와 가족의 기억을 씁니다.",
  s1: "사라지는 장소에서 마지막까지 남아 있는 사람들에 관한 소설을 씁니다.",
  s2: "동네에서 만난 질문들을 종이에 그립니다. 사람들이 함께 일할 때 생기는 모양에 관심이 많습니다.",
  s3: "이웃에게 빌린 물건과 돌려주러 가는 길에 나눈 이야기를 기록합니다.",
  s4: "아주 먼 미래에도 누군가의 안부가 궁금할 사람들을 상상합니다. 우주와 가족에 관한 소설을 씁니다.",
  s5: "시작은 거창하고 끝은 흐지부지했던 일들을 모읍니다. 그중 두 번째 시도에 성공한 이야기를 나눕니다.",
  s6: "여행지에서 일찍 일어납니다. 도시가 잠에서 깨기 전 먼저 하루를 시작하는 사람들을 따라 걷습니다.",
  s7: "막차 안에서 들은 말 한마디로 이야기를 시작합니다. 헤어진 뒤 한참 지나서야 도착하는 문장을 좋아합니다.",
  s8: "길을 잘못 든 날의 여행기를 씁니다. 지도 가장자리에 걸친 마을을 찾아 천천히 걷습니다.",
};
function editProfile(id, bio) {
  const f = submitForm("소개 저장", async ({ bio }) => {
    await api("profile", { id, bio });
    panel.close();
    renderProfile();
    note("작가 소개를 저장했어요.");
  });
  f.prepend(input("bio", "공개 작가 소개 · 300자 이내", "textarea"));
  Object.assign(f.elements.bio, {
    required: false,
    maxLength: 300,
    value: bio,
  });
  dialog("작가 소개 수정", f);
}
const siteTitle = document.title;
function subscriptionButton(id) {
  const on = following.has(id);
  const btn = button(
    on ? "구독 중" : "구독",
    async () => {
      const account = me.name;
      if (account) await api("subscribe", { id, following: !on });
      if (account !== me.name) return;
      if (on) following.delete(id);
      else following.add(id);
      if (!account) localStorage.following = JSON.stringify([...following]);
      btn.replaceWith(subscriptionButton(id));
      render();
      note(
        on
          ? "구독을 취소했어요."
          : account
            ? "구독 탭에 추가했어요."
            : "이 기기에서 구독해요.",
      );
    },
    on ? "secondary" : "primary",
  );
  btn.setAttribute("aria-pressed", on);
  btn.title = on ? "구독 취소" : "작가 구독";
  btn.classList.add("follow");
  return btn;
}
let profileRequest = 0,
  catalogReady = false;
async function renderProfile() {
  const req = ++profileRequest;
  const page = $("#authorPage");
  page.hidden = view() !== "author";
  document.title = siteTitle;
  page.replaceChildren();
  if (page.hidden) return;
  const id = location.hash.slice(8);
  const works = [...books, ...originals].filter((b) => b.authorId === id);
  if (!works.length) {
    page.append(
      el(
        "h1",
        catalogReady
          ? "공개된 작품이 없는 작가입니다."
          : "프로필을 불러오는 중입니다.",
      ),
    );
    return;
  }
  const { author, tile } = works[0];
  document.title = author + " 작가 · 글타래";
  const avatar = el("span", Array.from(author)[0], "monogram");
  avatar.ariaHidden = "true";
  avatar.style.setProperty("--hue", parseInt(id.slice(-1), 16) * 43 + 150);
  const intro = el("div", "", "authorIntro");
  const bio = el("p", "", "bio");
  const identity = el("div", "", "identity");
  identity.append(
    el("h1", author),
    el(
      "p",
      [...new Set(works.map((b) => b.genre))].join(" · ") +
        "  /  출간작 " +
        works.length +
        "권" +
        (tile !== undefined ? "  /  AI 창작 · 가상 작가" : ""),
      "authorMeta",
    ),
  );
  intro.append(identity, bio);
  const actions = el("div", "", "authorActions");
  actions.append(
    button(
      "프로필 공유",
      async () => {
        const url = location.href;
        try {
          await navigator.clipboard.writeText(url);
          note("프로필 링크를 복사했어요.");
        } catch {
          dialog("프로필 링크", el("code", url));
        }
      },
      "secondary",
    ),
  );
  actions.prepend(subscriptionButton(id));
  page.append(avatar, intro, actions);
  if (tile !== undefined) {
    bio.textContent = introductions[id];
    return;
  }
  try {
    const profile = await api("authors/" + id);
    if (req !== profileRequest) return;
    bio.textContent = profile.bio;
    if (profile.owner)
      actions.prepend(
        button("소개 수정", () => editProfile(id, profile.bio), "primary"),
      );
  } catch {
    if (req === profileRequest)
      actions.append(button("소개 다시 불러오기", renderProfile, "ghost"));
  }
}
let previousMode, beforeProfile, index;
function recommendations(all) {
  const history = [];
  const ids = new Set([
    ...saved,
    ...Object.keys(ls).filter((k) => /^(s[0-8]|[0-9a-f]{32})$/.test(k)),
  ]);
  if (!ids.size && !following.size) return [];
  index ??= buildIndex(all);
  for (const id of ids) {
    if (!index.byId.has(id)) continue;
    history.push({
      id,
      saved: saved.has(id),
      pos: JSON.parse(ls[id] || "null"),
      time: Number(ls["time" + id]) || 0,
    });
  }
  return rank(index, history, following);
}
function authorList(all, visible) {
  const bar = $("#subscribedAuthors");
  bar.replaceChildren();
  const seen = new Set();
  if (visible)
    for (const b of all) {
      if (!following.has(b.authorId) || seen.has(b.authorId)) continue;
      seen.add(b.authorId);
      const link = el("a", b.author);
      link.href = "#author/" + b.authorId;
      bar.append(link);
    }
  bar.hidden = !seen.size;
}

async function originalSections(b) {
  const { default: manuscript } = await import(`./books/${b.id}.js`);
  const sections = manuscript.trim().split(/^# /m).slice(1);
  if (sections.length !== b.count) throw Error();
  return sections;
}
const bodyOf = (section) => section.slice(section.indexOf("\n") + 1);
const inProgress = (b) => {
  const [n, f] = JSON.parse(ls[b.id] || "[0,0]");
  return n + f > 0;
};
let shown;
const shorts = createShorts($("#shorts"), {
  el,
  async load(b, n) {
    if (b.tile !== undefined) return bodyOf((await originalSections(b))[n]);
    const res = await fetch("/data/" + b.id + "/" + n + ".txt");
    // Skip a book that was withdrawn after the catalog was loaded.
    if (res.status === 404) return "";
    if (!res.ok) throw Error();
    return res.text();
  },
  // Personal picks first, then unread books, then the rest.
  order() {
    const all = [...books, ...originals];
    const picks = recommendations(all).map(({ book }) => book);
    const rest = shuffle(all.filter((b) => !picks.includes(b)));
    return [
      ...picks,
      ...rest.filter((b) => !ls[b.id]),
      ...rest.filter((b) => ls[b.id]),
    ];
  },
  inProgress,
  // Never move the bookmark of a book the reader is in the middle of.
  read({ book, part, at }) {
    openBook(book, false, inProgress(book) ? null : { part, at });
  },
  moved(n, item) {
    $("[data-step='-1']").disabled = !n;
    shown = item;
    for (const btn of document.querySelectorAll(".shortAction"))
      btn.disabled = !item;
    if (!item) return;
    for (const btn of document.querySelectorAll("[data-short=save]")) {
      mark(btn, item.book);
      const label = saved.has(item.book.id) ? "저장 취소" : "저장하기";
      btn.setAttribute("aria-label", label);
      if (btn.closest("#shortsMenu")) btn.append(el("span", label));
      else btn.title = label;
    }
  },
  missing: () => note("링크의 대목을 찾지 못해 다른 대목을 보여 드려요."),
});
async function sharePassage({ book, part, at }) {
  const url = `${location.origin}/#shorts/${book.id}/${part}/${at}`;
  // Phones have a share sheet. Elsewhere a copied link is quicker.
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try {
      return await navigator.share({ title: book.title, url });
    } catch (e) {
      if (e.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    note("이 대목의 링크를 복사했어요.");
  } catch {
    dialog("대목 링크", el("code", url));
  }
}
for (const btn of document.querySelectorAll("[data-short=share]"))
  btn.onclick = () => sharePassage(shown);
// Close first: saving redraws the button that was tapped.
$("#shortsMenu").addEventListener(
  "click",
  (e) => {
    if (e.target.closest("button")) $("#shortsMenu").hidePopover();
  },
  true,
);
// Phones hide the tabs here, so shorts needs its own way out.
let cameFromFeed = false;
$("#shortsBack").onclick = () => {
  if (cameFromFeed) history.back();
  else location.hash = "home";
};
for (const btn of document.querySelectorAll("[data-step]"))
  btn.onclick = () => shorts.go(+btn.dataset.step);
document.addEventListener("keydown", (e) => {
  const step = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 }[e.key];
  if (!step || view() !== "shorts" || document.querySelector("dialog[open]"))
    return;
  if (e.target.matches("input, select, textarea")) return;
  e.preventDefault();
  shorts.go(step);
});

function render() {
  const mode = view();
  if (mode !== previousMode) {
    if (mode === "shorts") cameFromFeed = previousMode !== undefined;
    if (mode === "author") {
      beforeProfile = {
        genre,
        query: search.value,
        limit,
      };
      genre = "전체";
      search.value = "";
      limit = 36;
    } else if (beforeProfile) {
      genre = beforeProfile.genre;
      search.value = beforeProfile.query;
      limit = beforeProfile.limit;
      beforeProfile = null;
    }
    previousMode = mode;
  }
  const q = search.value.trim().toLowerCase();
  document.querySelectorAll("aside a").forEach((a) => {
    if (a.hash === "#" + mode) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  const shortsMode = mode === "shorts";
  document.documentElement.classList.toggle("shortsView", shortsMode);
  $("#shortsPage").hidden = !shortsMode;
  $("#catalog").hidden = shortsMode;
  if (shortsMode) {
    readingOrder = [];
    if (catalogReady) shorts.show(location.hash.slice("#shorts/".length));
    shorts.update();
    return;
  }
  const heading = $("#feedTitle");
  const authorPage = mode === "author";
  $("#catalog").classList.toggle("authorView", authorPage);
  search.placeholder = authorPage
    ? "이 작가의 책 검색"
    : "제목, 작가, 첫 문장 검색";
  search.setAttribute("aria-label", search.placeholder);
  heading.hidden = mode === "home" && !q;
  heading.textContent = authorPage
    ? q
      ? "작품 검색 결과"
      : "출간작"
    : q
      ? headings[mode] + " 검색 결과"
      : headings[mode];
  $("#genres").replaceChildren(
    ...genres.map((g) => {
      const btn = el("button", g, g === genre ? "active" : "");
      btn.setAttribute("aria-pressed", g === genre);
      btn.onclick = () => {
        limit = 36;
        genre = g;
        render();
        $("#genres .active").focus({ preventScroll: true });
      };
      return btn;
    }),
  );
  const all = [...books, ...originals.slice().sort((a, b) => a.tile - b.tile)];
  authorList(all, mode === "following");
  const reasons = new Map();
  let matches = all.filter(
    (b) =>
      (!authorPage || b.authorId === location.hash.slice(8)) &&
      (mode !== "following" || following.has(b.authorId)) &&
      (mode !== "library" || saved.has(b.id)) &&
      (mode !== "history" || ls[b.id]) &&
      (genre === "전체" || genre === b.genre) &&
      (!q ||
        (b.title + " " + b.author + " " + intro(b).slice(0, 170))
          .toLowerCase()
          .includes(q)),
  );
  if (mode === "new" || mode === "following")
    matches.sort((a, b) => (b.created || 0) - (a.created || 0));
  else if (mode === "history")
    matches.sort((a, b) => ls["time" + b.id] - ls["time" + a.id]);
  else if (mode === "home" && !q && genre === "전체") {
    const picks = recommendations(all);
    for (const { book, reason } of picks) reasons.set(book.id, reason);
    matches = homeFeed(all, picks);
  }
  readingOrder = matches;
  $("#more").hidden = matches.length <= limit;
  const grid = $("#grid");
  grid.replaceChildren(
    ...matches.slice(0, limit).map((b) =>
      feedItem(b, {
        el,
        mark,
        openBook,
        ls,
        clearHistory,
        reason: reasons.get(b.id),
        views: views[b.id],
      }),
    ),
  );
  if (authorPage && !matches.length && !q) {
    heading.hidden = true;
    if (catalogReady)
      grid.append(button("홈으로", () => (location.hash = "home")));
    return;
  }
  if (!matches.length) {
    const filtered = q || genre !== "전체";
    const empty = el("div", "", "empty");
    empty.append(
      el(
        "p",
        filtered
          ? "이 조건에 맞는 글이 없어요."
          : mode === "following"
            ? "작가 이름을 누르고 구독하면 새 책을 여기서 볼 수 있어요."
            : mode === "history"
              ? "읽은 글이 여기에 표시돼요."
              : "다음에 읽고 싶은 글의 저장 아이콘을 눌러 보세요.",
      ),
    );
    empty.append(
      button(
        filtered ? "검색 조건 지우기" : "홈에서 글 찾기",
        () => {
          search.value = "";
          genre = "전체";
          if (!filtered) location.hash = "home";
          render();
        },
        "soft",
      ),
    );
    grid.append(empty);
  }
}
$("#more").onclick = () => {
  limit += 36;
  render();
};
search.onkeydown = (e) => {
  if (e.key === "Enter") $("#grid .card")?.focus();
};
search.oninput = () => {
  limit = 36;
  if (view() === "shorts") history.pushState(null, "", "#home");
  render();
};
document.querySelectorAll("nav a, aside a,.imprint").forEach(
  (a) =>
    (a.onclick = () => {
      beforeProfile = null;
      genre = "전체";
      search.value = "";
      limit = 36;
      window.scrollTo(0, 0);
      render();
    }),
);

document
  .querySelectorAll("[data-close]")
  .forEach((b) => (b.onclick = () => b.closest("dialog").close()));
// One browser history entry per reading session, regardless of page turns.
// Keep the feed URL so Back also preserves its search, filters and scroll.
window.addEventListener("popstate", ({ state }) => {
  if (panel.open) {
    // The recovery code is shown only once, so Back must not close it.
    if (panel.getAttribute("closedby") === "none")
      return history.pushState({ panel: true }, "");
    panel.close();
  } else if (state?.panel) return history.back();
  if (reader.open && state?.reading === current.id) return;
  ++opening;
  if (reader.open) reader.close();
  if (state?.reading) resumeReader(state.reading);
});
function resumeReader(id) {
  const book = [...books, ...originals].find((b) => b.id === id);
  if (book) openBook(book, true);
  else history.replaceState(null, "");
}
const motion = bookMotion(reader, article);
async function openBook(b, restoring = false, passage = null, source) {
  const req = ++opening;
  preload = null;
  // A book opened from the panel takes over its history entry.
  if (!restoring && history.state?.panel) {
    history.replaceState({ reading: b.id }, "");
    restoring = true;
  }
  if (b.tile !== undefined) {
    try {
      const sections = await originalSections(b);
      const toc = sections.map((section, i) => [section.split("\n", 1)[0], i]);
      b = {
        ...b,
        toc,
        sections: sections.map(bodyOf),
      };
    } catch {
      if (req !== opening) return;
      if (restoring) history.back();
      return note("본문을 불러오지 못했어요.");
    }
  } else if (!b.toc) {
    try {
      const r = await fetch("/data/" + b.id + "/book.json");
      if (!r.ok) throw Error();
      b = await r.json();
    } catch {
      if (req !== opening) return;
      if (restoring) history.back();
      return note("공개 중인 책을 찾을 수 없어요.");
    }
  }
  if (req !== opening) return;
  // A missed view must not get in the way of reading.
  api("view", { id: b.id })
    .then((reply) => (views[b.id] = reply.views))
    .catch(() => {});
  $("#report").hidden = b.tile !== undefined;
  $("#reader").setAttribute("aria-label", b.title + " 읽기");

  if (!restoring) history.pushState({ reading: b.id }, "");
  current = b;
  setQuiet(false);
  setColumns();
  const cover = motion.select(source);
  reader.showModal();
  $("#reader strong").textContent = b.title + " · " + b.author;
  mark($("#keep"), b);
  toc.replaceChildren(...b.toc.map(([name, n]) => new Option(name, n)));
  article.replaceChildren();
  pages = 0;
  $("#next").disabled = $("#prev").disabled = true;
  article.style.fontSize = (ls.font || 19) + "px";
  const [n, f] = JSON.parse(ls[b.id] || "[0,0]");
  if (passage) loadPart(passage.part, 0, { paragraph: passage.at });
  else loadPart(n, f, { cover });
}
let columns, stride, position, readingAnchor;
// Two pages need a wide screen, as in the apps. The saved choice stays as it is.
const wide = matchMedia("(min-width: 760px)");
function setColumns() {
  const count = wide.matches && localStorage.readerColumns !== "1" ? 2 : 1;
  columns = count;
  reader.dataset.columns = String(count);
  for (const button of document.querySelectorAll("#viewMode button"))
    button.setAttribute("aria-pressed", +button.dataset.columns === count);
}
function setQuiet(on) {
  if (on) article.focus({ preventScroll: true });
  reader.classList.toggle("quiet", on);
  for (const node of reader.children)
    if (!node.matches(".paper")) node.inert = on;
}
function layout(f = 0, anchor) {
  article.style.setProperty("--page", article.clientHeight + "px");
  const rect = article.getBoundingClientRect();
  stride =
    (rect.width + parseFloat(getComputedStyle(article).columnGap)) / columns;
  // The trailing blank column is for scrolling only. Count actual text columns.
  const offset = article.scrollLeft - rect.left;
  const last = Array.from(article.lastElementChild?.getClientRects() || []).at(
    -1,
  );
  pages = last ? Math.max(1, Math.round((last.left + offset) / stride) + 1) : 1;
  let target = Math.min(pages - 1, Math.floor(f * pages + 1e-8));
  if (anchor && article.contains(anchor.startContainer)) {
    target = Math.max(
      0,
      Math.min(
        pages - 1,
        Math.floor((anchor.getBoundingClientRect().left + offset + 1) / stride),
      ),
    );
  }
  showPage(target, anchor);
}
function showPage(target, anchor) {
  page = target - (target % columns);
  position = target / pages;
  article.scrollLeft = page * stride;
  readingAnchor = anchor ?? visibleText();
  const end = Math.min(page + columns, pages);
  $("#prev").disabled = !page && !part;
  $("#next").textContent =
    end === pages && part === current.count - 1 ? "완독 ✓" : "다음 →";
  const progress = (part + end / pages) / current.count;
  const range = end === page + 1 ? String(end) : `${page + 1}–${end}`;
  $("#reader small").textContent =
    `${range} / ${pages}` +
    (current.count > 1 ? ` · ${Math.ceil(100 * progress)}%` : "");
  const state = JSON.parse(ls[current.id] || "[]")[2];
  ls[current.id] = JSON.stringify(
    state ? [part, position, state] : [part, position],
  );
  ls["time" + current.id] = Date.now();
  $("#progress").value = progress;
  scheduleSync(current.id);
}
// Keep the first visible text in view as type size or column width changes.
function visibleText() {
  const rect = article.getBoundingClientRect();
  const left = rect.left + 10 + (Math.round(position * pages) - page) * stride;
  const top = rect.top + 18;
  const caret = document.caretPositionFromPoint?.(left, top);
  let anchor;
  if (caret) {
    anchor = document.createRange();
    anchor.setStart(caret.offsetNode, caret.offset);
    anchor.collapse(true);
  } else anchor = document.caretRangeFromPoint?.(left, top);
  const text = anchor?.startContainer;
  if (text?.nodeType !== Node.TEXT_NODE || !article.contains(text)) return null;
  // A collapsed caret on a column break can belong to the preceding line.
  if (anchor.startOffset < text.length)
    anchor.setEnd(text, anchor.startOffset + 1);
  const x = anchor.getBoundingClientRect().left;
  return x >= left - 11 && x < left + stride - 10 ? anchor : null;
}
function reflow(change) {
  motion.stop();
  change();
  if (pages) layout(position, readingAnchor);
}
for (const button of document.querySelectorAll("#viewMode button"))
  button.onclick = () => {
    localStorage.readerColumns = button.dataset.columns;
    reflow(setColumns);
  };
let preload;
function fetchPart(b, n) {
  return fetch("/data/" + b.id + "/" + n + ".txt").then((r) => {
    if (!r.ok) throw Error();
    return r.text();
  });
}
// Its size is known before it arrives, so pages don't move while reading.
function figure(b, { n, width, height, alt }) {
  const img = Object.assign(new Image(width, height), {
    alt,
    draggable: false,
    src: `/data/${b.id}/${n}.jpg`,
  });
  img.style.setProperty("--ratio", width / height);
  const box = el("figure");
  box.append(img);
  return box;
}
async function loadPart(n, f = 0, { paragraph, cover, turn } = {}) {
  const id = ++token,
    b = current;
  try {
    const txt =
      b.sections?.[n] ||
      (preload?.id === b.id && preload.n === n ? await preload.text : null) ||
      (await fetchPart(b, n));
    if (id !== token || !reader.open) return;
    const before = turn ? motion.snapshot(turn) : null;
    part = n;
    $("#next").disabled = false;
    const [name, start] = b.toc.findLast(([, v]) => v <= n);
    toc.value = start;
    article.replaceChildren();
    if (n === 0 && b.description)
      article.append(el("p", b.description, "intro"));
    if (start === n) article.append(el("h2", name));
    let gap = false;
    for (const l of txt.split("\n")) {
      if (isBlank(l)) {
        gap = true;
        continue;
      }
      if (gap)
        article.querySelector("p:not(.intro):last-child")?.classList.add("gap");
      gap = false;
      const picture = pictureOf(l);
      article.append(picture ? figure(b, picture) : el("p", l));
    }
    const text = article.querySelectorAll("p:not(.intro), figure")[paragraph]
      ?.firstChild;
    let anchor;
    if (text) {
      anchor = document.createRange();
      anchor.setStart(text, 0);
      anchor.setEnd(text, 1);
    }
    layout(f, anchor);
    motion.play({ cover, before, backwards: turn < 0 });
    preload =
      !b.sections && n + 1 < b.count
        ? { id: b.id, n: n + 1, text: fetchPart(b, n + 1).catch(() => null) }
        : null;
    if (!activityTimer) startReading();
  } catch {
    if (id !== token) return;
    reader.close();
    note("본문을 불러오지 못했어요.");
  }
}
function startReading() {
  if (!reader.open || !pages || document.hidden || activityTimer) return;
  activityTimer = setTimeout(() => {
    if (reader.open && !document.hidden) {
      const position = JSON.parse(ls[current.id] || "null");
      if (!position) return;
      if (!position[2]) {
        position[2] = 1;
        ls[current.id] = JSON.stringify(position);
        scheduleSync(current.id);
      }
      active();
    }
  }, 10000);
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearTimeout(activityTimer);
    activityTimer = 0;
  } else startReading();
});
toc.onchange = () => {
  setQuiet(true);
  motion.stop();
  loadPart(+toc.value);
};
function flip(direction) {
  const before = motion.snapshot(direction);
  showPage(page + direction * columns);
  motion.play({ before, backwards: direction < 0 });
}
$("#prev").onclick = () => {
  setQuiet(true);
  if (page) flip(-1);
  else if (part) loadPart(part - 1, 1, { turn: -1 });
};
$("#next").onclick = () => {
  setQuiet(true);
  if (page + columns < pages) flip(1);
  else if (part + 1 < current.count) loadPart(part + 1, 0, { turn: 1 });
  else {
    active();
    ls[current.id] = "[0,0,2]";
    scheduleSync(current.id);
    reader.close();
    const list =
      readingOrder.length > 1 ? readingOrder : [...books, ...originals];
    const idx = list.findIndex((b) => b.id === current.id);
    const next = list[(idx + 1) % list.length];
    if (next && next.id !== current.id) {
      dialog(
        "다음 글",
        el("strong", next.title),
        el("p", next.author + " · " + next.genre),
        el("p", intro(next).slice(0, 110)),
        button(
          "다음 글 읽기",
          () => {
            panel.close();
            openBook(next);
          },
          "primary",
        ),
        button("목록으로", () => panel.close(), "ghost"),
      );
    }
  }
};
reader.onclose = () => {
  if (reader.open) return;
  if (history.state?.reading) history.back();
  token++;
  readingAnchor = null;
  preload = null;
  flush();
  clearTimeout(activityTimer);
  activityTimer = 0;
  render();
};
reader.onkeydown = (e) => {
  if (e.target === toc) return;
  if (e.key === "Tab" && reader.classList.contains("quiet")) setQuiet(false);
  if (e.target === article && ["Enter", " "].includes(e.key)) {
    e.preventDefault();
    setQuiet(!reader.classList.contains("quiet"));
  }
  if (["ArrowRight", "ArrowLeft"].includes(e.key)) e.preventDefault();
  if (e.key === "ArrowRight") $("#next").click();
  if (e.key === "ArrowLeft") $("#prev").click();
};
for (const [k, v] of [
  ["smaller", -2],
  ["larger", 2],
])
  $("#" + k).onclick = () => {
    ls.font = localStorage.font = Math.max(
      15,
      Math.min(31, Number(ls.font || 19) + v),
    );
    reflow(() => {
      article.style.fontSize = ls.font + "px";
    });
  };
window.onresize = () => {
  if (reader.open) reflow(setColumns);
};
reader.addEventListener("click", (event) => {
  if (event.target === reader && reader.classList.contains("quiet"))
    setQuiet(false);
});
article.onclick = (event) => {
  if (!getSelection().isCollapsed) return;
  const fraction =
    (event.clientX - article.getBoundingClientRect().left) /
    article.clientWidth;
  if (fraction < 0.25) $("#prev").click();
  else if (fraction > 0.75) $("#next").click();
  else setQuiet(!reader.classList.contains("quiet"));
};
let x;
article.ontouchstart = (e) => (x = e.touches[0].clientX);
article.ontouchend = (e) => {
  const dx = e.changedTouches[0].clientX - x;
  if (Math.abs(dx) > 50) $(dx < 0 ? "#next" : "#prev").click();
};
const status = $("form p"),
  fields = $("fieldset"),
  cover = $(".uploadCover"),
  drop = $(".drop");
let draft,
  picture = "",
  seq = 0;
genres.slice(1).forEach((g) => form.elements.genre.add(new Option(g, g)));
$("#publish").onclick = () => {
  if (!me.name) return auth("login", true);
  if (editing || (!draft && !$("#file").disabled)) resetEditor();
  editor.showModal();
};
async function upload(file) {
  if ($("#file").disabled || !file || fields.disabled || editing) return;
  const n = ++seq;
  $("#file").disabled = true;
  draft = null;
  fields.hidden = true;
  status.textContent = "원고를 편집하는 중이에요…";
  try {
    if (file.size > 25000000) throw Error("25 MB 이하의 파일을 선택하세요.");
    const d = await api(
      "import",
      file,
      file.name.split(".").pop().toLowerCase(),
    );
    if (n !== seq) return;
    draft = d;
    status.textContent = [file.name, d.notice].filter(Boolean).join(" · ");
    form.elements.title.value = file.name.replace(/\.[^.]+$/, "");
    drop.querySelector("strong").textContent = "원고 교체";
    $("#preview").textContent = d.toc.join("\n") + "\n\n" + d.preview;
    fields.hidden = false;
  } catch (e) {
    if (n === seq) {
      status.textContent = e.message;
      drop.querySelector("strong").textContent =
        "원고를 고르거나 여기로 끌어오세요";
    }
  } finally {
    $("#file").disabled = false;
  }
}
$("#file").onchange = (e) => upload(e.target.files[0]);
drop.ondragover = (e) => e.preventDefault();
drop.ondrop = (e) => {
  e.preventDefault();
  upload(e.dataTransfer.files[0]);
};
$("#photo").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const submit = $("fieldset button");
  submit.disabled = true;
  try {
    const i = await createImageBitmap(file),
      c = document.createElement("canvas");
    c.width = 600;
    c.height = 870;
    const s = Math.max(600 / i.width, 870 / i.height);
    c.getContext("2d").drawImage(
      i,
      (600 - i.width * s) / 2,
      (870 - i.height * s) / 2,
      i.width * s,
      i.height * s,
    );
    i.close();
    const jpg = c.toDataURL("image/jpeg", 0.88);
    picture = jpg.split(",")[1];
    cover.style.backgroundImage = "url(" + jpg + ")";
    cover.style.color = "transparent";
  } catch {
    status.textContent = "표지 이미지를 확인해 주세요.";
  } finally {
    submit.disabled = false;
  }
};
form.onsubmit = async (e) => {
  e.preventDefault();
  if ((!draft && !editing) || fields.hidden || fields.disabled) return;
  fields.disabled = true;
  $("#file").disabled = true;
  try {
    const v = {
      id: editing?.id || draft.id,
      cover: picture,
      rights: $("#rights").checked,
      license: $("#license").checked,
    };
    for (const k of ["title", "genre", "author", "description"])
      v[k] = form.elements[k].value;
    if (editing) {
      await api("edit", v);
      editor.close();
      resetEditor();
      await refresh();
      note("글 정보를 수정했어요.");
      return;
    }
    const b = await api("publish", v);
    index = null;
    books.unshift(b);
    saved.add(b.id);
    ls.saved = JSON.stringify([...saved]);
    if (!ls[b.id]) ls["time" + b.id] = Date.now();
    sync(b.id);
    editor.close();
    form.reset();
    fields.hidden = true;
    draft = null;
    picture = "";
    cover.removeAttribute("style");
    status.textContent = "";
    genre = "전체";
    search.value = "";
    beforeProfile = null;
    location.hash = "new";
    render();
    window.scrollTo(0, 0);
    note("글을 올렸어요. 저장함에서도 볼 수 있어요.");
  } catch (e) {
    status.textContent = e.message;
  } finally {
    fields.disabled = false;
    $("#file").disabled = false;
  }
};
let syncTimer, pendingId;
function scheduleSync(id) {
  pendingId = id;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(flush, 400);
}
function flush() {
  if (pendingId) sync(pendingId);
  pendingId = null;
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) flush();
});
function askRights(on) {
  for (const box of [$("#rights"), $("#license")]) {
    box.required = on;
    box.parentElement.hidden = !on;
  }
}
function resetEditor() {
  editing = null;
  seq++;
  form.reset();
  fields.hidden = true;
  drop.hidden = false;
  drop.querySelector("strong").textContent =
    "원고를 고르거나 여기로 끌어오세요";
  draft = null;
  picture = "";
  cover.removeAttribute("style");
  status.textContent = "";
  $("#editor h2").textContent = "글 올리기";
  $("fieldset button").textContent = "무료로 출판하기";
  $("details").hidden = false;
  askRights(true);
}
const panel = $("#panel"),
  content = $("#panelBody");
function dialog(title, ...nodes) {
  $("#panelTitle").textContent = title;
  content.replaceChildren(...nodes);
  panel.setAttribute("closedby", "any");
  if (!panel.open) {
    panel.showModal();
    // Back closes the panel. After a book, the panel takes over its entry.
    if (!history.state?.panel) {
      const over = !reader.open && history.state?.reading;
      history[over ? "replaceState" : "pushState"]({ panel: true }, "");
    }
  }
  panel.scrollTop = 0;
  content.querySelector("input,textarea,button")?.focus();
}
panel.onclose = () => {
  if (!panel.open && history.state?.panel) history.back();
};
function button(t, fn, kind = "secondary") {
  const b = el("button", t, "ds-btn ds-btn--" + kind);
  b.type = "button";
  b.onclick = async () => {
    b.disabled = true;
    try {
      await fn();
    } catch (e) {
      note(e.message);
    } finally {
      b.disabled = false;
    }
  };
  return b;
}
function input(name, label, type = "text", auto = "off") {
  const wrap = el("div", "", "ds-field"),
    i = el(type === "textarea" ? "textarea" : "input", "", "ds-input"),
    title = el("label", label, "ds-label"),
    err = el("p", "", "error");
  i.name = name;
  i.id = title.htmlFor = "field-" + name;
  err.id = i.id + "-error";
  i.setAttribute("aria-describedby", err.id);
  i.required = true;
  i.autocomplete = auto;
  if (type !== "textarea") i.type = type;
  else {
    i.maxLength = 500;
    i.rows = 4;
  }
  if (type === "password") {
    i.minLength = 6;
    i.maxLength = 128;
  }
  if (name === "name") {
    i.pattern = "[a-zA-Z0-9_]{3,32}";
    i.maxLength = 32;
    i.autocapitalize = "none";
  }
  i.oninput = () => {
    if (err.textContent) check(i);
  };
  wrap.append(title, err, i);
  return wrap;
}
const rules = {
  name: "영문, 숫자, 밑줄 3~32자",
  password: "6자 이상",
};
// Says beside the label what is wrong with the field, or clears that. There it
// takes no extra line, so nothing moves.
function check(i) {
  // Browsers ignore minLength when a password manager fills the field.
  const ok =
    i.validity.valid &&
    (i.type !== "password" || i.value.length >= i.minLength);
  $("#" + i.id + "-error").textContent = ok ? "" : rules[i.name] || "필수 입력";
  i.setAttribute("aria-invalid", !ok);
  return ok;
}
function submitForm(label, fn, danger = false) {
  const f = el("form", "", "ds-stack"),
    err = el("p", "", "error"),
    submit = el(
      "button",
      label,
      "ds-btn ds-btn--" + (danger ? "danger" : "primary"),
    );
  err.role = "alert";
  f.append(err, submit);
  f.noValidate = true;
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    err.textContent = "";
    const wrong = [...f.querySelectorAll(".ds-input")].filter((i) => !check(i)),
      unchecked = f.querySelector("[type=checkbox]:invalid");
    f.classList.add("tried");
    if (wrong.length || unchecked) return (wrong[0] || unchecked).focus();
    submit.disabled = true;
    try {
      await fn(Object.fromEntries(new FormData(f)));
    } catch (e) {
      err.textContent = e.message;
    } finally {
      submit.disabled = false;
    }
  };
  return f;
}
// A new tab keeps what was typed in the form.
function docLink(text, href) {
  const a = el("a", text);
  a.href = href;
  a.target = "_blank";
  return a;
}
const day = (seconds) => new Date(seconds * 1000).toLocaleDateString("ko");
function appeal(b) {
  const f = submitForm("다시 공개 요청", async (data) => {
    await api("appeal", { ...data, id: b.id });
    await account();
    note("요청을 접수했어요.");
  });
  f.prepend(
    input("reason", "이 글을 공개할 권리가 있는 이유 · 500자 이내", "textarea"),
  );
  dialog(
    "《" + b.title + "》 다시 공개 요청",
    el(
      "p",
      "등록증이나 계약서 같은 자료는 문의처로 보내 주세요. 처리 순서와 기한은 안내에서 볼 수 있어요.",
    ),
    docLink("권리 침해 신고와 이의 제기 안내", "/copyright.html#appeal"),
    f,
    button("취소", account),
  );
}
function auth(mode = "login", publish = false) {
  const login = mode === "login",
    signup = mode === "signup",
    title = login ? "로그인" : signup ? "회원가입" : "비밀번호 재설정";
  const f = submitForm(title, async (data) => {
    let result;
    try {
      result = await api(mode, signup ? { ...data, agreed: true } : data);
    } catch (e) {
      if (!e.message.startsWith("이미 사용 중인 아이디")) throw e;
      // The field can change before the answer comes.
      if (f.elements.name.value !== data.name) return;
      $("#field-name-error").textContent = "이미 사용 중이에요";
      f.elements.name.setAttribute("aria-invalid", true);
      return f.elements.name.focus();
    }
    await identify();
    const done = () => {
      panel.close();
      if (publish) editor.showModal();
      else note("로그인했어요.");
    };
    if (result.recovery) {
      dialog(
        "복구 코드를 보관하세요",
        el(
          "p",
          "비밀번호를 잊었을 때 필요한 일회용 코드입니다. 이 창을 닫으면 다시 표시되지 않아요.",
        ),
        el("code", result.recovery),
        button("코드 복사", async () => {
          await navigator.clipboard.writeText(result.recovery);
          note("복사했어요.");
        }),
        button("보관했어요", done, "primary"),
      );
      // The code is shown only once, so only its button closes it.
      panel.setAttribute("closedby", "none");
    } else done();
  });
  f.prepend(
    input("name", "아이디", "text", "username"),
    ...(mode === "recover" ? [input("code", "복구 코드")] : []),
    input(
      "password",
      mode === "recover" ? "새 비밀번호" : "비밀번호",
      "password",
      login ? "current-password" : "new-password",
    ),
  );
  if (signup) {
    const consent = (...text) => {
      const label = el("label", "", "rights"),
        box = el("input", "");
      box.type = "checkbox";
      box.required = true;
      const line = el("span", "");
      line.append(...text);
      label.append(box, line);
      return label;
    };
    const privacy = el("p", "");
    privacy.append(
      "가입하면 계정과 독서 기록을 일본에 있는 서버에 저장해요. ",
      docLink("개인정보 처리방침", "/privacy.html"),
      "에서 자세히 볼 수 있어요.",
    );
    const consents = el("div", "", "consents");
    consents.append(
      consent("만 14세 이상이에요."),
      consent(docLink("이용약관", "/terms.html"), "에 동의해요."),
      privacy,
    );
    f.querySelector(":scope > .error").before(consents);
  }
  dialog(
    title,
    el(
      "p",
      publish
        ? "로그인하면 원고를 올려 무료로 책을 낼 수 있어요."
        : "다른 기기에서도 읽던 곳부터 이어 읽을 수 있어요.",
    ),
    f,
    button(
      login ? "회원가입" : "로그인으로 돌아가기",
      () => auth(login ? "signup" : "login", publish),
      "soft",
    ),
    ...(login
      ? [button("비밀번호를 잊었어요", () => auth("recover", publish), "ghost")]
      : []),
  );
}
async function identify() {
  const next = await api("me");
  if (me.name !== next.name) resetEditor();
  me = next;
  ls = me.name ? {} : localStorage;
  following = new Set(
    me.name ? me.following : JSON.parse(ls.following || "[]"),
  );
  saved = new Set(JSON.parse(ls.saved || "[]"));
  if (me.name) {
    ls.font = localStorage.font;
    for (const b of me.shelf) {
      if (b.saved) saved.add(b.id);
      ls["time" + b.id] = b.time;
      if (b.pos) ls[b.id] = b.pos;
    }
  }
  $("#account span").textContent = me.name || "로그인";
  $("#account").setAttribute("aria-label", me.name ? "계정 관리" : "로그인");
  render();
}
async function signout(key = "logout", data = {}) {
  await queue;
  await api(key, data);
  location.replace(location.pathname);
  location.reload();
}
function deleteAccount() {
  const f = submitForm(
    "계정과 출판물 영구 삭제",
    (v) => signout("delete-account", v),
    true,
  );
  f.prepend(
    input("confirm", "아이디를 입력하세요"),
    input("password", "비밀번호", "password", "current-password"),
  );
  dialog(
    "회원 탈퇴",
    el(
      "p",
      me.name +
        " 계정과 모든 출판물, 저장한 글 목록, 활동 기록을 삭제합니다. 되돌릴 수 없어요.",
    ),
    f,
    button("취소", account),
  );
}
async function account() {
  if (!me.name) return auth();
  const [mine, reports, connections] = await Promise.all(
    ["mine", "reports", "connections"].map((path) => api(path)),
  );
  const nodes = mine.map((b) => {
    const card = el("section", "", "manage"),
      actions = el("div", "", "ds-row");
    actions.append(
      button("정보 수정", () => {
        resetEditor();
        editing = b;
        panel.close();
        drop.hidden = true;
        fields.hidden = false;
        $("#editor h2").textContent = "글 정보 수정";
        $("fieldset button").textContent = "변경 사항 저장";
        $("details").hidden = true;
        askRights(false);
        for (const k of ["title", "author", "description", "genre"])
          form.elements[k].value = b[k];
        if (b.image) {
          cover.style.backgroundImage = "url(/data/" + b.id + "/cover.jpg)";
          cover.style.color = "transparent";
        }
        editor.showModal();
      }),
      button(
        "삭제",
        () =>
          dialog(
            "책 삭제",
            el(
              "p",
              "《" +
                b.title +
                "》 원고와 표지를 영구 삭제합니다. 모든 독자의 저장함에서 사라지며 복구할 수 없어요.",
            ),
            button("취소", account),
            button(
              "영구 삭제",
              async () => {
                await api("remove", { id: b.id });
                await refresh();
                await account();
                note("삭제했어요.");
              },
              "danger",
            ),
          ),
        "ghost",
      ),
    );
    if (!b.visible && !b.appealed)
      actions.prepend(button("다시 공개 요청", () => appeal(b)));
    if (b.visible) {
      const link = el("a", b.author + " 프로필", "profileLink");
      link.href = "#author/" + b.authorId;
      link.onclick = () => panel.close();
      card.append(link);
    }
    card.append(
      el("strong", b.title),
      el("small", b.visible ? " · 공개 중" : " · 공개 중지"),
      ...(b.hidden
        ? [el("p", day(b.hiddenAt) + "부터 공개 중지 · 사유: " + b.hidden)]
        : []),
      ...(b.appealed
        ? [
            el(
              "p",
              day(b.appealed) + "에 다시 공개를 요청했어요. 검토 중이에요.",
            ),
          ]
        : []),
      actions,
    );
    return card;
  });
  dialog(
    me.name,
    el("strong", "출판한 책 " + mine.length + "권"),
    ...nodes,
    ...(reports.length ? [el("strong", "내가 신고한 글")] : []),
    ...reports.map((r) =>
      el(
        "p",
        "《" +
          r.title +
          "》 · " +
          day(r.created) +
          " 신고 · " +
          (!r.closed
            ? "검토 중"
            : r.visible
              ? "검토 후 공개 유지"
              : "공개 중지"),
      ),
    ),
    ...(connections.length ? [el("strong", "글을 올릴 수 있는 AI 앱")] : []),
    ...connections.map((c) => {
      const card = el("section", "", "manage"),
        row = el("div", "", "ds-row");
      row.append(
        button("연결 끊기", async () => {
          await api("disconnect", { id: c.id });
          await account();
          note("연결을 끊었어요.");
        }),
      );
      card.append(
        el("strong", c.name || c.host),
        el("p", c.host + " · " + day(c.created) + "에 연결"),
        row,
      );
      return card;
    }),
    button(
      "새 글 올리기",
      () => {
        panel.close();
        $("#publish").click();
      },
      "primary",
    ),
    ...(me.admin ? [button("운영 현황과 신고 관리", admin)] : []),
    button("로그아웃", () => signout()),
    button("회원 탈퇴", deleteAccount, "ghost"),
  );
}
async function admin() {
  const { stats: s, reports } = await api("admin");
  dialog(
    "운영 현황",
    el("strong", "4주 연속 활동 " + s.retained + " / 100명"),
    el(
      "p",
      "이번 주 활동 " +
        s.active +
        "명 · 회원 " +
        s.users +
        "명 · 공개 도서 " +
        s.books +
        "권",
    ),
    el("strong", "신고 및 공개 중지 목록"),
    ...reports.map((r) => {
      const card = el("section", "", "manage"),
        row = el("div", "", "ds-row");
      const decide = (label, decision, reason) =>
        button(label, async () => {
          await api("moderate", { id: r.book, decision, reason });
          await refresh();
          await admin();
        });
      if (r.visible) {
        row.append(
          button(
            "본문 확인",
            () => {
              panel.close();
              return openBook({ id: r.book });
            },
            "ghost",
          ),
        );
        row.append(
          button("공개 중지", () =>
            dialog(
              "《" + r.title + "》 공개 중지",
              el("p", "사유를 고르면 작가의 계정 화면에 표시돼요."),
              decide("저작권 침해", "hide", "저작권 침해 신고"),
              decide(
                "명예훼손·사생활 침해",
                "hide",
                "명예훼손·사생활 침해 신고",
              ),
              decide("금지된 내용", "hide", "금지된 내용"),
              button("취소", admin, "ghost"),
            ),
          ),
          decide("신고 종결", "dismiss"),
        );
      } else row.append(decide("다시 공개", "restore"));
      card.append(
        el("strong", r.title),
        el("p", (r.created ? day(r.created) + " 신고 · " : "") + r.reason),
        ...(r.appeal
          ? [el("p", day(r.appealed) + " 다시 공개 요청 · " + r.appeal)]
          : []),
        row,
      );
      return card;
    }),
  );
}
$("#account").onclick = () => account().catch((e) => note(e.message));
$("#report").onclick = () => {
  if (!me.name) {
    reader.close();
    return auth();
  }
  const f = submitForm("신고 제출", async (data) => {
    await api("report", { ...data, id: current.id });
    panel.close();
    note("신고를 접수했어요.");
  });
  f.prepend(input("reason", "신고 사유 · 500자 이내", "textarea"));
  dialog(
    "《" + current.title + "》 신고",
    el(
      "p",
      "저작권 침해나 유해한 내용을 알려 주세요. 개인정보는 적지 마세요. 처리 결과는 계정 화면에 표시돼요.",
    ),
    docLink("신고 처리 절차 보기", "/copyright.html"),
    f,
  );
};
$("#share").onclick = async () => {
  const link = location.origin + "/#read/" + current.id;
  try {
    await navigator.clipboard.writeText(link);
    note("책 링크를 복사했어요.");
  } catch {
    dialog("책 링크", el("code", link));
  }
};
$("#theme").value = localStorage.getItem("ds-theme") || "";
$("#theme").onchange = (e) => ds.setTheme(e.target.value);
async function refresh() {
  // The feed works without the counts.
  [books, views] = await Promise.all([
    api("books"),
    api("views").catch(() => views),
  ]);
  index = null;
  const initial = !catalogReady;
  catalogReady = true;
  render();
  if (!initial || history.state?.reading) renderProfile();
}
async function route() {
  if (location.hash.startsWith("#read/")) {
    const id = location.hash.slice(6),
      b = [...books, ...originals].find((b) => b.id === id);
    history.replaceState(null, "", "#home");
    render();
    renderProfile();
    if (b) await openBook(b);
    else note("공개된 책을 찾을 수 없어요.");
  } else {
    render();
    renderProfile();
  }
}
window.onhashchange = () => {
  window.scrollTo(0, 0);
  route();
};
window.addEventListener("focus", () => {
  if (!reader.open && !editor.open && !panel.open)
    queue.then(() => Promise.all([identify(), refresh()])).catch(() => {});
});
render();
try {
  await Promise.all([identify(), refresh()]);
  if (history.state?.reading) resumeReader(history.state.reading);
  else await route();
} catch {
  // The bundled books still work without the catalog.
  if (view() === "shorts") shorts.show();
  note("글타래에 연결하지 못했어요. 새로고침해 주세요.");
}
