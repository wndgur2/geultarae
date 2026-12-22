// Pictures and stanzas of a manuscript show in the reader where the author put them.
const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
const host = "http://127.0.0.1:4273";
let cookie = "";
async function call(key, body, format = "") {
  const reply = await fetch(`${host}/api/${key}`, {
    method: "POST",
    headers: { "X-Yeobaek": "1", "X-Format": format, Cookie: cookie },
    body: format ? body : JSON.stringify(body),
  });
  const value = await reply.json();
  assert.ok(reply.ok, value.error);
  cookie = reply.headers.get("set-cookie")?.split(";")[0] ?? cookie;
  return value;
}
const data = async (id, file) => fetch(`${host}/data/${id}/${file}`);
async function publish(draft, title) {
  const details = { title, author: "그림 작가", genre: "소설" };
  await call("publish", {
    id: draft.id,
    ...details,
    rights: true,
    license: true,
  });
  return draft.id;
}

(async () => {
  const b = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const errors = [];
  try {
    const maker = await b.newPage();
    const draw = async (width, height, color) => {
      await maker.setViewportSize({ width, height });
      await maker.setContent(
        `<style>body{margin:0;height:100vh;background:linear-gradient(135deg,${color},white)}</style>`,
      );
      const png = await maker.screenshot();
      return "data:image/png;base64," + png.toString("base64");
    };
    const [wide, tall] = [
      await draw(1200, 800, "teal"),
      await draw(400, 1600, "brown"),
    ];
    const some = "등대의 불빛은 밤마다 바다를 건넜다. ".repeat(12);
    await maker.setContent(
      `<h1>Chapter 1</h1><p>ONE ${some}</p><img width=480 src="${wide}"><p>TWO ${some}</p>
      <img width=8 src="${wide}"><h1 style="break-before:page">Chapter 2</h1><p>THREE</p>
      <img width=100 src="${tall}"><p>FOUR</p>`,
    );
    const pdf = await maker.pdf({ format: "A5" });
    await maker.close();

    const name = "pictures" + Date.now();
    await call("signup", {
      name,
      password: crypto.randomUUID(),
      agreed: true,
    });
    // PDF keeps no order between text and pictures, so it comes from the page.
    let draft = await call("import", pdf, "pdf");
    assert.equal(draft.notice, "그림 2개를 넣었어요.");
    assert.deepEqual(draft.toc, ["Chapter 1", "Chapter 2"]);
    assert.ok(!draft.preview.includes("\ufffc"));
    let id = await publish(draft, "그림 PDF");
    const text = await (await data(id, "0.txt")).text();
    const next = await (await data(id, "1.txt")).text();
    // Poppler may move a word in another font to a line of its own.
    assert.match(
      text,
      /^ONE[^\ufffc]*\ufffc0 \d+ \d+\n[^\ufffc]*TWO[^\ufffc]*$/,
    );
    assert.match(next, /^THREE\n\ufffc1 \d+ \d+\nFOUR\n$/);
    const [, w, h] = text.match(/\ufffc0 (\d+) (\d+)/);
    assert.ok(Math.abs(w / h - 1.5) < 0.02, `${w} × ${h}`);
    const picture = await data(id, "0.jpg");
    assert.equal(picture.headers.get("content-type"), "image/jpeg");
    assert.equal((await data(id, "2.jpg")).status, 404);
    await call("remove", { id });
    assert.equal((await data(id, "0.jpg")).status, 404);

    // A draft is private until it is published.
    const manuscript = `# 첫 장\n${some}\n![넓은 그림](${wide})\n${some}\n![긴 그림](${tall})\n마지막 문장이다.\n![](내컴퓨터.png)`;
    draft = await call("import", manuscript, "md");
    assert.equal(
      draft.notice,
      "그림 2개를 넣었어요. 그림 1개는 넣지 못했어요.",
    );
    assert.equal((await data(draft.id, "0.jpg")).status, 404);
    id = await publish(draft, "그림 글");
    const [book] = await (await fetch(host + "/api/books")).json();
    assert.ok(!book.excerpt.includes("\ufffc"));

    for (const [width, height] of [
      [390, 844],
      [1360, 900],
      [900, 420],
    ]) {
      const p = await b.newPage({ viewport: { width, height } });
      p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(`${host}/#read/${id}`);
      await p.waitForSelector("#reader[open] article img");
      const alts = [];
      for (let n = 0; n < 40; n++) {
        await p.waitForFunction(() =>
          [...document.querySelectorAll("article img")].every(
            (i) => i.complete && i.naturalWidth,
          ),
        );
        const shown = await p.evaluate(() => {
          const page = document
            .querySelector("article")
            .getBoundingClientRect();
          return [...document.querySelectorAll("article img")]
            .map((i) => [i.alt, i.getBoundingClientRect(), i])
            .filter(([, r]) => r.right > page.left && r.left < page.right)
            .map(([alt, r, i]) => ({
              alt,
              whole:
                r.left >= page.left - 1 &&
                r.right <= page.right + 1 &&
                r.top >= page.top - 1 &&
                r.bottom <= page.bottom + 1,
              ratio: r.width / r.height / (i.naturalWidth / i.naturalHeight),
            }));
        });
        for (const { alt, whole, ratio } of shown) {
          alts.push(alt);
          assert.ok(whole, `${alt} is cut at ${width}`);
          assert.ok(Math.abs(ratio - 1) < 0.03, `${alt} is stretched`);
        }
        if (shown.length)
          await p.screenshot({
            path: `work/pictures-${width}-${alts.length}.png`,
          });
        if ((await p.innerText("#next")).includes("완독")) break;
        await p.keyboard.press("ArrowRight");
      }
      assert.deepEqual(alts, ["넓은 그림", "긴 그림"], `at ${width}`);
      await p.close();
    }
    await call("remove", { id });

    // Stanzas stand apart, and paragraphs of prose as close as ever.
    const verse =
      "# 비고\n\n칸이 좁다.\n손가락 하나면 찬다.\n\n꺼내서\n읽었다.\n";
    // Longer than a line of a poem, and short enough for one column.
    const line = some.slice(0, 60);
    const prose = `# 산문\n\n${line}\n\n${line}\n\n${line}\n`;
    draft = await call("import", verse + prose, "md");
    id = await publish(draft, "시와 산문");
    const p = await b.newPage({ viewport: { width: 1360, height: 900 } });
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(`${host}/#read/${id}`);
    const spaces = () =>
      p.evaluate(() => {
        const size = parseFloat(
          getComputedStyle(document.querySelector("article")).fontSize,
        );
        const boxes = [...document.querySelectorAll("article p")].map((box) =>
          box.getBoundingClientRect(),
        );
        return boxes
          .slice(1)
          .map((box, i) => Math.round((box.top - boxes[i].bottom) / size));
      });
    await p.waitForSelector("#reader[open] article .gap");
    assert.deepEqual(await spaces(), [1, 4, 1]);
    await p.screenshot({ path: "work/stanzas.png" });
    await p.keyboard.press("ArrowRight");
    await p.waitForFunction(() =>
      document.querySelector("article h2")?.textContent.includes("산문"),
    );
    assert.deepEqual(await spaces(), [1, 1]);
    await p.close();
    await call("remove", { id });
    assert.deepEqual(errors, []);
    console.log("Pictures OK");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
