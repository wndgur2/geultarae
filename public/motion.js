// Temporary paper surfaces. The reader remains the sole owner of navigation,
// selection, progress and accessibility throughout the animation.
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const make = (name, parent, styles) => {
  const node = document.createElement("div");
  node.className = name;
  Object.assign(node.style, styles);
  parent?.append(node);
  return node;
};
const px = (v) => v + "px";
const enabled = () =>
  !document.hidden && !reduced.matches && !!Element.prototype.animate;

// Both paragraphs and their fragmented client rects follow column order.
// Skip the offscreen prefix, even in a chapter with thousands of paragraphs.
function lowerBound(length, before) {
  let lo = 0,
    hi = length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (before(mid)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function fragmentText(block, left, right) {
  const text = block.firstChild;
  if (!text) return "";
  const range = document.createRange();
  const boundary = (x) =>
    lowerBound(text.length, (i) => {
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      return range.getBoundingClientRect().left < x;
    });
  return text.data.slice(boundary(left), boundary(right));
}

// Copy just the visible fragments using the browser's line breaks and fonts.
// No full-book clones, canvas readbacks, bitmaps or per-frame DOM measurements.
function capture(article, columns) {
  const box = article.getBoundingClientRect();
  const style = getComputedStyle(article);
  const gap = parseFloat(style.columnGap);
  const pad = columns === 2 ? gap / 2 : Math.min(24, box.left);
  const width = (box.width + 2 * pad) / columns;
  const height = box.height + 24;
  const faces = Array.from({ length: columns }, () => {
    const face = make("imprint-page", null, {
      width: px(width),
      height: px(height),
    });
    make("print-area", face, {
      left: px(pad),
      width: px(width - 2 * pad),
      height: px(box.height),
      fontSize: style.fontSize,
      lineHeight: style.lineHeight,
    });
    return face;
  });
  const blocks = article.children;
  const first = lowerBound(
    blocks.length,
    (i) => blocks[i].getBoundingClientRect().right < box.left - 1,
  );
  for (let i = first; i < blocks.length; i++) {
    const block = blocks[i];
    const rects = block.getClientRects();
    if (rects[0]?.left >= box.right) break;
    for (const r of rects) {
      const col = Math.round((r.left - box.left) / width);
      if (!faces[col] || !r.height) continue;
      const copy = block.cloneNode(false);
      copy.textContent =
        rects.length === 1
          ? block.textContent
          : fragmentText(block, r.left - 1, r.right + 1);
      Object.assign(copy.style, {
        top: px(r.top - box.top),
        height: px(r.height),
        width: px(r.width),
      });
      faces[col].firstChild.append(copy);
    }
  }
  return { faces, width, height, pad, box };
}

// Integrate tangent angles from the spine to the fore-edge. A flexible sheet
// trails at its outer edge, then straightens as it settles. All joint paths
// are sampled once; the compositor interpolates them without a JS frame loop.
function curl(width, count) {
  const tracks = Array.from({ length: count }, () => []);
  for (let frame = 0; frame <= 24; frame++) {
    const t = frame / 24;
    let x = 0,
      z = 0;
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count;
      const angle = Math.PI * t + 0.63 * Math.sin(Math.PI * t) * (1 - 2 * u);
      tracks[i].push({
        transform: `translate3d(${x}px,0,${z}px) rotateY(${-angle}rad)`,
      });
      x += (width / count) * Math.cos(angle);
      z += (width / count) * Math.sin(angle);
    }
  }
  return tracks;
}

function surface(parent, content, offset, back = false) {
  const side = make("leaf-face" + (back ? " verso" : ""), parent);
  if (content) {
    const print = content.cloneNode(true);
    print.style.left = px(-offset);
    side.append(print);
  }
  return side;
}

function stageFor(paper, shot) {
  const { width, height, pad, faces } = shot;
  const stage = make("book-motion", paper, {
    left: px(-pad),
    top: "-16px",
    width: px(width * faces.length),
    height: px(height),
    perspective: px(Math.max(920, width * 3.7)),
  });
  stage.inert = true;
  stage.ariaHidden = "true";
  return stage;
}

function turn(stage, before, after, backwards) {
  const { width, faces } = before;
  const spread = faces.length === 2;
  const hinge = spread ? width : 0;
  const count = width < 300 ? 6 : 9;
  const options = {
    duration: 430,
    easing: "cubic-bezier(.32,.08,.22,1)",
    fill: "both",
    direction: backwards ? "reverse" : "normal",
  };
  // Reverse the same physical sheet for Previous, swapping its two spreads.
  const [from, to] = backwards ? [after.faces, faces] : [faces, after.faces];
  if (spread) stage.append(from[0]);
  const under = to.at(-1);
  under.style.left = px(hinge);
  stage.append(under);
  for (const [left, opacity] of [
    [false, [0, 0.23, 0.11, 0.03, 0]],
    [true, [0, 0.02, 0.12, 0.22, 0]],
  ]) {
    if (left && !spread) continue;
    const shade = make("cast", stage, {
      left: px(left ? 0 : hinge),
      width: px(width),
      transform: left ? "scaleX(-1)" : "none",
    });
    shade.animate({ opacity }, options);
  }
  // The shadow follows the free edge on the stationary page below it.
  const shadow = make("edge-shadow", stage, {
    left: px(hinge),
    width: px(width * 0.44),
  });
  shadow.animate(
    Array.from({ length: 25 }, (_, i) => {
      const t = i / 24;
      return {
        transform: `translateX(-50%) translateX(${width * Math.cos(Math.PI * t)}px) scaleX(${0.2 + 1.7 * Math.sin(t * Math.PI)})`,
        opacity: Math.min(1, 6 * t, 6 * (1 - t)) * 0.46,
      };
    }),
    options,
  );
  const step = width / count;
  let movement;
  const tracks = curl(width, count);
  for (let i = 0; i < count; i++) {
    // A subpixel overlap seals antialiasing seams between adjacent strips.
    const w = step + (i === count - 1 ? 0 : 0.7);
    const strip = make("bend", stage, { left: px(hinge), width: px(w) });
    surface(strip, from.at(-1), i * step);
    const back = surface(
      strip,
      spread ? to[0] : from[0],
      spread ? width - i * step - w : i * step,
      true,
    );
    if (!spread) back.classList.add("show-through");
    const ink = make("leaf-light", strip);
    ink.animate(
      {
        opacity: [
          0,
          0.08 + (0.14 * i) / count,
          0.22,
          0.15 * (1 - i / count),
          0,
        ],
      },
      options,
    );
    movement = strip.animate(tracks[i], options);
  }
  return movement;
}

function unfold(stage, shot, cover) {
  const { width, height, faces, pad, box } = shot;
  const spread = faces.length === 2;
  const hinge = spread ? width : 0;
  const { rect, clone } = cover;
  const options = { duration: 780, fill: "both" };
  const edge = make("page-stack", stage, { left: px(hinge), width: px(width) });
  edge.animate({ opacity: [0, 1, 1, 0.55, 0] }, options);
  const base = make("book-block", stage, { left: px(hinge), width: px(width) });
  base.append(faces.at(-1));
  const board = make("bend board", stage, {
    left: px(hinge),
    width: px(width),
  });
  const front = surface(board);
  clone.querySelector(".position")?.remove();
  const image = clone.querySelector("img");
  if (image) image.loading = "eager";
  // Keep the exact thumbnail proportions until the cover turns edge-on.
  const coverHeight = (width * rect.height) / rect.width;
  clone.style.height = px(coverHeight);
  clone.style.transformOrigin = "top left";
  clone.style.transform = `scaleY(${height / coverHeight})`;
  front.append(clone);
  const inside = surface(board, spread ? faces[0] : null, 0, true);
  const dx = rect.left - box.left + pad - hinge;
  const dy = rect.top - box.top + 16;
  const lift = Math.min(
    (height * 0.91) / coverHeight,
    (innerWidth * 0.73) / width,
    1.6,
  );
  const midX = (box.width + 2 * pad - width * lift) / 2 - hinge;
  const midY = (height - coverHeight * lift) / 2;
  const liftEase = "cubic-bezier(.22,.55,.36,1)";
  stage.style.transformOrigin = px(hinge) + " 0";
  stage.animate(
    [
      {
        transform: `translate(${dx}px,${dy}px) scale(${rect.width / width},${rect.height / height})`,
        easing: liftEase,
      },
      {
        transform: `translate(${midX}px,${midY}px) scale(${lift},${(lift * coverHeight) / height})`,
        offset: 0.32,
        easing: "cubic-bezier(.4,0,.15,1)",
      },
      { transform: "translate(0,0) scale(1,1)", offset: 0.94 },
    ],
    options,
  );
  make("cast", base).animate({ opacity: [0.56, 0.52, 0.28, 0.05, 0] }, options);
  make("cast", inside, { transform: "scaleX(-1)" }).animate(
    { opacity: [0.28, 0.18, 0] },
    options,
  );
  return board.animate(
    [
      { transform: "rotateY(0deg)", easing: "ease-in" },
      {
        transform: "rotateY(-11deg)",
        offset: 0.29,
        easing: "cubic-bezier(.38,.08,.22,1)",
      },
      { transform: "rotateY(-180deg)" },
    ],
    options,
  );
}

export function bookMotion(reader, article) {
  let current,
    lastTurn = -Infinity;
  function stop() {
    reader.classList.remove("unfolding", "in-flight", "awaiting-page");
    if (!current) return;
    current.source?.classList.remove("departed");
    for (const a of current.stage.getAnimations({ subtree: true })) a.cancel();
    current.stage.remove();
    current = null;
  }
  function select(source) {
    stop();
    lastTurn = -Infinity;
    if (!source?.isConnected || !enabled()) return;
    const rect = source.getBoundingClientRect();
    if (!rect.width || rect.bottom < 0 || rect.top > innerHeight) return;
    reader.classList.add("awaiting-page");
    return { rect, clone: source.cloneNode(true), source };
  }
  function snapshot() {
    stop();
    // Key repeat and rapid swipes update the real page without queuing leaves.
    const now = performance.now(),
      rapid = now - lastTurn < 125;
    lastTurn = now;
    if (rapid) return;
    if (enabled() && reader.open)
      return capture(article, Number(reader.dataset.columns));
  }
  function play({ cover, before, backwards }) {
    if (cover && !reader.classList.contains("awaiting-page")) return;
    stop();
    if (!enabled() || !reader.open || (!before && !cover)) return;
    const shot = capture(article, Number(reader.dataset.columns));
    if (
      before &&
      (before.width !== shot.width || before.height !== shot.height)
    )
      return;
    if (!shot.box.width || !shot.box.height) return;
    const stage = stageFor(article.parentNode, shot);
    current = { stage, source: cover?.source };
    reader.classList.add("in-flight");
    if (cover) {
      reader.classList.add("unfolding");
      cover.source.classList.add("departed");
    }
    const animation = cover
      ? unfold(stage, shot, cover)
      : turn(stage, before, shot, backwards);
    animation.onfinish = animation.oncancel = () => {
      if (current?.stage === stage) stop();
    };
  }
  reduced.addEventListener("change", stop);
  document.addEventListener("visibilitychange", stop);
  reader.addEventListener("close", stop);
  // A failed visual effect must never close a book or swallow a page turn.
  const optional =
    (fn) =>
    (...args) => {
      try {
        return fn(...args);
      } catch (error) {
        stop();
        console.warn("Reader motion skipped", error);
      }
    };
  return {
    select: optional(select),
    stop,
    snapshot: optional(snapshot),
    play: optional(play),
  };
}
