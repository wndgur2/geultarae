import assert from "node:assert/strict";
import { originals } from "../public/originals.js";
const base = "http://127.0.0.1:4273";
const modern = "2026-07-28";
let next = 0;
async function post(message, headers = {}) {
  const response = await fetch(base + "/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: typeof message === "string" ? message : JSON.stringify(message),
  });
  const text = await response.text();
  return { status: response.status, body: text && JSON.parse(text) };
}
const legacy = (method, params, version = "2025-11-25") =>
  post(
    { jsonrpc: "2.0", id: ++next, method, params },
    version ? { "MCP-Protocol-Version": version } : {},
  );
function current(method, params = {}, headers = {}, meta = {}) {
  const _meta = {
    "io.modelcontextprotocol/protocolVersion": modern,
    "io.modelcontextprotocol/clientCapabilities": {},
    ...meta,
  };
  return post(
    { jsonrpc: "2.0", id: ++next, method, params: { ...params, _meta } },
    {
      "MCP-Protocol-Version": modern,
      "Mcp-Method": method,
      ...(params.name && { "Mcp-Name": params.name }),
      ...headers,
    },
  );
}
async function tool(name, args, failed = false) {
  const { status, body } = await current("tools/call", {
    name,
    arguments: args,
  });
  assert.equal(status, 200);
  assert.equal(body.result.isError, failed, body.result.content[0].text);
  return body.result.content[0].text;
}

// Clients that open with initialize
const hello = await legacy(
  "initialize",
  { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: {} },
  "",
);
assert.equal(hello.body.result.protocolVersion, "2025-06-18");
assert.ok(hello.body.result.capabilities.tools);
const later = await legacy("initialize", { protocolVersion: "2099-01-01" }, "");
assert.equal(later.body.result.protocolVersion, "2025-11-25");
const initialized = { jsonrpc: "2.0", method: "notifications/initialized" };
assert.deepEqual(await post(initialized), { status: 202, body: "" });
assert.deepEqual((await legacy("ping")).body.result, {});
const names = ["search_books", "get_book", "read_book"];
const listed = (await legacy("tools/list")).body.result;
assert.deepEqual(
  listed.tools.map((t) => t.name),
  names,
);
assert.equal(listed.resultType, undefined);
assert.equal((await legacy("nope")).body.error.code, -32601);
assert.equal((await legacy("tools/list", {}, "1999-01-01")).status, 400);

// Stateless clients
const discovered = (await current("server/discover")).body.result;
assert.deepEqual(discovered.supportedVersions, [modern]);
assert.equal(discovered.resultType, "complete");
const tools = (await current("tools/list")).body.result;
assert.equal(tools.cacheScope, "public");
assert.ok(tools.ttlMs > 0);
const refused = async (code, status, reply) => {
  const { status: actual, body } = await reply;
  assert.equal(body.error.code, code);
  assert.equal(actual, status);
};
await refused(-32601, 404, current("ping"));
await refused(-32020, 400, current("tools/list", {}, { "Mcp-Method": "x" }));
const search = { name: "search_books", arguments: {} };
await refused(-32020, 400, current("tools/call", search, { "Mcp-Name": "x" }));
const encoded = `=?base64?${Buffer.from("search_books").toString("base64")}?=`;
const decoded = await current("tools/call", search, { "Mcp-Name": encoded });
assert.equal(decoded.status, 200);
const future = "2099-01-01";
await refused(
  -32022,
  400,
  current(
    "tools/list",
    {},
    { "MCP-Protocol-Version": future },
    { "io.modelcontextprotocol/protocolVersion": future },
  ),
);
await refused(
  -32602,
  400,
  current(
    "tools/list",
    {},
    {},
    {
      "io.modelcontextprotocol/clientCapabilities": undefined,
    },
  ),
);
await refused(-32602, 200, current("tools/call", { name: "nope" }));
await refused(-32700, 400, post("{"));
await refused(-32600, 400, post([initialized]));
const elsewhere = await post(initialized, { Origin: "https://example.com" });
assert.equal(elsewhere.status, 403);
assert.equal((await post(initialized, { Origin: base })).status, 202);
const got = await fetch(base + "/mcp");
assert.equal(got.status, 405);
assert.equal(got.headers.get("allow"), "POST");

// Bundled books
assert.match(await tool("search_books", { query: "숲 윤서진" }), /id: s0\n/);
assert.match(await tool("search_books", { query: "없는낱말" }), /없어요/);
const travel = await tool("search_books", { genre: "여행" });
assert.match(travel, /#read\/s6/);
assert.doesNotMatch(travel, /id: s0\n/);
await tool("search_books", { genre: "시" }, true);
for (const { id, title, count, excerpt } of originals) {
  assert.ok((await tool("get_book", { id })).includes(`《${title}》`));
  const first = await tool("read_book", { id });
  assert.ok(first.includes(excerpt.slice(0, 20)), id);
  assert.match(await tool("read_book", { id, part: count }), /마지막/);
}
for (const part of [0, 11, -1, 1.5, "1"])
  await tool("read_book", { id: "s0", part }, true);
await tool("get_book", { id: "../main" }, true);
await tool("read_book", {}, true);

// Uploaded books stay closed until the author opens them
let cookie = "";
async function api(path, data, headers = {}) {
  const response = await fetch(base + "/api/" + path, {
    method: "POST",
    headers: { Cookie: cookie, "X-Yeobaek": "1", ...headers },
    body: typeof data === "string" ? data : JSON.stringify(data),
  });
  const value = await response.json();
  assert.equal(response.status, 200, path + " " + value.error);
  cookie ||= response.headers.get("set-cookie").split(";")[0];
  return value;
}
const password = crypto.randomUUID();
await api("signup", { name: "mcp_author", password });
const secret = "봉투 안에는 열쇠가 있었다.";
const { id } = await api("import", `# 처음\n${secret}\n# 다음\n끝.`, {
  "X-Format": "md",
});
const meta = {
  id,
  title: "연결 시험",
  author: "시험 작가",
  description: "짧은 소개",
  genre: "기타",
  rights: true,
};
await api("publish", meta);
const everything = async () =>
  (await tool("search_books", { query: "연결 시험" })) +
  (await tool("get_book", { id }));
const closed = await everything();
assert.match(closed, /《연결 시험》 시험 작가/);
for (const hidden of [secret, "짧은 소개", "다음 (part 2)"])
  assert.ok(!closed.includes(hidden), hidden);
assert.match(await tool("search_books", { query: "봉투 열쇠" }), /없어요/);
const denied = await tool("read_book", { id }, true);
assert.ok(denied.includes("#read/" + id) && !denied.includes(secret));
await api("edit", { ...meta, ai: true });
const opened = await everything();
assert.match(opened, /짧은 소개/);
assert.match(opened, /다음 \(part 2\)/);
assert.ok((await tool("read_book", { id })).includes(secret));
assert.match(await tool("read_book", { id, part: 2 }), /마지막[^]*끝\./);
// An app without the checkbox must not change the answer.
await api("edit", meta);
assert.ok((await tool("read_book", { id })).includes(secret));
await api("edit", { ...meta, ai: false });
await tool("read_book", { id }, true);
await api("delete-account", { confirm: "mcp_author", password });
await tool("get_book", { id }, true);
console.log("MCP OK");
