// Pure selection module for the shorts feed. No DOM, storage or network access.
const min = 60,
  max = 180;
const ended = /[.!?…]["'”’」』)]*$/;
const readable = /^["'“‘「『(]?[\p{L}\p{N}]/u;

// Extracted PDF lines can break inside a sentence, so a passage may only start
// after a finished one. `at` counts the paragraphs as the reader renders them.
export function passagesOf(text) {
  const lines = text.split("\n").filter(Boolean);
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const before = lines[i - 1]?.trim();
    if (!readable.test(lines[i].trim()) || (before && !ended.test(before)))
      continue;
    let passage = "",
      next = i;
    while (next < lines.length && passage.length < min) {
      const glue = !passage ? "" : ended.test(passage) ? "\n" : " ";
      passage += glue + lines[next++].trim();
    }
    while (next < lines.length && passage.length <= max && !ended.test(passage))
      passage += " " + lines[next++].trim();
    if (passage.length > max) {
      let end = 0;
      for (const m of passage.matchAll(/[.!?…]+["'”’」』)]*(?=\s)/g)) {
        if (m.index + m[0].length > max) break;
        end = m.index + m[0].length;
      }
      passage = passage.slice(0, end);
    }
    if (passage.length < min || !ended.test(passage)) continue;
    found.push({ at: i, text: passage });
    i = next - 1;
  }
  return found;
}

export function shuffle(items, random = Math.random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Visits every book once per round and never repeats a passage. The last 40%
// of a book stays out of the feed so that shorts do not give away endings.
// `load` resolves to a part's text. A rejection leaves the stream resumable.
// `popular` resolves to passages readers reacted to, best first. Half of the
// visits show one, so that readers meet on the same passages.
export function passageStream(
  books,
  load,
  random = Math.random,
  popular = async () => [],
) {
  const queue = books.map((book) => ({
    book,
    parts: shuffle(Array(Math.ceil(book.count * 0.6)).keys(), random),
    pool: [],
    used: new Set(),
  }));
  return async function next() {
    while (queue.length) {
      const entry = queue[0];
      const { book, parts, pool, used } = entry;
      const last = Math.ceil(book.count * 0.6);
      const fresh = (p) => !used.has(p.part + "/" + p.at);
      let pick;
      const liked = (await popular(book)).find(
        (p) => p.part < last && fresh(p),
      );
      if (liked && random() < 0.5) {
        const { part, at } = liked;
        const found = passagesOf(await load(book, part)).find(
          (p) => p.at === at,
        );
        if (found) pick = { ...found, part };
        else used.add(part + "/" + at);
      }
      while (!pick && parts.length) {
        const part = parts.at(-1);
        const passages = shuffle(passagesOf(await load(book, part)), random)
          .map((p) => ({ ...p, part }))
          .filter(fresh);
        parts.pop();
        pick = passages.pop();
        pool.push(...passages);
      }
      while (!pick && pool.length) {
        const [p] = pool.splice(Math.floor(random() * pool.length), 1);
        if (fresh(p)) pick = p;
      }
      queue.shift();
      if (!pick) continue;
      used.add(pick.part + "/" + pick.at);
      queue.push(entry);
      return { book, ...pick };
    }
    return null;
  };
}
