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
      const figure = block.tagName === "FIGURE";
      const copy = block.cloneNode(figure);
      if (figure) copy.style.setProperty("--page", px(box.height));
      else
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

// Integrate a fixed-length paper strip from the hinge. The hand lifts the
// lower corner first, then the free edge trails the spine before settling.
// Sample the geometry once per size, never measure or redraw on a frame tick.
let lastCurl;
function curl(width, count, spread) {
  const perspective = camera(width);
  if (
    lastCurl?.width === width &&
    lastCurl.count === count &&
    lastCurl.spread === spread
  )
    return lastCurl;
  const strips = Array.from({ length: count }, () => ({ pose: [], light: [] }));
  const shadow = [];
  const step = width / count;
  for (let frame = 0; frame <= 36; frame++) {
    // Single-page mode ends at the left edge. Playing the hidden half of the
    // arc would delay Previous and leave Next stationary after the midpoint.
    const progress = frame / 36;
    const t = spread ? progress : progress * 0.492;
    const lift = Math.sin(Math.PI * t);
    const bend = lift * (0.82 - 0.66 * Math.cos(Math.PI * 2 * t) * 0.55);
    let x = 0,
      y = 0,
      z = 0;
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count;
      const curlTip = 0.55 * u ** 4 * Math.sin(2 * Math.PI * t) * lift;
      const angle = Math.PI * t + bend * (0.53 - u) + curlTip;
      // The lower edge is lifted by the hand and gradually released.
      const slope = -0.14 * lift * (1.3 - 0.8 * t) * u ** 1.8;
      const length = step * Math.cos(slope);
      const normal = Math.cos(angle);
      strips[i].pose.push({
        transform: `translate3d(${x}px,${y}px,${z}px) rotateY(${-angle}rad) skewY(${slope}rad) scaleX(${Math.cos(slope)})`,
      });
      // Keep a single continuous lighting ramp across all strips on either side.
      strips[i].light.push({
        transform: `translateZ(${normal > 0 ? 0.12 : -0.12}px)`,
        opacity: lift * (0.13 + 0.15 * lift),
      });
      x += length * normal;
      z += length * Math.sin(angle);
      y += step * Math.sin(slope);
    }
    // Shadows land on the page block, not on the viewer. A raised edge
    // diffuses light toward the spine even when perspective enlarges the leaf.
    const edge = x * (1 - (0.24 * z) / perspective);
    shadow.push({
      transform: `translateX(${edge}px) translateX(-50%) scaleX(${0.22 + 1.4 * lift})`,
      opacity: Math.min(1, 9 * t, 9 * (1 - progress)) * (0.72 - 0.44 * lift),
    });
  }
  lastCurl = { width, count, spread, strips, shadow };
  return lastCurl;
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

const camera = (width) => Math.max(1050, width * 4.3);
function stageFor(paper, shot) {
  const { width, height, pad, faces } = shot;
  const stage = make("book-motion", paper, {
    left: px(-pad),
    top: "-16px",
    width: px(width * faces.length),
    height: px(height),
    perspective: px(camera(width)),
    perspectiveOrigin: faces.length === 1 ? "0% 50%" : "50% 50%",
  });
  stage.inert = true;
  stage.ariaHidden = "true";
  return stage;
}

