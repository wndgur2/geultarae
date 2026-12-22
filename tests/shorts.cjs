const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const host = "http://127.0.0.1:4273",
    errors = [];
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const p = await context.newPage();
  // The bundled books have known chapters. Leave out uploads from other tests.
  await context.route("**/api/books", (r) => r.fulfill({ json: [] }));
  p.setDefaultTimeout(process.env.CI ? 15000 : 5000);
  p.on("pageerror", (e) => errors.push(e.message));
  const current = () =>
    p.evaluate(() => {
      const box = document.querySelector("#shorts");
      return Math.round(box.scrollTop / box.clientHeight);
    });
  const at = (n) =>
    p.waitForFunction((n) => {
      const box = document.querySelector("#shorts");
      return (
        box.clientHeight && Math.abs(box.scrollTop - n * box.clientHeight) < 2
      );
    }, n);
  const quote = (n) => p.locator(".short blockquote").nth(n).innerText();
  try {
    await require("./open-feed.cjs")(p, host);
    await p.click('a[href="#shorts"]');
    await p.waitForSelector(".short >> nth=3", { state: "attached" });
    for (const [width, height] of [
      [320, 568],
      [375, 667],
      [390, 844],
      [768, 1024],
      [1360, 800],
    ]) {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(100);
      const problems = await p.evaluate(async () => {
        const box = document.querySelector("#shorts");
        const out = [];
        if (document.documentElement.scrollWidth !== innerWidth)
          out.push("page is wider than the screen");
        if (document.documentElement.scrollHeight > innerHeight)
          out.push("page scrolls behind the feed");
        for (const s of box.querySelectorAll(".short")) {
          if (Math.abs(s.offsetHeight - box.clientHeight) > 1)
            out.push("slide height");
          if (s.scrollHeight > s.clientHeight + 1) out.push("clipped passage");
        }
        // Every bundled passage has to fit, not only the ones shown now.
        const { passagesOf } = await import("/passages.js");
        const slide = box.querySelector(".short"),
          quote = slide.querySelector("blockquote"),
          shown = quote.textContent;
        for (let i = 0; i < 9; i++) {
          const { default: text } = await import(`/books/s${i}.js`);
          for (const part of text.trim().split(/^# /m).slice(1))
            for (const x of passagesOf(part.slice(part.indexOf("\n") + 1))) {
              quote.textContent = x.text;
              if (slide.scrollHeight > slide.clientHeight + 1)
                out.push(`s${i} does not fit: ${x.text}`);
            }
        }
        quote.textContent = shown;
        return out;
      });
      assert.deepEqual(problems, [], width + "x" + height);
      await p.screenshot({ path: `work/shorts${width}.png` });
    }
    await p.setViewportSize({ width: 390, height: 844 });

    // Swiping loads more, and a resize keeps the same passage in view.
    const before = await p.locator(".short").count();
    for (let n = 1; n <= 4; n++) {
      // Key presses here are faster than any reader. Let the next one load.
      await p.waitForSelector(".short >> nth=" + n, { state: "attached" });
      await p.keyboard.press("ArrowDown");
      await at(n);
    }
    await p.waitForFunction(
      (n) => document.querySelectorAll(".short").length > n,
      before,
    );
    await p.keyboard.press("ArrowUp");
    await at(3);
    await p.setViewportSize({ width: 390, height: 700 });
    await at(3);

    // Save, then visit another view and return to the same passage.
    const kept = await quote(3);
    const slide = p.locator(".short").nth(3);
    await slide.locator('[aria-label="나중에 읽기"]').click();
    await p.waitForSelector('.short [aria-label="저장 취소"]');
    await slide.locator(".name").click();
    await p.waitForSelector("#authorPage h1");
    await p.goBack();
    await at(3);
    assert.equal(await quote(3), kept);

    // The reader opens on the page that holds the passage.
    const onScreen = (text) =>
      p.waitForFunction((text) => {
        const article = document.querySelector("#reader[open] article");
        const line = [...(article?.querySelectorAll("p") || [])].find((x) =>
          x.textContent.trim().startsWith(text),
        );
        if (!line) return false;
        const a = article.getBoundingClientRect(),
          r = line.getClientRects()[0];
        return r.left >= a.left - 1 && r.left < a.right;
      }, text);
    await slide.locator(".shortRead").click();
    await onScreen(kept.split("\n")[0].slice(0, 20));
    await p.goBack();
    await p.waitForSelector("#reader", { state: "hidden" });
    await at(3);
    assert.equal(await quote(3), kept);

    // A guest signs up from the like button and the like goes through.
    const like = slide.locator(".shortLike");
    await like.click();
    await p.getByRole("button", { name: "회원가입", exact: true }).click();
    const name = "shorts" + Date.now();
    await p.fill("#panel [name=name]", name);
    await p.fill("#panel [name=password]", "example-test-1234");
    await p.check("#panel input[type=checkbox]");
    await p.locator("#panel form button.ds-btn--primary").click();
    await p.getByRole("button", { name: "보관했어요" }).click();
    await slide.locator('.shortLike[aria-pressed="true"]').waitFor();
    assert.equal(await like.innerText(), "1");
    await at(3);
    assert.equal(await quote(3), kept);

    const talk = slide.locator('[aria-label^="댓글"]');
    await talk.click();
    await p.fill("#panel [name=pen]", "밤독자");
    await p.fill("#panel [name=text]", "<i>오래 남는</i> 문장이에요.");
    await p.screenshot({ path: "work/comment-form.png" });
    await p.getByRole("button", { name: "댓글 남기기" }).click();
    await p.waitForSelector(".comment p");
    assert.equal(
      await p.innerText(".comment p"),
      "<i>오래 남는</i> 문장이에요.",
    );
    assert.equal(await p.inputValue("#panel [name=pen]"), "밤독자");
    await p.screenshot({ path: "work/comments.png" });
    await p.keyboard.press("Escape");
    assert.equal(await talk.innerText(), "1");
    await p.screenshot({ path: "work/shorts-liked.png" });
    await talk.click();
    await p.locator(".comment").getByText("삭제").click();
    await p.locator(".comment").getByText("정말 삭제").click();
    await p.waitForSelector("text=첫 댓글을 남겨 보세요.");
    await p.keyboard.press("Escape");
    await like.click();
    await slide.locator('.shortLike[aria-pressed="false"]').waitFor();
    assert.equal(await like.innerText(), "");
    await p.evaluate(() =>
      fetch("/api/logout", {
        method: "POST",
        headers: { "X-Yeobaek": "1" },
        body: "{}",
      }),
    );

    // A shared link starts at its passage, also on another device.
    await slide.locator('[aria-label="이 대목 링크 복사"]').click();
    const url = await p.evaluate(() => navigator.clipboard.readText());
    assert.match(url, /#shorts\/s\d\/\d\/\d+$/);
    const other = await browser.newPage();
    await other.goto(url);
    await other.waitForSelector(".short blockquote");
    assert.equal(
      await other.locator(".short blockquote").first().innerText(),
      kept,
    );
    await other.close();

    // A book in progress resumes at the bookmark instead of the passage.
    const id = url.match(/#shorts\/(s\d)/)[1];
    await p.evaluate((id) => (localStorage[id] = "[8,0]"), id);
    await p.reload();
    await p.goto(url);
    await p.waitForSelector(".short >> nth=1", { state: "attached" });
    await p
      .locator(".short")
      .first()
      .locator(".shortRead:text-is('이어 읽기')")
      .click();
    await p.waitForSelector("#reader[open] article p");
    assert.equal(await p.inputValue("#toc"), "8");
    await p.goBack();
    await p.waitForSelector("#reader", { state: "hidden" });

    // Losing the connection leaves a way to continue.
    await p.route("**/books/*.js", (r) => r.abort());
    await p.route("**/data/**", (r) => r.abort());
    await p.goto(host + "/#home");
    await p.reload();
    await p.click('a[href="#shorts"]');
    await p.waitForSelector("text=다음 대목을 불러오지 못했어요.");
    await p.unroute("**/books/*.js");
    await p.unroute("**/data/**");
    await p.getByRole("button", { name: "다시 시도" }).click();
    await p.waitForSelector(".short blockquote");
    assert.deepEqual(errors, []);
    console.log("shorts OK", await current());
  } catch (e) {
    console.error(errors, e);
    await p.screenshot({ path: "work/shorts-failure.png" });
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
