import assert from "node:assert/strict";
import { originals } from "../public/originals.js";
import { passagesOf, passageStream } from "../public/passages.js";

const sentence = "창밖으로 오래된 나무가 보이는 방에서 그는 편지를 읽었다.";
const wrapped = [
  "첫 문장은 여기에서 끝나지 않고 다음 줄로",
  "이어진다. " + sentence + " " + sentence,
  "",
  "* * *",
  sentence + " " + sentence,
].join("\n");
const found = passagesOf(wrapped);
// Never starts in the middle of a wrapped sentence, and skips ornaments.
assert.equal(found[0].at, 0);
assert.ok(found[0].text.includes("다음 줄로 이어진다."));
assert.ok(found.every((p) => p.at !== 1 && !p.text.startsWith("*")));
// `at` indexes the non-empty lines, as the reader renders them.
assert.ok(
  found.every((p) =>
    wrapped.split("\n").filter(Boolean)[p.at].startsWith(p.text.slice(0, 10)),
  ),
);
assert.deepEqual(passagesOf("마침표 없는 글 ".repeat(100)), []);
const long = passagesOf(sentence.concat(" ").repeat(50))[0];
assert.ok(long.text.length <= 180 && long.text.endsWith("."));

const load = async (b, n) => {
  const { default: text } = await import(`../public/books/${b.id}.js`);
  const section = text.trim().split(/^# /m)[n + 1];
  return section.slice(section.indexOf("\n") + 1);
};
const next = passageStream(originals, load);
const seen = new Set(),
  sizes = [];
for (let item, i = 0; (item = await next()); i++) {
  const key = [item.book.id, item.part, item.at].join("/");
  assert.ok(!seen.has(key), "repeated " + key);
  seen.add(key);
  sizes.push(item.text.length);
  assert.ok(item.part < 6, "passage gives away the ending");
  if (i < 27) assert.equal(item.book.id, originals[i % 9].id);
}
assert.ok(seen.size > 100);
assert.ok(Math.min(...sizes) >= 60 && Math.max(...sizes) <= 180);

// A failed request does not lose the passage it was fetching.
let offline = true;
const resumed = passageStream([originals[0]], async (b, n) => {
  if (offline) throw Error("offline");
  return load(b, n);
});
await assert.rejects(resumed());
offline = false;
assert.equal((await resumed()).book.id, "s0");
// Withdrawn books are skipped.
assert.equal(await passageStream([originals[0]], async () => "")(), null);
// Popular passages come first, never repeat, and stay clear of the ending.
const [popular] = passagesOf(await load(originals[0], 2)).slice(-1);
const reacted = passageStream(
  [originals[0]],
  load,
  () => 0,
  async () => [
    { part: 9, at: 0 },
    { part: 3, at: 9999 },
    { part: 2, at: popular.at },
  ],
);
await reacted(); // The unknown paragraph is dropped here.
const first = await reacted();
assert.deepEqual([first.part, first.at], [2, popular.at]);
const rest = new Set();
for (let item; (item = await reacted());) {
  const key = item.part + "/" + item.at;
  assert.ok(!rest.has(key) && key !== "2/" + popular.at);
  rest.add(key);
}
console.log("passages OK", seen.size);
