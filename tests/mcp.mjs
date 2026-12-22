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
const names = [
  "search_books",
  "get_book",
  "read_book",
  "save_draft",
  "publish_book",
];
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

// Uploaded books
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
await api("signup", { name: "mcp_author", password, agreed: true });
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
  license: true,
};
await api("publish", meta);
const found =
  (await tool("search_books", { query: "연결 시험" })) +
  (await tool("get_book", { id }));
assert.match(found, /《연결 시험》 시험 작가/);
assert.match(found, /짧은 소개/);
assert.match(found, /다음 \(part 2\)/);
assert.match(await tool("search_books", { query: "봉투 열쇠" }), /연결 시험/);
assert.ok((await tool("read_book", { id })).includes(secret));
assert.match(await tool("read_book", { id, part: 2 }), /마지막[^]*끝\./);

// Signing in to publish
const upload = { name: "save_draft", arguments: { text: "# 1장\n첫 문단" } };
const asked = await fetch(base + "/mcp", {
  method: "POST",
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: upload,
  }),
});
assert.equal(asked.status, 401);
const challenge = asked.headers.get("www-authenticate");
const prompt = (await asked.json()).result;
assert.deepEqual(prompt._meta["mcp/www_authenticate"], [challenge]);
const [, metadataUrl] = challenge.match(/resource_metadata="([^"]+)"/);
const json = async (url) => (await fetch(url)).json();
const resource = await json(metadataUrl);
assert.equal(resource.resource, base + "/mcp");
const [issuer] = resource.authorization_servers;
const server = await json(issuer + "/.well-known/oauth-authorization-server");
assert.equal(server.issuer, issuer);
async function register(redirect_uris) {
  const response = await fetch(server.registration_endpoint, {
    method: "POST",
    body: JSON.stringify({ client_name: "시험 앱", redirect_uris }),
  });
  return { status: response.status, ...(await response.json()) };
}
assert.equal((await register(["javascript:alert(1)"])).status, 400);
assert.equal((await register(["http://example.com/"])).status, 400);
const callback = "https://app.example/callback";
const app = await register([callback, "http://localhost/callback"]);
assert.equal(app.status, 201);
const sha = async (text) =>
  Buffer.from(
    await crypto.subtle.digest("SHA-256", Buffer.from(text)),
  ).toString("base64url");
const verifier = crypto.randomUUID() + crypto.randomUUID();
const request = {
  client_id: app.client_id,
  redirect_uri: callback,
  response_type: "code",
  code_challenge: await sha(verifier),
  code_challenge_method: "S256",
  resource: base + "/mcp",
  state: "a b&c",
};
async function denied(status, path, data, headers = {}) {
  const response = await fetch(base + "/api/" + path, {
    method: "POST",
    headers: { Cookie: cookie, "X-Yeobaek": "1", ...headers },
    body: JSON.stringify(data),
  });
  assert.equal(response.status, status, path);
}
assert.deepEqual(await api("authorize", request), {
  name: "시험 앱",
  host: "app.example",
  local: false,
  user: "mcp_author",
});
for (const wrong of [
  { redirect_uri: "https://evil.example/callback" },
  { code_challenge_method: "plain" },
  { code_challenge: "" },
  { resource: "https://evil.example/mcp" },
  { client_id: "x" },
])
  await denied(400, "authorize", { ...request, ...wrong });
const agree = { ...request, allow: true, agreed: true };
await denied(400, "authorize", { ...agree, agreed: false });
await denied(401, "authorize", agree, { Cookie: "" });
await denied(403, "authorize", agree, { "Sec-Fetch-Site": "cross-site" });
const refusal = new URL(
  (await api("authorize", { ...request, allow: false })).redirect,
).searchParams;
assert.equal(refusal.get("error"), "access_denied");
assert.equal(refusal.get("state"), "a b&c");
async function consent() {
  const url = new URL((await api("authorize", agree)).redirect);
  assert.equal(url.origin + url.pathname, callback);
  assert.equal(url.searchParams.get("iss"), issuer);
  assert.equal(url.searchParams.get("state"), "a b&c");
  return url.searchParams.get("code");
}
async function exchange(fields) {
  const response = await fetch(server.token_endpoint, {
    method: "POST",
    body: new URLSearchParams({ client_id: app.client_id, ...fields }),
  });
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  return { status: response.status, ...(await response.json()) };
}
const redeem = (code, fields = {}) =>
  exchange({
    grant_type: "authorization_code",
    code,
    redirect_uri: callback,
    code_verifier: verifier,
    resource: base + "/mcp",
    ...fields,
  });
