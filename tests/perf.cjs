const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 850 },
    });
    const host = "http://127.0.0.1:4273";
    await page.goto(host, { waitUntil: "commit", timeout: 60000 });
    page.setDefaultTimeout(60000);
    await page.waitForSelector(".card");
    const book = (
      await (await page.request.get(host + "/api/books")).json()
    )[0];
    await page.waitForSelector(".entry:has-text('글쓴이')");
    const times = await page.evaluate(async () => {
      const paint = () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
      const time = async (fn) => {
        const t = performance.now();
        await fn();
        await paint();
        return Math.round(performance.now() - t);
      };
      const waitFor = async (ready, message) => {
        const until = performance.now() + 8000;
        while (!ready()) {
          if (performance.now() > until) throw Error(message);
          await new Promise((r) => setTimeout(r, 5));
        }
      };
      const input = document.querySelector("#search input");
      const search = (q) => {
        input.value = q;
        input.dispatchEvent(new Event("input"));
      };
      const searchMs = [],
        openMs = [],
        pageMs = [];
      const feedReady = Math.round(performance.now());
      for (let i = 0; i < 5; i++) {
        searchMs.push(await time(() => search("글쓴이")));
        openMs.push(
          await time(async () => {
            document.querySelector(".card").click();
            await waitFor(
              () =>
                document.querySelector("#reader[open] article p") &&
                !document.querySelector("#next").disabled &&
                document
                  .querySelector("#reader small")
                  .textContent.startsWith("1 /"),
              "first page was not ready",
            );
          }),
        );
        pageMs.push(await time(() => document.querySelector("#next").click()));
        if (
          !document.querySelector("#reader small").textContent.startsWith("2 /")
        )
          throw Error("page did not advance");
        document.querySelector("#prev").click();
        document.querySelector("#reader").close();
        await waitFor(
          () => !history.state?.reading,
          "reader history did not close",
        );
        await paint();
        search("");
        await paint();
      }
      return { feedReady, searchMs, openMs, pageMs };
    });
    console.log("Chrome ms", times);
    const latency = [];
    await Promise.all(
      Array.from({ length: 100 }, async (_, i) => {
        let t = performance.now();
        const r = await fetch(
          host + (i % 2 ? "/data/" + book.id + "/0.txt" : "/api/books"),
        );
        assert.equal(r.status, 200);
        await r.text();
        latency.push(performance.now() - t);
      }),
    );
    latency.sort((a, b) => a - b);
    console.log(
      "100 concurrent GET ms p50/p95",
      Math.round(latency[49]),
      Math.round(latency[94]),
    );
  } finally {
    await browser.close();
  }
})();
