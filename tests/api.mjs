import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
const base = "http://127.0.0.1:4273",
  exe = "target/release/yeobaek";
async function call(path, cookie = "", data, expected = 200, extra = {}) {
  const response = await fetch(base + "/api/" + path, {
    headers: { Cookie: cookie, "X-Yeobaek": "1", ...extra },
    ...(data === undefined
      ? {}
      : {
          method: "POST",
          body: typeof data === "string" ? data : JSON.stringify(data),
        }),
  });
  const value = await response.json();
  assert.equal(response.status, expected, path + " " + value.error);
  if (path === "signup" && expected === 200) {
    const s = response.headers.get("set-cookie");
    assert.match(s, /HttpOnly/);
    return s.split(";")[0];
  }
  return value;
}
const password = "only-for-tests-741",
  signup = (name) => call("signup", "", { name, password });
const author = await signup("author"),
  reader = await signup("reader"),
  admin = await signup("operator");
execFileSync(exe, ["--admin", "operator"]);
await call("import", "", "text", 401, { "X-Format": "txt" });
await call("import", reader, "text", 403, {
  "X-Format": "txt",
  "Sec-Fetch-Site": "cross-site",
});
await call("admin", reader, undefined, 404);
await call("import", reader, "", 400, { "X-Format": "txt" });
const text = "# 하나\n" + "한글 문장입니다.\n".repeat(410000) + "# 둘\n끝";
console.time("import " + Buffer.byteLength(text) + " bytes");
const { id, toc } = await call("import", author, text, 200, {
  "X-Format": "md",
});
console.timeEnd("import " + Buffer.byteLength(text) + " bytes");
assert.deepEqual(toc, ["하나", "둘"]);
const meta = {
  id,
  title: "두 장",
  author: "글쓴이",
  description: "설명",
  genre: "소설",
  rights: true,
};
await call("publish", reader, meta, 400);
await call("publish", author, { ...meta, rights: false }, 400);
console.time("publish");
const book = await call("publish", author, meta);
console.timeEnd("publish");
assert.ok(book.count > 100);
const body = () => fetch(base + "/data/" + id + "/0.txt");
assert.match(await (await body()).text(), /한글/);
const feed = await call("books");
assert.equal(feed.length, 1);
const aid = book.authorId;
assert.match(aid, /^[a-f0-9]{32}$/);
assert.equal(feed[0].authorId, aid);
const subscription = { id: aid, following: true };
await call("subscribe", "", subscription, 401);
await call("subscribe", reader, { id: "s9", following: true }, 404);
await call("subscribe", reader, { id: aid, following: "no" }, 400);
await call("subscribe", reader, subscription);
await call("subscribe", reader, subscription);
assert.deepEqual((await call("me", reader)).following, [aid]);
assert.deepEqual((await call("me", author)).following, []);
await call("subscribe", reader, { ...subscription, following: false });
assert.deepEqual((await call("me", reader)).following, []);
await call("subscribe", reader, { id: "s1", following: true });
assert.deepEqual((await call("me", reader)).following, ["s1"]);
const profile = "authors/" + aid;
const change = { id: aid, bio: "한 문장씩 씁니다." };
await call("profile", "", change, 401);
await call("profile", reader, change, 404);
await call("profile", author, { ...change, bio: "가".repeat(301) }, 400);
await call("profile", author, change);
assert.deepEqual(await call(profile), { bio: change.bio, owner: false });
assert.equal((await call(profile, author)).owner, true);
const shorts = [];
for (const user of [author, reader]) {
  const draft = await call("import", user, "단편 원고입니다.", 200, {
    "X-Format": "txt",
  });
  shorts.push(await call("publish", user, { ...meta, id: draft.id }));
}
assert.equal(shorts[0].authorId, aid);
assert.notEqual(shorts[1].authorId, aid);
await call("edit", author, { ...meta, id: shorts[0].id, author: "다른 필명" });
assert.notEqual(
  (await call("books")).find((b) => b.id === shorts[0].id).authorId,
  aid,
);
await call("remove", author, { id: shorts[0].id });
await call("remove", reader, { id: shorts[1].id });
await call("authors/" + shorts[1].authorId, "", undefined, 404);
assert.equal(feed[0].excerpt.length, 170);
assert.ok(feed[0].chars > 3000000);
await call("edit", reader, meta, 404);
await call("remove", reader, { id }, 404);
await call("sync", reader, { id: "s0", pos: [9, 0.5], saved: true });
assert.equal((await call("me", reader)).shelf[0].pos, "[9,0.5]");
await call("sync", reader, { id: "s0", pos: [10, 0], saved: true }, 400);
await call("sync", reader, { id: "s0", pos: [0, 0, 2], saved: false });
assert.deepEqual(
  JSON.parse((await call("me", reader)).shelf[0].pos),
  [0, 0, 2],
);
await call("sync", reader, { id: "s0", pos: [0, 0, 3], saved: false }, 400);
await call("sync", reader, { id: "s0", pos: null, saved: false });
await call("sync", reader, { id, pos: [2, 0.4], saved: true });
assert.equal((await call("me", reader)).shelf[0].pos, "[2,0.4]");
await call("activity", reader, { id });
await call("report", reader, { id, reason: "검토 요청" });
assert.equal((await call("admin", admin)).reports[0].book, id);
await call("moderate", reader, { id, decision: "hide" }, 404);
await call("moderate", admin, { id, decision: "hide" });
assert.equal((await body()).status, 404);
assert.equal((await call("books")).length, 0);
await call(profile, "", undefined, 404);
await call("subscribe", reader, subscription, 404);
await call("moderate", admin, { id, decision: "restore" });
assert.equal((await call(profile)).bio, change.bio);
assert.equal((await body()).status, 200);
// Likes and comments on passages.
const spot = { id, part: 1, at: 2 };
await call("like", "", { ...spot, on: true }, 401);
await call("like", reader, { ...spot, part: 9999, on: true }, 404);
await call("like", reader, { ...spot, at: -1, on: true }, 404);
await call("like", reader, { ...spot, on: 1 }, 400);
assert.equal((await call("like", reader, { ...spot, on: true })).likes, 1);
assert.equal((await call("like", reader, { ...spot, on: true })).likes, 1);
assert.equal((await call("like", author, { ...spot, on: true })).likes, 2);
assert.equal((await call("like", author, { ...spot, on: false })).likes, 1);
await call("like", reader, { id: "s0", part: 0, at: 0, on: true });
await call("comment", "", { ...spot, name: "독자", text: "좋아요" }, 401);
await call("comment", reader, { ...spot, name: "", text: "좋아요" }, 400);
await call(
  "comment",
  reader,
  { ...spot, name: "독자", text: "가".repeat(301) },
  400,
);
const comment = (user, name, text) =>
  call("comment", user, { ...spot, name, text });
