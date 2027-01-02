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
  signup = (name) => call("signup", "", { name, password, agreed: true });
const author = await signup("author"),
  reader = await signup("reader"),
  admin = await signup("operator");
await call("signup", "", { name: "too_young", password }, 400);
// Six characters are long enough to be checked against the account; five are not.
await call("login", "", { name: "author", password: "가".repeat(5) }, 400);
await call("login", "", { name: "author", password: "가".repeat(6) }, 401);
execFileSync(exe, ["--admin", "operator"]);
for (const name of ["terms", "privacy", "copyright"]) {
  const html = await (await fetch(`${base}/${name}.html`)).text();
  assert.match(html, /class="contact">도움 &lt;help@example.org&gt;</);
  assert.ok(!html.includes("{{"));
}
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
  license: true,
};
await call("publish", reader, meta, 400);
await call("publish", author, { ...meta, rights: false }, 400);
await call("publish", author, { ...meta, license: false }, 400);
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
assert.deepEqual(await call("views"), {});
for (const [who, views] of [
  [reader, 1],
  [reader, 1],
  [author, 2],
  ["", 3],
  ["", 3],
])
  assert.deepEqual(await call("view", who, { id }), { views });
assert.deepEqual(await call("view", "", { id: "s8" }), { views: 1 });
for (const id of ["s9", "0".repeat(32)]) await call("view", "", { id }, 404);
assert.deepEqual(await call("views"), { [id]: 3, s8: 1 });
await call("report", reader, { id, reason: "검토 요청" });
assert.equal((await call("admin", admin)).reports[0].book, id);
await call("moderate", reader, { id, decision: "hide" }, 404);
assert.equal((await call("reports", reader))[0].closed, 0);
await call("appeal", author, { id, reason: "아직 공개 중" }, 404);
await call("moderate", admin, { id, decision: "hide" }, 400);
assert.equal((await body()).status, 200);
const reason = "저작권 침해 신고";
await call("moderate", admin, { id, decision: "hide", reason });
assert.equal((await call("mine", author))[0].hidden, reason);
const [outcome] = await call("reports", reader);
assert.deepEqual([outcome.closed, outcome.visible], [1, 0]);
await call("appeal", reader, { id, reason: "남의 글" }, 404);
await call("appeal", author, { id, reason: "직접 쓴 글" });
assert.ok((await call("mine", author))[0].appealed);
assert.equal((await call("admin", admin)).reports[0].appeal, "직접 쓴 글");
assert.equal((await body()).status, 404);
assert.equal((await call("books")).length, 0);
assert.deepEqual(await call("views"), { s8: 1 });
await call("view", reader, { id }, 404);
await call(profile, "", undefined, 404);
await call("subscribe", reader, subscription, 404);
await call("moderate", admin, { id, decision: "restore" });
assert.equal((await call(profile)).bio, change.bio);
assert.equal((await body()).status, 200);
assert.equal((await call("mine", author))[0].hidden, null);
const backup = resolve(process.env.YB_DATA, "snapshot.db");
execFileSync(exe, ["--backup", backup]);
await call("remove", author, { id });
assert.deepEqual(await call("views"), { s8: 1 });
assert.equal((await body()).status, 404);
assert.equal((await call("me", reader)).shelf.length, 0);
await call("logout", admin, {});
assert.equal((await call("me", admin)).name, "");
assert.equal((await call("books")).length, 0);
console.log("API OK");