const spoiled = await consent();
assert.equal(
  (await redeem(spoiled, { code_verifier: "x".repeat(43) })).error,
  "invalid_grant",
);
assert.equal((await redeem(spoiled)).error, "invalid_grant");
const code = await consent();
let tokens = await redeem(code);
assert.equal(tokens.status, 200);
assert.equal((await redeem(code)).error, "invalid_grant");

const act = (name, args, token = tokens.access_token) =>
  current(
    "tools/call",
    { name, arguments: args },
    { Authorization: "Bearer " + token },
  );
async function done(name, args, failed = false) {
  const { status, body } = await act(name, args);
  assert.equal(status, 200);
  assert.equal(body.result.isError, failed, body.result.content[0].text);
  return body.result.content[0].text;
}
assert.equal((await act("search_books", {}, "wrong")).status, 401);

// Rotation
const old = tokens;
const refresh = (refresh_token) =>
  exchange({ grant_type: "refresh_token", refresh_token });
tokens = await refresh(old.refresh_token);
assert.equal(tokens.status, 200);
assert.equal((await refresh(old.refresh_token)).error, "invalid_grant");
assert.equal((await act("search_books", {}, old.access_token)).status, 401);

// Writing
const draftOf = (text) => text.match(/draft: (\w+)/)[1];
const headed = await done("save_draft", {
  text: "# 서문\n소개\n# 본문\n내용",
});
assert.match(headed, /- 서문 .*\n- 본문 /);
const saved = await done("save_draft", { text: "# 1장\n첫 문단" });
const draft = draftOf(saved);
const longer = await done("save_draft", {
  draft,
  text: "이어지는 문단\n# 2장\n" + "가".repeat(100000),
});
assert.equal(draftOf(longer), draft);
assert.match(longer, /모두 2장/);
await done("save_draft", { draft: "0".repeat(32), text: "가" }, true);
await done("save_draft", { text: " " }, true);
const book = {
  draft,
  title: "대화로 낸 책",
  author: "시험 작가",
  genre: "기타",
  rights: true,
  license: true,
};
await done("publish_book", { ...book, license: false }, true);
await done("publish_book", { ...book, genre: "시" }, true);
assert.match(await tool("search_books", { query: "대화로" }), /없어요/);
const published = await done("publish_book", book);
assert.ok(published.includes(`${base}/#read/${draft}`));
assert.equal(await done("publish_book", book), published);
assert.match(await tool("search_books", { query: "대화로" }), /모두 1권/);
assert.match(await tool("read_book", { id: draft }), /첫 문단\n이어지는 문단/);

// Disconnecting
const connections = async () =>
  (
    await fetch(base + "/api/connections", { headers: { Cookie: cookie } })
  ).json();
const [connection, ...others] = await connections();
assert.equal(others.length, 0);
assert.equal(connection.host, "app.example");
await api("disconnect", { id: connection.id });
assert.deepEqual(await connections(), []);
assert.equal((await act("save_draft", { text: "가" })).status, 401);
assert.equal((await refresh(tokens.refresh_token)).error, "invalid_grant");
tokens = await redeem(await consent());
assert.match(await done("search_books", {}), /대화로 낸 책/);
await api("delete-account", { confirm: "mcp_author", password });
assert.equal((await act("search_books", {})).status, 401);
await tool("get_book", { id }, true);
console.log("MCP OK");
