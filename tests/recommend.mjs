import assert from "node:assert/strict";
import { originals } from "../public/originals.js";
import { buildIndex, rank, homeFeed } from "../public/recommend.js";

const now = 1700000000000;
const read = (id, pos = [0, 0, 2], age = 0) => ({
  id,
  pos,
  time: now - age * 86400000,
});
const index = buildIndex(originals);
const recommend = (history, following = []) =>
  rank(index, history, new Set(following), now);
assert.deepEqual(recommend([]), []);
assert.deepEqual(recommend([read("s6", [0, 0])]), []);
assert.equal(recommend([read("s6", [0, 0, 1])])[0].book.id, "s8");
assert.equal(recommend([read("s6", [8, 0.7])])[0].book.id, "s8");
assert.equal(recommend([read("s1")])[0].book.id, "s7");
assert.equal(
  recommend([read("s6"), read("s7", [0, 0, 2], 365)])[0].book.id,
  "s8",
);
assert.equal(recommend([read("s6", [0, 0, 1]), read("s7")])[0].book.id, "s1");
assert.equal(recommend([], ["s3"])[0].book.id, "s3");
assert.equal(
  recommend([read("s3")], ["s3"]).some((p) => p.book.id === "s3"),
  false,
);
assert.deepEqual(recommend(originals.map((b) => read(b.id))), []);
assert.deepEqual(recommend([read("hidden")]), []);
const picks = recommend([read("s1"), read("s2")]);
assert.ok(picks.every((p) => p.reason && !["s1", "s2"].includes(p.book.id)));
assert.equal(new Set(homeFeed(originals, picks).map((b) => b.id)).size, 9);
const many = Array.from({ length: 10000 }, (_, i) => ({
  id: "b" + i,
  authorId: "a" + (i % 400),
  title: "나의 여행 " + i,
  genre: i % 3 ? "여행" : "소설",
  excerpt: "바닷가 작은 마을의 부두에 내려 여행을 시작한다.",
  count: 10,
}));
const start = performance.now(),
  large = buildIndex(many),
  built = performance.now();
const sample = Array.from({ length: 100 }, (_, i) => read("b" + i));
const durations = [];
for (let i = 0; i < 25; i++) {
  const t = performance.now();
  const list = rank(large, sample, new Set(["a3"]), now);
  durations.push(performance.now() - t);
  assert.equal(list.length, 6);
  assert.equal(list[0].book.authorId, "a3");
  assert.ok(new Set(list.map((r) => r.book.authorId)).size > 1);
  assert.ok(list.every((r) => Number(r.book.id.slice(1)) >= 100));
}
console.log(
  "10k synthetic books, index ms",
  Math.round(built - start),
  "rank p95 ms",
  Math.ceil(durations.sort((a, b) => a - b)[23]),
);