function turn(stage, before, after, backwards) {
  const { width, faces } = before;
  const spread = faces.length === 2;
  const hinge = spread ? width : 0;
  if (!spread) stage.classList.add("single-turn");
  const count = width < 440 ? 8 : 12;
  const options = {
    duration: spread ? 520 : 335,
    easing: spread
      ? "cubic-bezier(.35,.035,.30,1)"
      : "cubic-bezier(.23,.16,.56,.82)",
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
  const step = width / count;
  const tracks = curl(width, count, spread);
  shadow.animate(tracks.shadow, options);
  let movement;
  for (let i = 0; i < count; i++) {
    // A subpixel overlap seals antialiasing seams between adjacent strips.
    const w = step + (i === count - 1 ? 0 : 0.7);
    const strip = make("bend", stage, { left: px(hinge), width: px(w) });
    surface(strip, from.at(-1), i * step);
    // In single-page mode the hidden side stays beyond the clipped hinge.
    if (spread) surface(strip, to[0], width - i * step - w, true);
    make("leaf-light", strip, {
      backgroundSize: px(width) + " 100%",
      backgroundPosition: px(-i * step) + " 0",
    }).animate(tracks.strips[i].light, options);
    movement = strip.animate(tracks.strips[i].pose, options);
  }
  return movement;
}

function unfold(stage, shot, cover) {
  const { width, height, faces, pad, box } = shot;
  const spread = faces.length === 2;
  const hinge = spread ? width : 0;
  const { rect, clone } = cover;
  const options = { duration: 840, fill: "both" };
  const edge = make("page-stack", stage, { left: px(hinge), width: px(width) });
  edge.animate({ opacity: [0, 0.92, 0.95, 0.38, 0] }, options);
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
  make("cover-glint", front).animate(
    [
      { transform: "translateX(-110%)", opacity: 0 },
      { transform: "translateX(-45%)", opacity: 0.65, offset: 0.31 },
      { transform: "translateX(95%)", opacity: 0, offset: 0.55 },
      { transform: "translateX(100%)", opacity: 0 },
    ],
    options,
  );
  const inside = surface(board, spread ? faces[0] : null, 0, true);
  // Only the board turns. The bound page edges compress as the book lies flat.
  const edges = make("page-edges", base);
  edges.animate(
    [
      { transform: "scaleX(.08)", opacity: 0 },
      { transform: "scaleX(1)", opacity: 1, offset: 0.34 },
      { transform: "scaleX(.55)", opacity: 0.86, offset: 0.64 },
      { transform: "scaleX(.05)", opacity: 0 },
    ],
    options,
  );
  const binding = make("binding", inside);
  binding.animate({ opacity: [0, 0.55, 0.92, 0.48, 0] }, options);
  const dx = rect.left - box.left + pad - hinge;
  const dy = rect.top - box.top + 16;
  const lift = Math.min(
    (height * 0.91) / coverHeight,
    (innerWidth * 0.73) / width,
    1.6,
  );
  const midX = (box.width + 2 * pad - width * lift) / 2 - hinge;
  const midY = (height - coverHeight * lift) / 2;
  const liftEase = "cubic-bezier(.26,.35,.48,.91)";
  stage.style.transformOrigin = px(hinge) + " 0";
  stage.animate(
    [
      {
        transform: `translate(${dx}px,${dy}px) scale(${rect.width / width},${rect.height / height}) rotateZ(0deg)`,
        easing: liftEase,
      },
      {
        transform: `translate(${midX}px,${midY}px) scale(${lift},${(lift * coverHeight) / height}) rotateZ(-1.15deg)`,
        offset: 0.34,
        easing: "cubic-bezier(.35,.1,.2,1)",
      },
      { transform: "translate(0,0) scale(1,1) rotateZ(0deg)", offset: 0.94 },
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
        transform: "rotateY(-23deg)",
        offset: 0.3,
        easing: "cubic-bezier(.36,.28,.28,1)",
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
  function snapshot(direction) {
    // A change of mind should retrace the same sheet, including its shadows.
    // At time zero reverse playback would jump to the opposite endpoint.
    if (
      current?.direction === -direction &&
      current.movement.currentTime > 0 &&
      current.movement.playState !== "finished"
    ) {
      return { retrace: current };
    }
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
    if (before?.retrace && current === before.retrace) {
      current.direction *= -1;
      for (const track of current.stage.getAnimations({ subtree: true })) {
        track.playbackRate *= -1;
        track.play();
      }
      lastTurn = performance.now();
      return;
    }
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
    if (!cover) {
      current.direction = backwards ? -1 : 1;
      current.movement = animation;
    }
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
