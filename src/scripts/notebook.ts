// spiral notebook. big screens get a two page spread, coil in the middle, pages flip right to left.
// phones or [data-nb-single] get one page, coil on the left.
// markup: .nb[id] > .nb-pages > .nb-page, plus an optional [data-nb-bar="<id>"] with prev, next, now, total, title.
// [data-nb-flow] pours the first page's .markdownContent into as many same size pages as needed.
import { play } from "./sound";

const EASE = "cubic-bezier(0.645, 0.045, 0.355, 1)";
const DURATION = 1000;
const SPREAD_MIN_WIDTH = 860;
const SPLITTABLE = ["TABLE", "UL", "OL", "DIV", "SECTION", "BLOCKQUOTE"];

type Draft = { page: HTMLElement; inner: HTMLElement };

function div(className: string) {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

// a sheet holds one page plus a shade for the flip.
function sheet(className: string) {
  const el = div(`nb-sheet ${className}`);
  const shade = div("nb-shade");
  shade.setAttribute("aria-hidden", "true");
  el.append(div("nb-hold"), shade);
  return el;
}

function put(target: HTMLElement, page?: HTMLElement) {
  target.querySelector(".nb-hold")!.replaceChildren(...(page ? [page] : []));
}

export function initNotebook(book: HTMLElement) {
  const source = book.querySelector<HTMLElement>(".nb-pages");
  const authored = source ? Array.from(source.querySelectorAll<HTMLElement>(":scope > .nb-page")) : [];
  if (!source || !authored.length) return;

  const flow = book.hasAttribute("data-nb-flow");
  const singleOnly = book.hasAttribute("data-nb-single");
  const content = flow ? authored[0].querySelector<HTMLElement>(".markdownContent") : null;
  // untouched copy of the post, every layout starts fresh from it so nothing gets lost.
  const pristine = content ? Array.from(content.children) : [];
  pristine.forEach((block, i) => block.setAttribute("data-nb-i", String(i)));
  const pageTemplate = authored[0].cloneNode(false) as HTMLElement;
  const innerTemplate = content?.cloneNode(false) as HTMLElement | undefined;

  const bar = document.querySelector<HTMLElement>(`[data-nb-bar="${book.id}"]`);
  const prev = bar?.querySelector<HTMLButtonElement>("[data-nb-prev]");
  const next = bar?.querySelector<HTMLButtonElement>("[data-nb-next]");
  const now = bar?.querySelector<HTMLElement>("[data-nb-now]");
  const total = bar?.querySelector<HTMLElement>("[data-nb-total]");
  const title = bar?.querySelector<HTMLElement>("[data-nb-title]");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // left sheet, right sheet, the flipping leaf, and a hidden one for measuring.
  const spread = div("nb-spread");
  const left = sheet("l");
  const right = sheet("r");
  const measure = sheet("r nb-measure");
  const leaf = div("nb-flip");
  const front = sheet("r front");
  const back = sheet("l back");
  leaf.append(front, back);
  leaf.setAttribute("aria-hidden", "true");

  // dog ear corners, click to flip.
  const curl = (side: "l" | "r") => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `nb-curl ${side}`;
    button.setAttribute("aria-label", side === "r" ? "Next page" : "Previous page");
    button.dataset.cursor = side === "r" ? "turn" : "back";
    button.addEventListener("click", () => turn(side === "r" ? 1 : -1));
    return button;
  };
  const nextCurl = curl("r");
  const prevCurl = curl("l");
  right.append(nextCurl);
  left.append(prevCurl);

  spread.append(left, right, leaf, measure);
  source.replaceWith(spread);
  book.classList.add("ready");

  let pages: HTMLElement[] = authored;
  let perView = 1;
  let view = 0;
  let busy = false;
  let pending = false;

  const overflows = (page: HTMLElement) => page.scrollHeight > page.clientHeight + 1;

  // pics that didn't fit wait here, text fills the gap and they go at the top of the next page.
  let waiting: Element[] = [];

  function draft(list: HTMLElement[]): Draft {
    const page = pageTemplate.cloneNode(false) as HTMLElement;
    const inner = innerTemplate!.cloneNode(false) as HTMLElement;
    page.append(inner);
    put(measure, page);
    list.push(page);

    while (waiting.length) {
      const figure = waiting.shift()!;
      inner.append(figure);
      if (overflows(page) && inner.childElementCount > 1) {
        figure.remove();
        waiting.unshift(figure);
        return draft(list);
      }
    }
    return { page, inner };
  }

  // split tables, lists and boxes across pages, goes into nested lists if one item is too tall.
  function splitAcross(block: Element, current: Draft, list: HTMLElement[]): Draft {
    if (!SPLITTABLE.includes(block.tagName)) return current;
    const isTable = block.tagName === "TABLE";
    const body = isTable ? block.querySelector("tbody") : block;
    const items = body ? Array.from(body.children) : [];
    if (!body || items.length < 2) return current;

    const start = Number(block.getAttribute("start") ?? 1);
    const continuation = (count: number) => {
      const part = block.cloneNode(true) as Element;
      const partBody = (isTable ? part.querySelector("tbody") : part) as Element;
      partBody.replaceChildren();
      if (block.tagName === "OL") part.setAttribute("start", String(start + count));
      return { part, partBody };
    };

    items.forEach((item) => item.remove());
    let part = block;
    let partBody = body;

    items.forEach((item, count) => {
      partBody.append(item);
      if (!overflows(current.page)) return;

      // stuff above it, so it gets a fresh page.
      const atTop = item.getBoundingClientRect().top - current.inner.getBoundingClientRect().top < 4;
      if (!atTop) {
        item.remove();
        if (!partBody.childElementCount) part.remove();
        current = draft(list);
        ({ part, partBody } = continuation(count));
        partBody.append(item);
        current.inner.append(part);
        if (!overflows(current.page)) return;
      }

      // taller than a whole page, split inside it.
      if (SPLITTABLE.includes(item.tagName)) {
        current = splitAcross(item, current, list);
        if (count < items.length - 1) {
          ({ part, partBody } = continuation(count + 1));
          current.inner.append(part);
        }
      }
    });

    if (!partBody.childElementCount) part.remove();
    return current;
  }

  // break a paragraph where the page ends, rest goes overleaf. null if not even a line fits.
  function splitText(block: Element, current: Draft, list: HTMLElement[]): Draft | null {
    const original = block.cloneNode(true);
    const nodes = Array.from(block.childNodes);
    block.replaceChildren();

    let i = 0;
    for (; i < nodes.length; i++) {
      block.append(nodes[i]);
      if (overflows(current.page)) break;
    }
    if (i === nodes.length) return current;

    const node = nodes[i];
    let rest = nodes.slice(i + 1);
    if (node.nodeType === Node.TEXT_NODE) {
      const words = (node.textContent ?? "").split(/(\s+)/);
      let lo = 0;
      let hi = words.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        node.textContent = words.slice(0, mid).join("");
        if (overflows(current.page)) hi = mid - 1;
        else lo = mid;
      }
      node.textContent = words.slice(0, lo).join("");
      rest = [document.createTextNode(words.slice(lo).join("").trimStart()), ...rest];
    } else {
      node.remove();
      rest = [node, ...rest];
    }

    if (!block.textContent?.trim()) {
      block.replaceChildren(...Array.from(original.childNodes));
      return null;
    }

    const tail = block.cloneNode(false) as Element;
    tail.removeAttribute("id");
    tail.append(...rest);
    current = draft(list);
    current.inner.append(tail);
    if (!overflows(current.page)) return current;
    return splitText(tail, current, list) ?? current;
  }

  // pour the post into pages, headings never get left alone at the bottom.
  function paginate() {
    if (!flow || !innerTemplate) return authored;
    const list: HTMLElement[] = [];
    waiting = [];
    let current = draft(list);

    for (const block of pristine.map((b) => b.cloneNode(true) as Element)) {
      const figure = block.tagName === "FIGURE";

      // pics keep their order, and never drift into the next chapter.
      if (figure && waiting.length) {
        waiting.push(block);
        continue;
      }
      if (block.tagName === "H2" && waiting.length) current = draft(list);

      current.inner.append(block);
      if (!overflows(current.page)) continue;

      if (figure && current.inner.childElementCount > 1) {
        block.remove();
        waiting.push(block);
        continue;
      }

      if (block.tagName === "P") {
        const split = splitText(block, current, list);
        if (split) {
          current = split;
          continue;
        }
      }

      if (current.inner.childElementCount > 1) {
        block.remove();
        const last = current.inner.lastElementChild;
        const carry = last && /^H[2-4]$/.test(last.tagName) && current.inner.childElementCount > 1 ? last : null;
        current = draft(list);
        if (carry) current.inner.append(carry);
        current.inner.append(block);
        if (!overflows(current.page)) continue;
      }

      current = splitAcross(block, current, list);
    }
    if (waiting.length) draft(list);

    // still too big, it scrolls inside its page.
    list.forEach((page) => {
      put(measure, page);
      const tall = overflows(page);
      page.classList.toggle("nb-scroll", tall);
      page.toggleAttribute("data-lenis-prevent", tall);
    });
    put(measure);

    return list.filter((page) => page.textContent?.trim() || page.querySelector("img, video, iframe"));
  }

  // which block of the post a page starts with.
  const startOf = (page?: HTMLElement) =>
    Number(page?.querySelector(".markdownContent")?.firstElementChild?.getAttribute("data-nb-i") ?? 0);

  // chapter for each page, nearest h2 before it.
  function chapterOf(page: HTMLElement) {
    for (let i = startOf(page); i >= 0; i--) {
      if (pristine[i]?.tagName === "H2") return pristine[i].textContent?.trim() ?? "";
    }
    return "";
  }

  function build() {
    const shown = pages[view];
    const from = startOf(shown);
    perView = !singleOnly && book.clientWidth >= SPREAD_MIN_WIDTH ? 2 : 1;
    book.classList.toggle("spread", perView === 2);

    // pics never go wider than a page, so fetch the right size.
    const width = Math.ceil(measure.clientWidth);
    pristine.forEach((block) => block.querySelectorAll("img[srcset]").forEach((img) => ((img as HTMLImageElement).sizes = `${width}px`)));

    pages = paginate();
    pages.forEach((page, i) => {
      page.querySelector(":scope > .nb-pageno")?.remove();
      const no = document.createElement("span");
      no.className = "nb-pageno";
      no.setAttribute("aria-hidden", "true");
      no.textContent = `p. ${i + 1}`;
      page.append(no);
      if (flow) page.dataset.title = chapterOf(page);
    });

    // stay on the same bit of the post after a redo.
    let found = flow ? 0 : Math.max(0, pages.indexOf(shown));
    if (flow) pages.forEach((page, i) => startOf(page) <= from && (found = i));
    view = found - (found % perView);
    render();
  }

  function render() {
    put(left, perView === 2 ? pages[view] : undefined);
    put(right, perView === 2 ? pages[view + 1] : pages[view]);
    put(front);
    put(back);
    leaf.classList.remove("on");

    const last = Math.min(view + perView, pages.length);
    const hasNext = view + perView < pages.length;
    nextCurl.hidden = !hasNext;
    prevCurl.hidden = view === 0;

    if (now) now.textContent = last - view > 1 ? `${view + 1}–${last}` : String(view + 1);
    if (total) total.textContent = String(pages.length);
    if (title) title.textContent = pages[view]?.dataset.title ?? "";
    if (prev) prev.disabled = view === 0;
    if (next) next.disabled = !hasNext;
    bar?.classList.toggle("ready", pages.length > perView);

    // preload pics a few pages ahead so no blank flips.
    pages.slice(Math.max(0, view - 2), view + 3 * perView + 2).forEach((page) =>
      page.querySelectorAll<HTMLImageElement>('img[loading="lazy"]').forEach((img) => (img.loading = "eager")),
    );
  }

  function turn(direction: 1 | -1) {
    const target = view + direction * perView;
    if (busy || target < 0 || target >= pages.length) return;

    // keep the notebook on screen while flipping.
    const box = book.getBoundingClientRect();
    if (box.top < 0 || box.bottom > window.innerHeight) {
      window.scrollTo({ top: window.scrollY + box.top - 90 });
    }
    play("tap");

    const finish = () => {
      busy = false;
      view = target;
      render();
      if (pending) {
        pending = false;
        build();
      }
    };

    if (reduce) {
      finish();
      return;
    }

    // set up what's under the leaf, then flip.
    if (perView === 2 && direction === 1) {
      put(front, pages[view + 1]);
      put(back, pages[view + 2]);
      put(right, pages[view + 3]);
    } else if (perView === 2) {
      put(front, pages[view - 1]);
      put(back, pages[view]);
      put(left, pages[view - 2]);
    } else if (direction === 1) {
      put(front, pages[view]);
      put(right, pages[view + 1]);
    } else {
      put(front, pages[view - 1]);
    }

    busy = true;
    leaf.classList.add("on");
    const options: KeyframeAnimationOptions = {
      duration: DURATION,
      easing: EASE,
      direction: direction === 1 ? "normal" : "reverse",
    };

    // single page, the leaf flips behind the coil and fades.
    const frames: Keyframe[] =
      perView === 2
        ? [{ transform: "rotateY(0deg)" }, { transform: "rotateY(-180deg)" }]
        : [
            { transform: "rotateY(0deg)", opacity: 1 },
            { transform: "rotateY(-110deg)", opacity: 1, offset: 0.6 },
            { transform: "rotateY(-180deg)", opacity: 0 },
          ];

    front.querySelector(".nb-shade")!.animate([{ opacity: 0 }, { opacity: 0.9 }], options);
    back.querySelector(".nb-shade")!.animate([{ opacity: 0.9 }, { opacity: 0 }], options);
    leaf.animate(frames, options).finished.then(finish);
  }

  // redo pages on resize or when pics load.
  let timer = 0;
  const rebuild = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (busy) pending = true;
      else build();
    }, 150);
  };

  // page size follows the window, so redo pages when width or height moves.
  let lastSize = "";
  new ResizeObserver(() => {
    const size = `${book.clientWidth}x${measure.clientHeight}`;
    if (size === lastSize) return;
    const first = !lastSize;
    lastSize = size;
    if (!first) rebuild();
  }).observe(book);

  // bold and italic faces load late, redo pages once they land.
  document.fonts?.addEventListener("loadingdone", rebuild);

  // redo once per picture the first time it loads, its real size can change the layout.
  const loaded = new Set<string>();
  book.addEventListener(
    "load",
    (event) => {
      const img = event.target as HTMLImageElement;
      if (img.tagName !== "IMG" || loaded.has(img.currentSrc)) return;
      loaded.add(img.currentSrc);
      rebuild();
    },
    true,
  );

  prev?.addEventListener("click", () => turn(-1));
  next?.addEventListener("click", () => turn(1));

  document.addEventListener("keydown", (event) => {
    if ((event.target as HTMLElement).closest("input, textarea, [contenteditable]")) return;
    if (event.key === "ArrowRight") turn(1);
    if (event.key === "ArrowLeft") turn(-1);
  });

  // swipe on touch screens.
  let sx = 0;
  let sy = 0;
  spread.addEventListener("pointerdown", (event) => {
    sx = event.clientX;
    sy = event.clientY;
  });
  spread.addEventListener("pointerup", (event) => {
    if (event.pointerType === "mouse") return;
    const dx = event.clientX - sx;
    const dy = event.clientY - sy;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) turn(dx < 0 ? 1 : -1);
  });

  // in page links jump to the page that has the target.
  const goTo = (id: string) => {
    const target = id ? document.getElementById(decodeURIComponent(id)) : null;
    const index = target ? pages.findIndex((page) => page.contains(target)) : -1;
    if (index < 0 || busy) return false;
    view = index - (index % perView);
    render();
    target!.scrollIntoView({ block: "nearest" });
    return true;
  };

  document.addEventListener("click", (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    if (link && goTo(link.hash.slice(1))) event.preventDefault();
  });

  const start = () => {
    build();
    if (location.hash) goTo(location.hash.slice(1));
  };

  // wait for real fonts before measuring.
  if (flow && document.fonts && document.fonts.status !== "loaded") document.fonts.ready.then(start);
  else start();
}
