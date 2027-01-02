const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const errors = [],
    host = "http://127.0.0.1:4273";
  let p = await b.newPage({ viewport: { width: 1360, height: 940 } });
  p.setDefaultTimeout(process.env.CI ? 15000 : 4200);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("requestfailed", (r) =>
    console.warn(new URL(r.url()).pathname, r.failure()?.errorText),
  );
  const click = (s) => p.click(s),
    btn = (t) => p.getByRole("button", { name: t, exact: true }).click(),
    fill = (s, t) => p.fill(s, t);
  try {
    await require("./open-feed.cjs")(p, host);
    await p.waitForTimeout(300);
    for (const width of [1360, 768, 320, 390]) {
      await p.setViewportSize({ width, height: width < 500 ? 844 : 960 });
      await p.waitForTimeout(150);
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
      console.log(
        width,
        await p.evaluate(() => [
          document.body.scrollWidth,
          document.querySelector("nav").offsetHeight,
          getComputedStyle(document.querySelector("#publish")).backgroundColor,
        ]),
      );
      await p.screenshot({ path: "work/view" + width + ".png" });
    }
    assert.equal(await p.locator(".entry").count(), 9);
    assert.equal(await p.locator("#catalog select").count(), 0);
    await click(".entry .name");
    await p.waitForSelector("#authorPage h1:has-text('윤서진')");
    assert.equal(await p.locator(".entry").count(), 1);
    await click(".follow");
    await p.reload();
    await p.waitForSelector('.follow[aria-pressed="true"]');
    await click('a[href="#following"]');
    await p.waitForSelector("#subscribedAuthors a");
    assert.equal(await p.locator(".entry").count(), 1);
    await click("#subscribedAuthors a");
    await click('.follow[aria-pressed="true"]');
    await p.waitForSelector('.follow[aria-pressed="false"]');
    await click(".entry .visual");
    await p.waitForSelector("#reader[open]");
    await p.evaluate(() => history.back());
    await p.waitForSelector("#reader", { state: "hidden" });
    assert.ok(p.url().endsWith("#author/s0"));
    await p.evaluate(() => history.back());
    await p.waitForSelector("#grid .empty");
    await click('a[href="#home"]');
    await p.waitForFunction(
      () => document.querySelectorAll(".entry").length === 9,
    );
    await click(".entry .bookmark");
    await click('a[href="#library"]');
    await p.waitForFunction(
      () => document.querySelectorAll(".entry").length === 1,
    );
    await require("./motion.cjs")(p);
    await click(".card");
    await p.waitForSelector("article p");
    assert.equal(await p.getAttribute("#reader", "data-columns"), "1");
    assert.equal(await p.isVisible("#viewMode"), false);
    assert.match(await p.innerText("#reader small"), /^1 /);
    await p.screenshot({ path: "work/reader-narrow.png" });
    // Widening the window brings back two pages.
    await p.setViewportSize({ width: 800, height: 600 });
    await p.waitForSelector('#reader[data-columns="2"]');
    assert.equal(await p.locator("#toc option").count(), 10);
    assert.equal(await p.getAttribute("#reader", "data-columns"), "2");
    assert.match(await p.innerText("#reader small"), /^1–2 /);
    await click("#next");
    await p.waitForSelector("#reader.quiet");
    assert.equal(
      await p.locator("#toc").evaluate((e) => e.parentElement.inert),
      true,
    );
    assert.match(await p.innerText("#reader small"), /^3(–4)? /);
    const spread = await p.innerText("#reader small");
    await click("article");
    await click('[data-columns="1"]');
    assert.equal(
      await p
        .locator("article")
        .evaluate((e) => getComputedStyle(e).columnCount),
      "1",
    );
    await click('[data-columns="2"]');
    assert.equal(await p.innerText("#reader small"), spread);
    await p.keyboard.press("ArrowLeft");
    assert.match(await p.innerText("#reader small"), /^1–2 /);
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForSelector('#reader[data-columns="1"]');
    assert.match(await p.innerText("#reader small"), /^1 /);
    await click("article");
    await p.selectOption("#toc", "9");
    await p.waitForSelector("#reader.quiet");
    // A short final chapter can fit on one page. Next would finish the book.
    if ((await p.innerText("#next")).includes("다음"))
      await p.keyboard.press("ArrowRight");
    // The dialog loses [open] before its asynchronous close handler runs.
    await p.evaluate(
      () =>
        new Promise((resolve) => {
          document
            .querySelector("#reader")
            .addEventListener("close", () => resolve(), { once: true });
          history.back();
        }),
    );
    await p.waitForSelector("#reader", { state: "hidden" });
    assert.ok(p.url().endsWith("#library"));
    await p.evaluate(() => history.forward());
    await p.waitForSelector("#reader[open] article p");
    assert.equal(await p.inputValue("#toc"), "9");
    await click("#reader [data-close]");
    await p.waitForFunction(() => !history.state?.reading);
    // Opened three times so far, by the same reader. Shown from a hundred.
    const views = await (await p.request.get(host + "/api/views")).json();
    assert.equal(views.s0, 1);
    assert.equal(await p.locator(".views").count(), 0);
    const popular = await b.newPage();
    await popular.route("**/api/views", (route) =>
      route.fulfill({ json: { s0: 100, s1: 99 } }),
    );
    await popular.goto(host);
    await popular.waitForSelector(".views");
    assert.deepEqual(await popular.locator(".views").allInnerTexts(), [
      "조회 100",
    ]);
    await popular.close();
    await click(".entry .bookmark");
    await click('a[href="#home"]');
    await p.waitForFunction(
      () => document.querySelectorAll(".entry").length === 9,
    );
    await p.waitForSelector(".reason");
    assert.notEqual(
      await p.locator(".entry strong").first().innerText(),
      "숲의 안쪽",
    );
    await click('.card:has-text("숲의 안쪽")');
    await p.waitForSelector("article p");
    for (let i = 0; i < 40 && (await p.locator("#reader").isVisible()); i++)
      await p.keyboard.press("ArrowRight");
    await btn("다음 글 읽기");
    await p.waitForSelector("#reader[open] article p");
    assert.ok(!(await p.innerText("#reader strong")).includes("숲의 안쪽"));
    await p.keyboard.press("Escape");
    await click('a[href="#history"]');
    await p.waitForSelector(".remove");
    await click('a[href="#home"]');
    await fill("#search input", "지구로 보낸");
    assert.equal(await p.innerText(".entry strong"), "궤도 밖에서");
    await fill("#search input", "");
    await click('a[href="#history"]');
    await p
      .locator(".entry")
      .filter({ hasText: "숲의 안쪽" })
      .locator(".remove")
      .click();
    await btn("삭제");
    await click('a[href="#home"]');
    await p.waitForSelector("#feedTitle", { state: "hidden" });
    assert.equal(await p.locator(".reason").count(), 0);
    await p.selectOption("#theme", "dark");
    await p.screenshot({ path: "work/dark.png" });
    await p.selectOption("#theme", "light");
    const name = "test" + Date.now(),
      password = "example-test-1234";
    await click("#account");
    const field = await p.locator("#panel [name=name]").boundingBox();
    await p.mouse.move(field.x + 20, field.y + 10);
    await p.mouse.down();
    await p.mouse.move(10, 10);
    await p.mouse.up();
    assert.ok(await p.isVisible("#panel"), "Drag out of a field keeps login");
    await p.mouse.click(10, 10);
    await p.waitForSelector("#panel", { state: "hidden" });
    const url = p.url();
    await p.waitForFunction(() => !history.state?.panel);
    await click("#account");
    await p.goBack();
    await p.waitForSelector("#panel", { state: "hidden" });
    assert.equal(p.url(), url, "Back closes the panel and stays on the page");
    await click("#publish");
    await btn("회원가입");
    const height = () =>
      p.evaluate(() => document.querySelector("#panel").scrollHeight);
    const before = await height();
    await fill("#panel [name=name]", "a!");
    await fill("[name=password]", "12345");
    await btn("회원가입");
    assert.match(await p.innerText("#field-name-error"), /3~32자/);
    assert.match(await p.innerText("#field-password-error"), /6자 이상/);
    assert.equal(await height(), before, "Errors move nothing");
    await fill("#panel [name=name]", name);
    assert.equal(await p.textContent("#field-name-error"), "");
    await fill("[name=password]", password);
    await btn("회원가입");
    assert.equal(
      await p.evaluate(() => document.activeElement.type),
      "checkbox",
      "A missing consent gets the focus",
    );
    assert.equal(await height(), before, "Missing consents move nothing");
    await fill("#panel input[name=name]", name);
    await fill("[name=password]", password);
    for (const box of await p.locator("#panel input[type=checkbox]").all())
      await box.check();
    await btn("회원가입");
    await p.waitForSelector("#panel code");
    const second = await b.newPage();
    await second.goto(host);
    await second.click("#account");
    await second.click("#panel button:text-is('회원가입')");
    await second.fill("#panel [name=name]", name);
    await second.fill("#panel [name=password]", password);
    for (const box of await second.locator("#panel input[type=checkbox]").all())
      await box.check();
    await second.click("#panel form button");
    await second.waitForSelector("#field-name-error:has-text('이미 사용 중')");
    await second.close();
    const code = await p.innerText("#panel code");
    assert.equal(code.length, 32);
    await p.mouse.click(10, 10);
    await p.waitForTimeout(300);
    assert.ok(await p.isVisible("#panel"), "Recovery code stays open");
    await p.goBack();
    await p.waitForFunction(() => history.state?.panel);
    assert.ok(await p.isVisible("#panel code"), "Back keeps the code open");
    await btn("보관했어요");
    const pdfPage = await b.newPage();
    await pdfPage.setContent(
      "<h1>Chapter 1</h1><p>Test PDF</p><h1>Chapter 2</h1><p>Second</p>",
    );
    const pdf = await pdfPage.pdf();
    await pdfPage.close();
    await p.setInputFiles("#file", {
      name: "proof.pdf",
      mimeType: "application/pdf",
      buffer: pdf,
    });
    await p.waitForSelector('#preview:has-text("Chapter 2")', {
      state: "attached",
    });
    await p.setInputFiles("#file", {
      name: "테스트.md",
      mimeType: "text/plain",
      buffer: Buffer.from(
        "# 첫 장\n" +
          "첫 장의 문장입니다. ".repeat(5000) +
          "\n# 두 번째 장\n마지막 문장입니다.",
      ),
    });
    await fill("[name=author]", name);
    await p.setInputFiles("#photo", "tests/fixtures/cover.webp");
    await p.check("#rights");
    await p.check("#license");
    await p.waitForTimeout(300);
    await p.screenshot({ path: "work/editor.png" });
    await btn("무료로 출판하기");
    await p.waitForSelector("#editor", { state: "hidden" });
    await fill("#search input", name);
    await click(".entry .name");
    await click(".follow");
    await p.waitForSelector('.follow[aria-pressed="true"]');
    const otherDevice = await b.newPage();
    await otherDevice.goto(host + "/#following");
    await otherDevice.click("#account");
    await otherDevice.fill("#panel [name=name]", name);
    await otherDevice.fill("#panel [name=password]", password);
    await otherDevice.locator("#panel form button").click();
    await otherDevice.waitForSelector("#subscribedAuthors a", {
      timeout: 4000,
    });
    assert.equal(await otherDevice.innerText("#subscribedAuthors a"), name);
    assert.ok(
      await otherDevice
        .locator("#account span")
        .evaluate(
          (e) =>
            (e.textContent = "gypq") &&
            e.clientHeight > 0 &&
            e.scrollHeight <= e.clientHeight,
        ),
      "account name clips descenders",
    );
    await otherDevice.close();
    await btn("소개 수정");
    await fill("[name=bio]", "오늘도 한 문장.");
    await btn("소개 저장");
    await p.waitForSelector("#authorPage .bio:has-text('오늘도 한 문장.')");
    const visitor = await b.newPage();
    await visitor.goto(p.url());
    await visitor.waitForSelector(
      "#authorPage .bio:has-text('오늘도 한 문장.')",
    );
    assert.equal(await visitor.getByText("소개 수정").count(), 0);
    await visitor.close();
    await p.evaluate(() => history.back());
    await p.waitForSelector("#authorPage", { state: "hidden" });
    assert.equal(await p.inputValue("#search input"), name);
    await click(".card");
    await p.waitForSelector("article p");
    await click("#next");
    assert.match(await p.innerText("#reader small"), /^2 /);
    await click("article");
    await p.screenshot({ path: "work/reader.png" });
    const guest = await b.newPage();
    const book = (
      await (await guest.request.get(host + "/api/books")).json()
    )[0];
    await guest.goto(host + "/#read/" + book.id);
    await guest.waitForSelector("article p", {
      timeout: process.env.CI ? 15000 : 3000,
    });
    await guest.evaluate(() => history.back());
    await guest.waitForSelector("#reader", { state: "hidden" });
    assert.ok(guest.url().endsWith("#home"));
    await guest.close();
    await p.selectOption("#toc", { index: 1 });
    await p.waitForSelector("text=마지막 문장입니다.");
    await p.keyboard.press("Escape");
    await click("#account");
    await btn("정보 수정");
    await fill("[name=title]", "두 번째 제목");
    await btn("변경 사항 저장");
    await p.waitForSelector("#editor", { state: "hidden" });
    await click("#account");
    await btn("로그아웃");
    await p.waitForSelector("#account[aria-label=로그인]");
    await click("#account");
    await btn("비밀번호를 잊었어요");
    await fill("[name=name]", name);
    await fill("[name=code]", code);
    await fill("[name=password]", password + "1");
    await btn("비밀번호 재설정");
    await btn("보관했어요");
    await click('a[href="#library"]');
    await click(".card");
    await p.waitForSelector("text=마지막 문장입니다.");
    await p.keyboard.press("Escape");
    await click("#account");
    await btn("삭제");
    await btn("영구 삭제");
    await p.waitForSelector("text=출판한 책 0권");
    await btn("회원 탈퇴");
    await fill("[name=confirm]", name);
    await fill("[name=password]", password + "1");
    await btn("계정과 출판물 영구 삭제");
    await p.waitForSelector("#account[aria-label=로그인]");
    await p
      .getByRole("link", { name: "AI에서 읽고 쓰기", exact: true })
      .click();
    await p.waitForSelector("#address:has-text('" + host + "/mcp')");
    assert.deepEqual(errors, []);
    console.log("browser OK");
  } catch (e) {
    console.error(errors, e);
    await p.screenshot({ path: "work/failure.png" });
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
