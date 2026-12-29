/* ds.js — optional. Components work without it.
   Adds: <dialog> command fallback, light-dismiss fallback, toasts, dismissible alerts, theme preference. */
(() => {
  const d = document;
  const root = d.documentElement;
  const KEY = "ds-theme";
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const LEAVE_MS = 200;

  try { const t = localStorage.getItem(KEY); if (t) root.dataset.theme = t; } catch {}

  // FLIP: run `change`, then slide each of `els` from where it was to where it is now (transform only).
  const flip = (els, change) => {
    const before = els.map((el) => el.getBoundingClientRect().top);
    change();
    if (still.matches) return;
    els.forEach((el, i) => {
      if (!el.isConnected) return;
      const dy = before[i] - el.getBoundingClientRect().top;
      if (Math.abs(dy) < 0.5) return;
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 440, easing: "cubic-bezier(.16,1,.3,1)", composite: "add" }); // --ds-dur-4, --ds-ease-out
    });
  };

  // Fade an element out, then remove it while its siblings slide into the gap.
  const leave = (el) => {
    if (el.hasAttribute("data-leaving")) return;
    el.dataset.leaving = "";
    setTimeout(() => {
      const parent = el.parentElement;
      if (!parent) return;
      flip([...parent.children].filter((x) => x !== el), () => el.remove());
    }, still.matches ? 0 : LEAVE_MS);
  };

  // command / commandfor for browsers without native invoker commands
  if (!("command" in HTMLButtonElement.prototype)) {
    d.addEventListener("click", (e) => {
      const b = e.target.closest("button[commandfor]");
      const t = b && d.getElementById(b.getAttribute("commandfor"));
      if (!t) return;
      const c = b.getAttribute("command");
      if (c === "show-modal") t.showModal();
      else if (c === "close") t.close(b.value);
      else if (c === "request-close") t.requestClose ? t.requestClose() : t.close();
    });
  }

  // closedby="any" (click outside closes) for browsers without it.
  // The press must start outside too, so dragging a text selection out of a field keeps the dialog open.
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const outside = (e) => {
      const t = e.target;
      if (!(t instanceof HTMLDialogElement) || !t.open || t.getAttribute("closedby") !== "any") return null;
      const r = t.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom ? t : null;
    };
    let pressed = null;
    d.addEventListener("pointerdown", (e) => { pressed = outside(e); });
    d.addEventListener("click", (e) => {
      const t = outside(e);
      if (t && t === pressed) t.close();
    });
  }

  // Insert an element so it enters softly and the elements after it slide down to make room.
  const insert = (el, parent, before = parent.firstElementChild) => {
    el.classList.add("ds-enter");
    el.addEventListener("animationend", () => el.classList.remove("ds-enter"), { once: true });
    flip([...parent.children], () => parent.insertBefore(el, before));
    return el;
  };

  let region;
  const MAX_TOASTS = 4;
  const toast = (message, { tone = "neutral", timeout = 3200 } = {}) => {
    if (!region) {
      region = d.createElement("div");
      region.className = "ds-toasts";
      region.setAttribute("role", "status");
      region.setAttribute("aria-live", "polite");
      if (region.showPopover) region.popover = "manual"; // top layer: stays above open dialogs
      d.body.append(region);
    }
    if (region.showPopover) {
      if (region.matches(":popover-open")) region.hidePopover();
      region.showPopover();
    }
    const live = [...region.children].filter((x) => !x.hasAttribute("data-leaving"));
    if (live.length >= MAX_TOASTS) leave(live[0]);

    const el = d.createElement("div");
    el.className = "ds-toast";
    el.dataset.tone = tone;
    el.textContent = message;
    flip([...region.children], () => region.append(el)); // older toasts slide up as this one slides in
    const close = () => leave(el);
    setTimeout(close, timeout);
    el.addEventListener("click", close);
    return close;
  };

  d.addEventListener("click", (e) => {
    // Declarative toasts: <button data-ds-toast="저장했어요" data-ds-tone="success">
    const b = e.target.closest("[data-ds-toast]");
    if (b) toast(b.dataset.dsToast, { tone: b.dataset.dsTone });
    // Dismiss: <button class="ds-alert-close" data-ds-dismiss aria-label="닫기"> inside .ds-alert or [data-ds-dismissible]
    const x = e.target.closest("[data-ds-dismiss]");
    const box = x && x.closest(".ds-alert, [data-ds-dismissible]");
    if (box) leave(box);
  });

  const setTheme = (t) => {
    if (t === "light" || t === "dark") root.dataset.theme = t;
    else delete root.dataset.theme;
    try { t === "light" || t === "dark" ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY); } catch {}
  };

  window.ds = { toast, insert, dismiss: leave, setTheme };
})();
