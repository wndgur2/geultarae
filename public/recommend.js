// Pure ranking module. It only receives public metadata and the active shelf.
const day = 86400000;
const topicWords = {
  가족: /가족|부모|아버지|어머니|엄마|아빠|할머니|딸아이|남매/,
  자연: /자연|숲|나무|나뭇|산길|산책|보리밭/,
  여행: /여행|숙소|부두|낯선|공항|캐리어|마을|호텔/,
  관계: /이웃|옆집|친구|반찬|다정|우정/,
  일상: /일상|생활|아침|저녁|습관|식탁/,
  기록: /기록|일기|녹음|공책|편지|글쓰기/,
  우주: /우주|은하|궤도|지구|행성|관제실/,
  성장: /성장|어린 시절|청소년|어른이/,
  기억: /추억|회상|기억/,
  "일과 배움": /직장|회의|공부|업무|일하는|배움|질문/,
};
function features(b) {
  const text = (b.title + " " + (b.excerpt || "").slice(0, 170))
    .normalize("NFC")
    .toLowerCase();
  const keys = new Set(["a:" + b.authorId, "g:" + b.genre]);
  for (const topic of b.topics || []) keys.add("t:" + topic);
  for (const [topic, pattern] of Object.entries(topicWords))
    if (pattern.test(text)) keys.add("t:" + topic);
  for (const raw of text.match(/[\p{L}\p{N}]{2,}/gu) || []) {
    const token = raw.replace(
      /(에서|으로|에게|에는|처럼|이라|은|는|이|가|을|를|의|에|와|과|로|도|만)$/u,
      "",
    );
    if (
      token.length >= 2 &&
      token.length <= 24 &&
      !/다$|^(그런데|그리고|나는|우리|내가|그날|한참|사람|처음|마지막|시작|생각|다시)$/.test(
        token,
      )
    )
      keys.add("w:" + token);
  }
  return [...keys];
}
export function buildIndex(catalog) {
  const byId = new Map(),
    postings = new Map();
  for (const book of catalog) {
    const keys = features(book);
    byId.set(book.id, { book, keys });
    for (const key of keys) {
      if (!postings.has(key)) postings.set(key, []);
      postings.get(key).push(book.id);
    }
  }
  return { byId, postings };
}
function add(map, key, amount) {
  map.set(key, (map.get(key) || 0) + amount);
}
export function rank(index, history, following, now = Date.now(), limit = 6) {
  const { byId, postings } = index;
  const weights = new Map(),
    seen = new Set(),
    sources = [];
  for (const item of history) {
    const entry = byId.get(item.id);
    if (!entry) continue;
    const [part, offset, state] = item.pos || [0, 0];
    if (item.pos) seen.add(item.id);
    const progress = Math.min(1, (part + offset) / entry.book.count);
    const signal =
      state === 2 ? 3 : (state === 1 ? 0.7 : 0) + Math.sqrt(progress) * 1.6;
    const strength =
      (signal + (item.saved ? 0.45 : 0)) *
      2 ** (-Math.max(0, now - item.time) / (45 * day));
    if (strength > 0.01) sources.push({ entry, strength });
  }
  for (const { entry, strength } of sources
    .sort((a, b) => b.strength - a.strength)
    .slice(0, 128)) {
    for (const key of entry.keys) {
      const df = postings.get(key).length;
      if (df < 2) continue;
      const idf = Math.min(3, Math.log((byId.size + 1) / df));
      const scale = { a: 2.6, g: 1, t: 0.8, w: 0.32 * idf }[key[0]];
      add(weights, key, strength * scale);
    }
  }
  // Cap traversal for very common genres. Specific author/topic lists can
  // still retrieve titles outside that genre's window.
  const candidates = new Set();
  function collect(key, n) {
    const ids = postings.get(key) || [];
    for (let i = 0; i < ids.length && n > 0; i++) {
      if (seen.has(ids[i])) continue;
      candidates.add(ids[i]);
      n--;
    }
  }
  for (const author of following) collect("a:" + author, 12);
  for (const [key] of [...weights].sort((a, b) => b[1] - a[1]).slice(0, 64))
    collect(key, 64);
  const shortlist = [];
  for (const id of candidates) {
    const { book, keys } = byId.get(id);
    const subscribed = following.has(book.authorId);
    let score = subscribed ? 4 : 0,
      best = 0,
      reason = "";
    for (const key of keys) {
      const boost = Math.log1p(weights.get(key) || 0);
      score += boost;
      if (boost > best) {
        best = boost;
        reason = {
          a: "관심 작가의 다른 책",
          g: book.genre + " 취향 추천",
          t: key.slice(2) + " 이야기",
          w: "관심 주제가 비슷해요",
        }[key[0]];
      }
    }
    if (subscribed) reason = "구독한 작가";
    if (!reason) continue;
    const freshness = book.created
      ? 2 ** (-Math.max(0, now - book.created * 1000) / (30 * day))
      : 0;
    shortlist.push({ book, score: score + 0.16 * freshness, reason });
  }
  const authors = new Map(),
    genres = new Map(),
    results = [];
  while (results.length < limit && shortlist.length) {
    let winner = 0,
      best = -Infinity;
    for (const [i, { book, score }] of shortlist.entries()) {
      const adjusted =
        score /
        (1 +
          1.5 * (authors.get(book.authorId) || 0) +
          0.26 * (genres.get(book.genre) || 0));
      if (adjusted > best) {
        winner = i;
        best = adjusted;
      }
    }
    const [pick] = shortlist.splice(winner, 1);
    add(authors, pick.book.authorId, 1);
    add(genres, pick.book.genre, 1);
    results.push(pick);
  }
  return results;
}

// Preserve the cold-start feed after the personalized prefix.
export function homeFeed(catalog, picks = []) {
  const picked = new Set(picks.map(({ book }) => book.id));
  const result = picks.map(({ book }) => book);
  const fresh = catalog.filter((b) => b.tile === undefined);
  const curated = catalog
    .filter((b) => b.tile !== undefined)
    .sort((a, b) => a.tile - b.tile);
  let cursor = 0;
  function append(book) {
    if (!picked.has(book.id)) result.push(book);
  }
  for (let i = 0; i < curated.length; i++) {
    if (i > 0 && i % 3 === 0 && cursor < fresh.length) append(fresh[cursor++]);
    append(curated[i]);
  }
  while (cursor < fresh.length) append(fresh[cursor++]);
  return result;
}
