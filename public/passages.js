// Pure selection module for the shorts feed. No DOM, storage or network access.
const min = 60,
  max = 180;
const ended = /[.!?…]["'”’」』)]*$/;
// A line that stands for a picture: this mark, number, width, height, description.
const mark = "\ufffc";
export const pictureOf = (line) => {
  if (!line.startsWith(mark)) return null;
  const [n, width, height, ...alt] = line.slice(1).split(" ");
  return { n: +n, width: +width, height: +height, alt: alt.join(" ") };
};
// Older books also hold lines of invisible characters, which some fonts draw.
export const isBlank = (line) =>
  /^(?:[ \u115f\u1160\u2060\u2800\u3164\ufeff\uffa0]|[\u200b-\u200d])*$/.test(
    line,
  );
const readable = /^["'“‘「『(]?[\p{L}\p{N}]/u;

// Extracted PDF lines can break inside a sentence, so a passage may only start
// after a finished one, also when a picture stands between them. `at` counts the paragraphs as the reader renders them.
export function passagesOf(text) {
  const lines = text.split("\n").filter((line) => !isBlank(line));
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    let last = i - 1;
    while (lines[last]?.startsWith(mark)) last--;
    const before = lines[last]?.trim();
    if (!readable.test(lines[i].trim()) || (before && !ended.test(before)))
      continue;
    let passage = "",
      next = i;
    const more = () => next < lines.length && !lines[next].startsWith(mark);
    while (more() && passage.length < min) {
      const glue = !passage ? "" : ended.test(passage) ? "\n" : " ";
      passage += glue + lines[next++].trim();
    }
    while (more() && passage.length <= max && !ended.test(passage))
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
export function passageStream(books, load, random = Math.random) {
  const queue = books.map((book) => ({
    book,
    parts: shuffle(Array(Math.ceil(book.count * 0.6)).keys(), random),
    pool: [],
  }));
  return async function next() {
    while (queue.length) {
      const entry = queue[0];
      const { book, parts, pool } = entry;
      let pick;
      while (!pick && parts.length) {
        const part = parts.at(-1);
        const passages = shuffle(passagesOf(await load(book, part)), random);
        parts.pop();
        pick = passages.pop();
        if (pick) pick = { ...pick, part };
        pool.push(...passages.map((p) => ({ ...p, part })));
      }
      pick ??= pool.splice(Math.floor(random() * pool.length), 1)[0];
      queue.shift();
      if (!pick) continue;
      queue.push(entry);
      return { book, ...pick };
    }
    return null;
  };
}
