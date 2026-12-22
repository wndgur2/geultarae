// Prints the web client's built-in catalog for the engine:
// node apps/engine/originals.mjs > apps/engine/originals.json
import { readFileSync } from "node:fs";
import { originals } from "../../public/originals.js";
const app = readFileSync(
  new URL("../../public/app.js", import.meta.url),
  "utf8",
);
const books = originals.map((book) => {
  const bio = app.match(new RegExp(`^  ${book.id}: ("[^"\\n]*"),$`, "m"));
  if (!bio) throw Error("No introduction for " + book.id);
  return { ...book, bio: JSON.parse(bio[1]) };
});
console.log(JSON.stringify(books, null, 2));
