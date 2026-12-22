// Prints random shelves with what the web client recommends for them.
import { originals } from "../../../public/originals.js";
import { buildIndex, rank, homeFeed } from "../../../public/recommend.js";

let seed = 7;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = (list) => list[Math.floor(random() * list.length)];
const now = 1700000000000;
const genres = ["소설", "에세이", "인문", "자기계발", "여행", "기타"];
const words =
  "바닷가 부두에서 편지를 공책에 산책하다 친구와 회의실로 은하 저녁은 고양이가 도서관의 커피를 우리 그런데 Rust로 2024년에 😀 기억으로 창문도".split(
    " ",
  );
const books = Array.from({ length: 300 }, (_, i) => ({
  id: "b" + i,
  authorId: "a" + Math.floor(random() * 60),
  title: pick(words) + " " + pick(words),
  author: "작가",
  genre: pick(genres),
  excerpt: Array.from({ length: 60 }, () => pick(words)).join(" "),
  created: Math.floor(now / 1000 - random() * 90 * 86400),
  count: 1 + Math.floor(random() * 20),
}));
const catalog = [
  ...books,
  ...originals.slice().sort((a, b) => a.tile - b.tile),
];
const index = buildIndex(catalog);
const cases = Array.from({ length: 200 }, (_, n) => {
  const history = Array.from({ length: n % 25 }, () => {
    const book = pick(catalog);
    return {
      id: book.id,
      saved: random() < 0.3,
      pos:
        random() < 0.8
          ? [
              Math.floor(random() * book.count),
              random(),
              Math.floor(random() * 3),
            ]
          : null,
      time: Math.floor(now - random() * 200 * 86400000),
    };
  });
  const following = [
    ...new Set(
      Array.from({ length: n % 4 }, () => pick([...books, ...originals]).authorId),
    ),
  ];
  const picks = rank(index, history, new Set(following), now);
  return {
    history,
    following,
    picks: picks.map((p) => [p.book.id, p.reason]),
    home: homeFeed(catalog, picks).map((b) => b.id),
  };
});
console.log(JSON.stringify({ now, books, cases }));
