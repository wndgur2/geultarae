// Only retry the initial, read-only visit. Never replay user actions.
module.exports = async function openFeed(page, host) {
  const pending = new Set();
  const track = (r) => pending.add(r);
  const done = (r) => pending.delete(r);
  page.on("request", track);
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  try {
    const timeout = process.env.CI ? 30000 : 15000;
    for (let attempt = 0; ; attempt++) {
      try {
        await page.goto(host, { waitUntil: "domcontentloaded", timeout });
        await page.waitForSelector(".card", { timeout });
        return;
      } catch (error) {
        if (attempt || error.name !== "TimeoutError") throw error;
        console.warn(
          "Feed startup timed out. Retrying once.",
          [...pending].map((r) => new URL(r.url()).pathname),
        );
      }
    }
  } finally {
    page.off("request", track);
    page.off("requestfinished", done);
    page.off("requestfailed", done);
  }
};
