import assert from "node:assert/strict";
import { originals } from "../public/originals.js";

assert.equal(originals.length, 9);
const paragraphs = new Set();
for (const book of originals) {
  const { default: manuscript } = await import(`../public/books/${book.id}.js`);
  const chapters = manuscript.trim().split(/^# /m).slice(1);
  assert.equal(chapters.length, book.count);
  assert.equal(book.count, 10);
  const body = chapters
    .map((chapter) => {
      const [title, ...lines] = chapter.trim().split("\n");
      assert.ok(title && lines.length);
      for (const line of lines.filter((l) => l.length > 80)) {
        assert.ok(!paragraphs.has(line), "Repeated paragraph in " + book.title);
        paragraphs.add(line);
      }
      return lines.join("");
    })
    .join("");
  assert.ok(body.startsWith(book.excerpt));
  assert.equal(Array.from(body).length, book.chars);
  assert.ok(book.chars >= 10000 && book.chars <= 20000);
  console.log(book.title, book.chars);
}
