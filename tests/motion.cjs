const assert = require("node:assert/strict");

// Pause on insertion rather than racing the duration on a busy CI runner.
module.exports = async function checkMotion(p) {
  const size = p.viewportSize();
  await p.setViewportSize({ width: 800, height: 600 });
  await p.emulateMedia({ reducedMotion: "no-preference" });
  await p.evaluate(() => {
    const paper = document.querySelector(".paper");
    const observer = new MutationObserver(() => {
      const stage = paper.querySelector(".book-motion");
      if (!stage) return;
      for (const a of stage.getAnimations({ subtree: true })) a.pause();
    });
    observer.observe(paper, { childList: true });
    window.stopWatchingPaper = () => observer.disconnect();
  });
  await p.click(".card");
  const stack = p.locator(".book-motion");
  await stack.waitFor();
  assert.equal(
    await stack.locator(".board .coverTitle").textContent(),
    await p.locator(".card .coverTitle").textContent(),
  );
  assert.equal(
    await stack.locator(".verso h2").textContent(),
    await p.locator("article h2").textContent(),
  );
  const visible = await stack.evaluate((stage) => {
    for (const a of stage.getAnimations({ subtree: true })) a.currentTime = 475;
    return [".board", ".book-block", ".fore-edge", ".foot"].every(
      (selector) => {
        const r = stage.querySelector(selector).getBoundingClientRect();
        return (
          r.width > 1 &&
          r.height > 1 &&
          r.left >= 0 &&
          r.top >= 0 &&
          r.right <= innerWidth &&
          r.bottom <= innerHeight
        );
      },
    );
  });
  assert.ok(visible, "both pages and the cut edges fit in the opening shot");
  const oldRight = await stack.locator(".book-block .print-area").textContent();
  assert.ok(oldRight.trim());
  await p.keyboard.press("ArrowRight");
  const leaf = stack.locator(".bend").first();
  assert.equal(
    await leaf.locator(".leaf-face:not(.verso) .print-area").textContent(),
    oldRight,
  );
  const back = await leaf.locator(".verso .print-area").textContent();
  assert.ok(back.trim() && back !== oldRight);
  assert.equal(await stack.count(), 1);
  // Reverse partway through without replacing the surface or skipping a frame.
  const reversed = await stack.evaluate((stage) => {
    const tracks = stage.getAnimations({ subtree: true });
    for (const a of tracks) a.currentTime = 205;
    document.querySelector("#prev").click();
    const same =
      stage.isConnected &&
      tracks.every((a) => a.playbackRate < 0 && a.currentTime === 205);
    document.querySelector("#next").click();
    return same && stage.isConnected && tracks.every((a) => a.playbackRate > 0);
  });
  assert.ok(reversed);
  await p.evaluate(() => window.stopWatchingPaper());
  await p.emulateMedia({ reducedMotion: "reduce" });
  await stack.waitFor({ state: "detached" });
  await p.keyboard.press("ArrowLeft");
  assert.equal(await stack.count(), 0);
  assert.match(await p.innerText("#reader small"), /^1–2 /);
  await p.evaluate(() => history.back());
  await p.waitForSelector("#reader", { state: "hidden" });
  await p.setViewportSize(size);
  await p.emulateMedia({ reducedMotion: "no-preference" });
};
