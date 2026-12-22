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
        const { setPassage } = await import("/shorts.js");
        const slide = box.querySelector(".short"),
          quote = slide.querySelector("blockquote"),
          shown = quote.innerText;
        for (let i = 0; i < 9; i++) {
          const { default: text } = await import(`/books/s${i}.js`);
          for (const part of text.trim().split(/^# /m).slice(1))
            for (const x of passagesOf(part.slice(part.indexOf("\n") + 1))) {
              setPassage(quote, x.text);
              if (slide.scrollHeight > slide.clientHeight + 1)
                out.push(`s${i} does not fit: ${x.text}`);
            }
        }
        setPassage(quote, shown.replace(/\n+/g, "\n"));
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
    await p.click("#shortsMore");
    await p.locator("#shortsMenu").getByText("저장하기").click();
    await p.waitForSelector("#shortsMenu", { state: "hidden" });
    await p.click("#shortsMore");
    await p.locator("#shortsMenu").getByText("저장 취소").waitFor();
    await p.keyboard.press("Escape");
    // The same actions sit under the arrows on wide screens.
    await p.setViewportSize({ width: 1360, height: 800 });
    await at(3);
    assert.equal(await p.locator("#shortsMore").isVisible(), false);
    const wide = p.locator(".shortsMove [data-short=save]");
    assert.equal(await wide.getAttribute("aria-pressed"), "true");
    await p.click("[data-step='1']");
    await p.waitForSelector('.shortsMove [aria-pressed="false"]');
    await p.click("[data-step='-1']");
    await p.waitForSelector('.shortsMove [aria-pressed="true"]');
    await p.setViewportSize({ width: 390, height: 700 });
    await at(3);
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

    // A shared link starts at its passage, also on another device.
    await p.click("#shortsMore");
    await p.locator("#shortsMenu").getByText("공유하기").click();
    await p.waitForSelector("text=링크를 복사했어요");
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

    // Phones have no tabs here. Back leaves a shared link for home and
    // otherwise returns to where the reader came from.
    assert.equal(await p.locator("aside").isVisible(), false);
    await p.click("#shortsBack");
    await p.waitForSelector(".card");
    assert.ok(p.url().endsWith("#home"));
    await p.click('a[href="#new"]');
    await p.click('a[href="#shorts"]');
    await p.waitForSelector(".short blockquote");
    await p.click("#shortsBack");
    await p.waitForSelector(".card");
    assert.ok(p.url().endsWith("#new"));

    // A fixed background survives a reload and stays out of the other views.
    const color = () =>
      p
        .locator(".short")
        .first()
        .evaluate((e) => getComputedStyle(e).backgroundColor);
    const scheme = () =>
      p.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
    await p.click('a[href="#shorts"]');
    const tint = await color();
    await p.click("#shortsMore");
    await p.locator("#shortsMenu").getByText("설정").click();
    await p.locator(".pageColors").getByText("검정").click();
    assert.equal(await color(), "rgb(0, 0, 0)");
    await p.keyboard.press("Escape");
    await p.reload();
    await p.waitForSelector(".short blockquote");
    assert.equal(await color(), "rgb(0, 0, 0)");
    assert.equal(await scheme(), "dark");
    await p.click("#shortsBack");
    await p.waitForSelector(".card");
    assert.equal(await scheme(), "light dark");
    await p.click('a[href="#shorts"]');
    await p.click("#shortsMore");
    await p.locator("#shortsMenu").getByText("설정").click();
    await p.locator(".pageColors").getByText("표지 색").click();
    assert.notEqual(await color(), "rgb(0, 0, 0)");
    assert.ok(tint.startsWith("rgb"));
    await p.keyboard.press("Escape");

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
