// Prints texts with the passages that the web client finds in them.
import { originals } from "../../../public/originals.js";
import { passagesOf } from "../../../public/passages.js";

let seed = 11;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = (list) => list[Math.floor(random() * list.length)];
const words =
  "바닷가 부두에서 \"편지를 (공책에 산책하다 친구와' 「은하 저녁은 😀 * 2024년에 기억으로 그런데".split(
    " ",
  );
const ends = [".", "?", "…", '!"', "다.’", "」", ")", ",", ""];
const texts = Array.from({ length: 400 }, () =>
  Array.from({ length: Math.floor(random() * 14) }, () =>
    random() < 0.1
      ? pick([
          "",
          " ",
          "\u3164",
          "\u200b",
          "  * * *",
          "\ufffc0 30 20 등대.",
          "\ufffc1 30 20",
        ])
      : pick(["", "", " "]) +
        Array.from(
          { length: 1 + Math.floor(random() * 45) },
          () => pick(words) + (random() < 0.12 ? pick(ends) : ""),
        ).join(" ") +
        pick(ends),
  ).join("\n"),
);
for (const { id } of originals) {
  const { default: text } = await import(`../../../public/books/${id}.js`);
  for (const chapter of text.trim().split(/^# /m).slice(1))
    texts.push(chapter.slice(chapter.indexOf("\n") + 1));
}
console.log(
  JSON.stringify(
    texts.map((text) => ({
      text,
      passages: passagesOf(text).map((p) => [p.at, p.text]),
    })),
  ),
);
