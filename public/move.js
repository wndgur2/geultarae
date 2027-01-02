// The service moved from the old address. Browsers keep storage per address, so
// a signed-out reader's books travel in the hash, which never reaches a server.
(() => {
  const OLD = "yeobaek.sam-lee.cloud",
    NEW = "https://geultarae.leejunghyeok.com";
  if (location.hostname === OLD) {
    const kept = JSON.stringify({ ...localStorage });
    location.replace(
      NEW +
        location.pathname +
        location.search +
        (kept === "{}" ? "" : "#moved=" + encodeURIComponent(kept)) +
        location.hash,
    );
    return;
  }
  const [, moved, hash] = location.hash.match(/^#moved=([^#]*)(.*)$/) || [];
  if (moved === undefined) return;
  history.replaceState(
    null,
    "",
    location.pathname + location.search + (hash || "#home"),
  );
  // Only once, or books removed here would come back from the old address.
  if (localStorage.moved) return;
  // Anyone can write a link like this, so take only what the app itself saves.
  const parse = (text) => {
    try {
      return JSON.parse(text);
    } catch {}
  };
  const id = (v) => typeof v === "string" && /^[\w-]{1,64}$/.test(v),
    ids = (text) => {
      const list = parse(text);
      return Array.isArray(list) ? list.filter(id) : [];
    },
    position = (text) => {
      const p = parse(text);
      return (
        Array.isArray(p) &&
        (p.length === 2 || p.length === 3) &&
        p.every((n) => Number.isFinite(n) && n >= 0) &&
        Number.isInteger(p[0])
      );
    };
  let data;
  try {
    data = JSON.parse(decodeURIComponent(moved));
  } catch {}
  if (!data || typeof data !== "object") return;
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== "string") continue;
    if (key === "saved" || key === "following") {
      localStorage[key] = JSON.stringify([
        ...new Set([...ids(localStorage[key] || "[]"), ...ids(value)]),
      ]);
    } else if (
      localStorage.getItem(key) === null &&
      ((key === "ds-theme" && /^(light|dark)$/.test(value)) ||
        (key === "readerColumns" && /^[12]$/.test(value)) ||
        (key === "font" && /^\d\d$/.test(value)) ||
        (id(key) && /^time/.test(key) && /^\d{1,16}$/.test(value)) ||
        (id(key) && position(value)))
    ) {
      localStorage.setItem(key, value);
    }
  }
  localStorage.moved = "1";
})();
