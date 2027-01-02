// Both addresses are answered by the test server, as they are by Caddy.
const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
    executablePath: process.env.CHROME_PATH,
  });
  const from = "https://yeobaek.sam-lee.cloud",
    to = "https://geultarae.leejunghyeok.com",
    context = await browser.newContext(),
    requests = [];
  await context.route(/^https:/, async (r) => {
    const url = new URL(r.request().url());
    requests.push(url.href);
    if (url.pathname === "/empty") return r.fulfill({ body: "" });
    if (url.pathname.startsWith("/api/"))
      return r.fulfill({
        json: url.pathname.endsWith("me")
          ? { name: "", shelf: [], following: [] }
          : [],
      });
    await r.fulfill({
      response: await r.fetch({
        url: "http://127.0.0.1:4273" + url.pathname + url.search,
      }),
    });
  });
  context.setDefaultTimeout(process.env.CI ? 15000 : 5000);
  const p = await context.newPage(),
    kept = () => p.evaluate(() => ({ ...localStorage })),
    fill = async (host, data) => {
      await p.goto(host + "/empty");
      await p.evaluate((data) => {
        localStorage.clear();
        Object.assign(localStorage, data);
      }, data);
    };
  const books = {
    saved: '["s1"]',
    following: '["author-1"]',
    s1: "[3,0.5,1]",
    times1: "1797900000000",
    font: "23",
    readerColumns: "1",
    "ds-theme": "dark",
  };
  try {
    // A shared link opened by a reader who has books on the old address.
    await fill(from, books);
    await p.goto(from + "/#shorts/s2/0/0");
    await p.waitForURL(to + "/#shorts/**");
    await p.waitForSelector(".short");
    assert.deepEqual(await kept(), { ...books, moved: "1" });
    assert.equal(
      await p.evaluate(() => document.documentElement.dataset.theme),
      "dark",
    );
    assert(!requests.some((url) => url.includes("moved")));

    // Later visits must not bring back what was removed since.
    await p.evaluate(() => localStorage.setItem("saved", "[]"));
    await p.goto(from + "/");
    await p.waitForURL(to + "/#home");
    assert.equal((await kept()).saved, "[]");

    // Progress already made on the new address wins; bad values are dropped.
    await fill(to, { s1: "[5,0]", saved: '["s3"]' });
    const link = (data) =>
      to + "/#moved=" + encodeURIComponent(JSON.stringify(data));
    await p.goto(
      link({ ...books, s4: '["<b>",0]', font: "9999", other: "text" }),
    );
    await p.waitForURL(to + "/#home");
    const merged = await kept();
    assert.equal(merged.s1, "[5,0]");
    assert.deepEqual(JSON.parse(merged.saved), ["s3", "s1"]);
    for (const key of ["s4", "font", "other"]) assert(!(key in merged), key);

    // geultarae.sam-lee.cloud sends all it has, its own "moved" mark included.
    await fill(to, {});
    await p.goto(link({ ...books, moved: "1" }) + "#read/s1");
    await p.waitForSelector("#reader[open]");
    assert.equal((await kept()).saved, books.saved);
    assert.equal(new URL(p.url()).hash, "#read/s1");

    // Nothing stored, nothing added to the address.
    await fill(from, {});
    await fill(to, {});
    await p.goto(from + "/#read/s1");
    await p.waitForSelector("#reader[open]");
    assert.equal(new URL(p.url()).origin, to);
    assert(!("moved" in (await kept())));
    console.log("Move OK");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
