// An AI app's sign-in, from the consent page to the account screen.
const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict"),
  { createHash, randomUUID } = require("node:crypto");
(async () => {
  const b = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const host = "http://127.0.0.1:4273",
    callback = "http://localhost:9/callback",
    errors = [];
  try {
    const p = await b.newPage({ viewport: { width: 390, height: 844 } });
    p.setDefaultTimeout(process.env.CI ? 15000 : 4200);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.route(callback + "**", (r) => r.fulfill({ body: "ok" }));
    const post = (path, data) =>
      p.request.post(host + path, { headers: { "X-Yeobaek": "1" }, data });
    const password = randomUUID();
    await post("/api/signup", { name: "ai_writer", password, agreed: true });
    await post("/api/logout", {});
    const { client_id } = await (
      await post("/oauth/register", {
        client_name: "<b>시험 앱</b>",
        redirect_uris: ["http://localhost/callback"],
      })
    ).json();
    const verifier = randomUUID() + randomUUID();
    const query = new URLSearchParams({
      client_id,
      redirect_uri: callback,
      response_type: "code",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state: "s",
    });
    const page = host + "/authorize.html?" + query;
    await p.goto(host + "/authorize.html");
    await p.waitForSelector("#error:has-text('다시 연결')");
    assert.ok(await p.locator("#request").isHidden());

    await p.goto(page);
    await p.waitForSelector("#login");
    assert.equal(await p.textContent("#name"), "<b>시험 앱</b>");
    assert.ok(await p.locator("#local").isVisible());
    await p.fill("[name=name]", "ai_writer");
    await p.fill("[name=password]", "x".repeat(12));
    await p.click("#login button");
    await p.waitForSelector("#error:not(:empty)");
    await p.fill("[name=password]", password);
    await p.click("#login button");
    await p.waitForSelector("#consent");
    assert.equal(await p.textContent("#user"), "ai_writer");
    assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth),
      390,
    );
    await p.screenshot({ path: "work/authorize.png", fullPage: true });
    await p.click("#consent .ds-btn--primary");
    assert.ok(p.url().startsWith(host), "consent needs the checkbox");
    await p.click("#deny");
    await p.waitForURL(/error=access_denied/);

    await p.goto(page);
    await p.check("#consent input");
    await p.click("#consent .ds-btn--primary");
    await p.waitForURL(/code=/);
    const code = new URL(p.url()).searchParams.get("code");
    const reply = await p.request.post(host + "/oauth/token", {
      form: {
        grant_type: "authorization_code",
        client_id,
        code,
        redirect_uri: callback,
        code_verifier: verifier,
      },
    });
    assert.equal(reply.status(), 200);

    await p.goto(host);
    await p.waitForFunction(() =>
      document.querySelector("#account").textContent.includes("ai_writer"),
    );
    await p.click("#account");
    await p.waitForSelector("#panel :text('글을 올릴 수 있는 AI 앱')");
    await p.screenshot({ path: "work/connections.png" });
    await p.getByRole("button", { name: "연결 끊기" }).click();
    await p.waitForSelector("#panel :text('글을 올릴 수 있는 AI 앱')", {
      state: "detached",
    });
    await post("/api/delete-account", { confirm: "ai_writer", password });
    assert.deepEqual(errors, []);
    console.log("Authorize OK");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
