import { readFileSync } from "node:fs";
import { buildIndex, rank, homeFeed } from "../public/recommend.js";

// The input contains public catalog snapshots and one anonymized next-read
// per case. No reader IDs or raw browsing histories are printed.
const { catalog, cases } = JSON.parse(readFileSync(process.argv[2], "utf8"));
if (!cases.length) throw Error("평가할 사례가 없습니다.");
let hits = 0,
  baseHits = 0,
  gain = 0,
  baseGain = 0,
  personalized = 0;
const k = 5;
for (const { at, history, following = [], target } of cases) {
  if (
    !Number.isFinite(at) ||
    history.some(
      (e) =>
        !Number.isFinite(e.time) || e.time >= at || (e.id === target && e.pos),
    )
  )
    throw Error("평가 시점 이후의 기록이나 이미 읽은 정답이 있습니다.");
  const available = catalog.filter((b) => !b.created || b.created * 1000 <= at);
  if (!available.some((b) => b.id === target))
    throw Error("해당 시점에 공개되지 않은 정답입니다.");
  const index = buildIndex(available);
  const picks = rank(index, history, new Set(following), at);
  if (picks.length) personalized++;
  const utility = (feed) => {
    const i = feed.slice(0, k).findIndex((b) => b.id === target);
    return i < 0 ? 0 : 1 / Math.log2(i + 2);
  };
  const base = utility(homeFeed(available)),
    model = utility(homeFeed(available, picks));
  hits += Number(model > 0);
  baseHits += Number(base > 0);
  gain += model;
  baseGain += base;
}
const n = cases.length;
const metrics = (hits, gain) => ({ hitRateAt5: hits / n, ndcgAt5: gain / n });
console.log(
  JSON.stringify(
    {
      n,
      coverage: personalized / n,
      baseline: metrics(baseHits, baseGain),
      model: metrics(hits, gain),
    },
    null,
    2,
  ),
);
if (
  process.argv.includes("--gate") &&
  (n < 100 || hits < baseHits || gain <= baseGain)
)
  process.exitCode = 1;