const said = await comment(reader, "독자", "<b>좋은 문장</b>");
const reply = await comment(author, "글쓴이", "고맙습니다.");
const thread = `comments/${id}/1/2`;
assert.deepEqual(await call("reactions/" + id, reader), [
  { part: 1, at: 2, likes: 1, comments: 2, liked: true },
]);
assert.equal((await call("reactions/" + id))[0].liked, false);
const seen = await call(thread);
assert.deepEqual(
  seen.map((c) => [c.name, c.text, c.writer, c.mine, c.removable]),
  [
    ["글쓴이", "고맙습니다.", true, false, false],
    ["독자", "<b>좋은 문장</b>", false, false, false],
  ],
);
assert.ok(!JSON.stringify(seen).includes("reader"), "login name is private");
assert.deepEqual(
  (await call(thread, reader)).map((c) => c.removable),
  [false, true],
);
// The book's writer may remove any comment on it. Other readers may not.
await call("comment-remove", reader, { id: reply.id }, 404);
await call("comment-report", reader, { id: 99999 }, 404);
await call("comment-report", author, { id: said.id });
await call("comment-report", author, { id: said.id });
assert.equal((await call("admin", admin)).comments[0].reports, 1);
await call("comment-dismiss", reader, { id: said.id }, 404);
await call("comment-dismiss", admin, { id: said.id });
assert.equal((await call("admin", admin)).comments.length, 0);
await call("comment-report", author, { id: said.id });
await call("comment-remove", author, { id: said.id });
assert.equal((await call(thread)).length, 1);
assert.equal((await call("admin", admin)).comments.length, 0);
await call("moderate", admin, { id, decision: "dismiss" });
await call("report", reader, { id, reason: "숨김 확인" });
await call("moderate", admin, { id, decision: "hide" });
await call(thread, "", undefined, 404);
await call("reactions/" + id, "", undefined, 404);
await call("moderate", admin, { id, decision: "restore" });
// Leaving removes the reader's reactions, also on bundled books.
const guest = await signup("shortstay");
await call("like", guest, { id: "s1", part: 0, at: 0, on: true });
await call("comment", guest, {
  id: "s1",
  part: 0,
  at: 0,
  name: "손님",
  text: "안녕",
});
await call("delete-account", guest, { confirm: "shortstay", password });
assert.deepEqual(await call("reactions/s1"), []);
const backup = resolve(process.env.YB_DATA, "snapshot.db");
execFileSync(exe, ["--backup", backup]);
await call("remove", author, { id });
assert.equal((await body()).status, 404);
assert.equal((await call("me", reader)).shelf.length, 0);
await call("reactions/" + id, "", undefined, 404);
await call("logout", admin, {});
assert.equal((await call("me", admin)).name, "");
assert.equal((await call("books")).length, 0);
console.log("API OK");
