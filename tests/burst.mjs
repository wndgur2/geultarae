import assert from "node:assert/strict";
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
// Browsers open several keep-alive connections at once. Each needs an answer
// while the others stay open. The risky moment is a burst that is larger than
// the number of idle workers, so every round frees only two.
const open = [];
const answered = (s) =>
  new Promise((done) => {
    const timer = setTimeout(() => done(false), 1000);
    s.once("data", () => {
      clearTimeout(timer);
      done(true);
    });
    s.write("GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
  });
let stuck = 0;
for (let round = 0; round < 20; round++) {
  open.splice(0, 2).forEach((s) => s.destroy());
  await sleep(50);
  const burst = Array.from({ length: 6 }, () => connect(4273, "127.0.0.1"));
  stuck += (await Promise.all(burst.map(answered))).filter((ok) => !ok).length;
  open.push(...burst);
}
open.forEach((s) => s.destroy());
assert.equal(stuck, 0, "connections left without a worker");
console.log("burst OK");
