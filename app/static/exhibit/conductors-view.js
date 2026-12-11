// exhibit/conductors-view.js
//
// The by-conductor explorer: everyone who has conducted a New Year's Concert of
// the Wiener Philharmoniker, in the order they first did, beside one
// conductor's card — the portrait large where the exhibit has one, their years
// on the podium, and, where the exhibit holds their recording of the current
// piece, the one tap that plays it.
//
// The second of the non-comparative views (plan §2.4, §11), built on the same
// three decisions as years-view.js and re-deriving none of them:
//
//   * DRAWN OVER the viewport's strips and commentary (main.js mounts it as an
//     absolutely positioned layer), so the listening machinery underneath keeps
//     running and the other half of the table hears no difference — in the
//     default OVERLAY layout; `?explorers=zone` puts the roster in the explorer
//     zone and the card in the side slot instead (explorer-shell.js).
//   * READS ONLY the concerts sidecar (concerts.js — its `conductors` index is
//     pure indexing of the series) plus two facts from the payload: the piece's
//     title and which files are playable. Names and years are the archives'.
//   * ALLOWED TO CARRY TEXT, like the by-year view, because it lives on one
//     reader's half. So the portraits sentence (§11(d)) is at its foot too: this
//     is where a portrait is shown LARGE, and a CC BY / CC BY-SA photograph may
//     not be shown without its credit — nothing labels the medallion itself.
//
// THE YEARS ON THE CARD ARE BUTTONS since 2026-09-18 — the user reversed plan
// §11(f)'s ruling by name ("I cannot imagine that inter-explorer-navigation will
// not be wanted"). They had been marks so the October testing would not be
// comparing two navigations at once; that cost was accepted. A year opens the
// by-year explorer on that concert, in this same half. The band remains the way
// IN to an explorer; this is the way ACROSS.
//
// One conductor, ONE sitting, since 0.68.0: the portraits are freely-licensed
// photographs and Commons holds one usable picture of a person, so the array that
// used to hold a sitting per recording normally holds a single entry. The year
// against it is the PHOTOGRAPH's, not the concert's — Karajan is 1963 against a
// 1987 concert — which is the honest reading, and sometimes there is no reliable
// date at all (Boskovsky), in which case no year is shown.
//
// KIOSK RULE: nothing scrolls. The roster is two columns of finger-sized rows
// filled down then across, stepped to denser rows if the series ever outgrows
// the height (fitRoster); the card is a fixed stack that fits at the iPad
// geometry — spec 46 measures both.

import { portraitAbout, resolveText, t } from "./strings.js";
import { acknowledgeThen, initials } from "./middle-band.js";
import { aiDisclosure, createDyk } from "./dyk.js";
import { createExplorerShell, pulseShellHint, removeShell } from "./explorer-shell.js";

/**
 * @param {object} opts
 * @param {number} opts.viewport
 * @param {string} opts.language          resolved per viewport (plan §5.3)
 * @param {import("./concerts.js").Concerts|null} opts.concerts
 * @param {import("./concerts.js").Dyk|null} [opts.dyk]  the museum's "did you know?" text
 * @param {object} [opts.audienceStore]   AudienceStore; the story is told in THIS reader's register
 * @param {boolean} [opts.dykImages]      `?dykImages` — whether the story's figure is drawn
 * @param {string} [opts.dykFont]        `?dykFont` — the face the story is set in
 * @param {string} [opts.dykSkin]        `?dykSkin` — how the story block is drawn
 * @param {number} [opts.dykWidth]       `?dykWidth` — the pad's width, percent
 * @param {number} [opts.dykTilt]        `?dykTilt` — the pad's rotation, degrees
 * @param {object} opts.piece             the payload's piece (id, title map)
 * @param {(path: string) => string} opts.portraitUrl
 * @param {(file: string) => void} opts.onListen
 * @param {(view: string, at: object) => void} [opts.onExplore]  the OTHER explorer, on a fact
 * @param {string|null} [opts.initialConductor]  a name the sidecar knows
 * @param {"overlay"|"split"} [opts.layout]  one root over the half, or chooser + card apart (explorer-shell.js)
 * @param {(name: string) => void} [opts.onPick]  a READER's tap on a name, after it selects
 *   (the split layout opens the card on it; select() from outside does not call it)
 */
export function createConductorsView({
  viewport, language, concerts, piece, portraitUrl, onListen, onExplore = null,
  initialConductor = null, dyk = null, audienceStore = null, dykImages = true, dykFont = "print", dykSkin = "pad", dykWidth = 94, dykTilt = 1.3,
  layout = "overlay", onPick = null,
}) {
  const shell = createExplorerShell({ view: "conductors", viewport, layout });
  const { el, chooserEl, cardEl } = shell;

  const about = document.createElement("p");
  about.className = "cv-about";
  about.textContent = portraitAbout(language);

  if (!concerts) {
    // A degraded exhibit, said on the glass (the state.dataError precedent).
    const msg = document.createElement("p");
    msg.className = "cv-unavailable";
    msg.dataset.state = "unavailable";
    msg.textContent = t("years.unavailable", language);
    shell.mountUnavailable(msg, about);
    return {
      el, chooserEl, cardEl, select() {}, refit() {},
      state: () => ({ conductor: null, available: false }),
      destroy() {},
    };
  }

  const heading = document.createElement("h2");
  heading.className = "cv-heading";
  heading.textContent = t("conductors.heading", language);

  // Two columns beside the card in the overlay; three in the zone, which is
  // full-width and short (386 px), so the roster reads across rather than down.
  const roster = buildRoster(concerts, language, portraitUrl, dyk, layout === "split" ? 3 : 2);
  const detail = document.createElement("section");
  detail.className = "cv-detail";

  // The story, in the card under the conductor's own facts — the by-year
  // explorer's arrangement, one card down (user, 2026-09-18; dyk.js carries why
  // it is simply present rather than asked for).
  const story = createDyk({
    language,
    images: dykImages,
    font: dykFont,
    skin: dykSkin,
    width: dykWidth,
    tilt: dykTilt,
    audience: () => audienceStore?.get(viewport),
  });
  const unsubscribe = audienceStore?.subscribe((i) => {
    if (i !== viewport) return;
    story.refresh();
    paintAbout();
    // …and say what the switch was FOR, whether or not this card has a story to
    // re-tell in the new register (dyk.js pulseStoryHint says why).
    pulseShellHint(shell);
  });

  shell.mount({ heading, chooser: roster.el, card: [detail, about] });

  let selected = null;
  const pieceTitle = resolveText(piece?.title, { language }) || piece?.id || "";

  function select(name) {
    const c = concerts.byConductor.get(name);
    if (!c) return;
    selected = name;
    roster.paint(name);
    story.setEntry(dyk?.forConductor(name));
    renderDetail(detail, c, {
      language, pieceId: piece?.id, pieceTitle, portraitUrl, onListen, onExplore,
      story: story.el,
    });
    paintAbout();
  }

  // The credit follows the face: the card shows THIS conductor's portrait large,
  // so the foot names its photographer (strings.js, portraitAbout). And while the
  // story shows an AI illustration, the foot says what its spark means — after
  // every register switch too, since an illustration may be for some only.
  function paintAbout() {
    const c = selected && concerts.byConductor.get(selected);
    about.textContent = portraitAbout(language, c?.portraitCredit || null);
    if (story.showsAiImage()) about.append(" ", aiDisclosure(language));
  }
  roster.onPick((name) => {
    select(name);
    onPick?.(name);
  });

  // Resting selection: the conductor of the audible recording when the series
  // knows them, else the most recent conductor — the one a visitor most likely
  // saw on television (the by-year view's "newest concert" reasoning).
  const last = concerts.conductors[concerts.conductors.length - 1];
  select(
    initialConductor && concerts.byConductor.has(initialConductor)
      ? initialConductor
      : last?.name,
  );

  return {
    el,
    chooserEl,
    cardEl,
    select,
    state: () => ({ conductor: selected, available: true }),
    // Re-measure the roster's fit once the overlay is in the document (the
    // years view's refit precedent: a hidden tab never gets a frame).
    refit: () => {
      fitRoster(roster.el);
      story.remeasure();
    },
    destroy: () => {
      unsubscribe?.();
      removeShell(shell);
    },
  };
}

// ---------------------------------------------------------------------------
// The roster: one row per conductor in order of first concert — medallion,
// name, and their years (listed when three or fewer, else the span and a
// count). Filled down then across two columns, so the series' history reads
// down the left and continues down the right.
// ---------------------------------------------------------------------------

function buildRoster(concerts, language, portraitUrl, dyk, columns = 2) {
  const root = document.createElement("div");
  root.className = "cv-roster";
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", t("conductors.chooseConductor", language));
  const n = concerts.conductors.length;
  root.style.setProperty("--cv-cols", String(columns));
  root.style.setProperty("--cv-rows", String(Math.max(1, Math.ceil(n / columns))));
  // One column more, for a squished explorer zone (exhibit.css, @container zonebody).
  root.style.setProperty("--cv-cols-more", String(columns + 1));
  root.style.setProperty("--cv-rows-more", String(Math.max(1, Math.ceil(n / (columns + 1)))));

  const entries = new Map();
  let pick = () => {};

  for (const c of concerts.conductors) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cv-entry";
    b.dataset.conductor = c.name;
    b.dataset.years = String(c.years.length);
    if (c.playable.length) b.dataset.playable = "1";
    // The roster's second mark: this conductor has a story (dyk.js), like the
    // by-year grid's third mark on the six years that have one.
    if (dyk?.forConductor(c.name)) b.dataset.dyk = "1";
    b.setAttribute("aria-pressed", "false");

    const medallion = document.createElement("span");
    medallion.className = "cv-entry-medallion";
    const latest = c.portraits[c.portraits.length - 1];
    if (latest) {
      const img = document.createElement("img");
      img.className = "cv-entry-portrait";
      img.alt = "";
      img.decoding = "async";
      img.src = portraitUrl(latest.path);
      medallion.appendChild(img);
      medallion.dataset.portrait = "1";
    } else {
      medallion.textContent = initials(c.name);
    }

    const text = document.createElement("span");
    text.className = "cv-entry-text";
    const name = document.createElement("span");
    name.className = "cv-entry-name";
    name.textContent = c.name;
    const years = document.createElement("span");
    years.className = "cv-entry-years";
    years.textContent =
      c.years.length <= 3
        ? c.years.join(", ")
        : t("conductors.yearsSpan", language)
            .replace("{first}", String(c.first))
            .replace("{last}", String(c.last))
            .replace("{n}", String(c.years.length));
    text.append(name, years);
    b.append(medallion, text);
    b.addEventListener("click", () => pick(c.name));
    root.appendChild(b);
    entries.set(c.name, b);
  }

  return {
    el: root,
    onPick: (fn) => {
      pick = fn;
    },
    paint: (name) => {
      for (const [who, b] of entries) {
        const on = who === name;
        b.classList.toggle("is-selected", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      }
    },
  };
}

// ---------------------------------------------------------------------------
// The card.
// ---------------------------------------------------------------------------

function renderDetail(root, c, { language, pieceId, pieceTitle, portraitUrl, onListen, onExplore, story }) {
  root.textContent = "";
  root.dataset.conductor = c.name;

  const head = document.createElement("header");
  head.className = "cv-head";
  // The portrait LARGE — the newest sitting when there are several; the AI
  // mark is in the asset, so nothing is added here (plan §11(d)). Initials
  // otherwise, the band's own fallback, so the surfaces agree who has a face.
  const medallion = document.createElement("div");
  medallion.className = "cv-medallion-large";
  const latest = c.portraits[c.portraits.length - 1];
  if (latest) {
    const img = document.createElement("img");
    img.className = "cv-portrait";
    img.alt = "";
    img.decoding = "async";
    img.src = portraitUrl(latest.path);
    medallion.appendChild(img);
    medallion.dataset.portrait = "1";
    if (latest.year != null) medallion.dataset.portraitYear = String(latest.year);
  } else {
    medallion.textContent = initials(c.name);
  }
  const names = document.createElement("div");
  names.className = "cv-names";
  const h = document.createElement("h3");
  h.className = "cv-name";
  h.textContent = c.name;
  const summary = document.createElement("p");
  summary.className = "cv-summary";
  summary.textContent =
    c.years.length === 1
      ? t("conductors.summaryOne", language).replace("{year}", String(c.first))
      : t("conductors.summary", language)
          .replace("{n}", String(c.years.length))
          .replace("{first}", String(c.first))
          .replace("{last}", String(c.last));
  names.append(h, summary);
  if (c.roles.length) {
    // The archive's own literal ("Dirigent und Violine"), shown as data like
    // the programme titles — not a caption of ours.
    const role = document.createElement("p");
    role.className = "cv-role";
    role.textContent = c.roles.join(" · ");
    names.appendChild(role);
  }
  head.append(medallion, names);
  root.appendChild(head);

  // Their years: one small cell each, carrying the by-year grid's one mark — a
  // note where the exhibit can play that concert's recording, and only the marks
  // that earn their noise (user, 2026-09-18).
  //
  // A BUTTON where the other explorer can be reached, a span where it cannot, so
  // the DOM says which cells do something rather than every cell claiming to.
  // Nothing is added to the cell to announce it: the exhibit's tappables are
  // told apart by their frame, and a fourth mark on a 44 px cell that already
  // carries a numeral and a note would be noise (§6.3's rule, kept).
  const strip = document.createElement("div");
  strip.className = "cv-years";
  for (const concert of c.concerts) {
    const cell = document.createElement(onExplore ? "button" : "span");
    cell.className = "cv-year";
    cell.dataset.year = String(concert.year);
    cell.textContent = String(concert.year);
    if ((concert.playable || []).length) cell.dataset.playable = "1";
    if (onExplore) {
      cell.type = "button";
      // The numerals are the label a visitor reads; the aria-label says what the
      // tap DOES, which numerals alone cannot.
      cell.setAttribute(
        "aria-label",
        t("conductors.openYear", language).replace("{year}", String(concert.year)),
      );
      cell.addEventListener("click", () =>
        acknowledgeThen(cell, () => onExplore("years", { year: concert.year })),
      );
    }
    strip.appendChild(cell);
  }
  root.appendChild(strip);

  // Every sitting the exhibit has a face for, when there is more than one.
  if (c.portraits.length > 1) {
    const sittings = document.createElement("div");
    sittings.className = "cv-sittings";
    for (const p of c.portraits) {
      const fig = document.createElement("figure");
      fig.className = "cv-sitting";
      fig.dataset.year = String(p.year);
      const img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      img.src = portraitUrl(p.path);
      const cap = document.createElement("figcaption");
      cap.textContent = String(p.year);
      fig.append(img, cap);
      sittings.appendChild(fig);
    }
    root.appendChild(sittings);
  }

  // The story, under everything the archives say about them (user, 2026-09-18)
  // and above the way into their music, so the Listen buttons stay last.
  if (story) root.appendChild(story);

  // The way into the music: one button per recording of the current piece
  // from their concerts (the newest first, like the portrait).
  const playable = c.playable.filter((p) => p.piece === pieceId).slice().reverse();
  if (playable.length) {
    const foot = document.createElement("div");
    foot.className = "cv-foot";
    for (const p of playable) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cv-listen";
      btn.dataset.file = p.file;
      btn.dataset.year = String(p.year);
      btn.textContent = t("conductors.listen", language)
        .replace("{piece}", pieceTitle)
        .replace("{year}", String(p.year));
      btn.addEventListener("click", () => onListen(p.file));
      foot.appendChild(btn);
    }
    root.appendChild(foot);
  }
}

/**
 * Make the roster fit its height. Eighteen conductors in two columns of nine
 * fit at the iPad geometry with room to spare (measured); the series gains a
 * conductor a year at most, so this steps the rows through two denser
 * treatments only when the grid genuinely overflows — the same measured
 * degrade as the programme list, for the same reason: a clipped roster would
 * lose its newest conductor invisibly.
 */
function fitRoster(root) {
  const STEPS = ["", "is-dense", "is-denser"];
  const overflows = () =>
    root.scrollHeight > root.clientHeight + 1 || root.scrollWidth > root.clientWidth + 1;
  const apply = () => {
    sizeRows(root);
    for (let i = 0; i < STEPS.length; i++) {
      root.classList.remove("is-dense", "is-denser");
      if (STEPS[i]) root.classList.add(STEPS[i]);
      if (!overflows()) return;
    }
    root.dataset.overflow = "1";
  };
  if (root.isConnected && root.clientHeight) apply();
  else requestAnimationFrame(apply);
}

/** A row never grows past this, however tall the overlay is. */
const ROW_MAX = 84;
/** Nor does a medallion — past it the name loses the width it needs. */
const MEDALLION_MAX = 64;
const MEDALLION_MIN = 30;

/**
 * Size the rows and their medallions to the height the roster actually has
 * (user, 2026-09-18: the portraits were tiny and the rows all padding).
 *
 * The roster divides its height into `--cv-rows` equal tracks, so a row is as
 * tall as the overlay makes it — 56 px at the kiosk's two-up geometry, but 127
 * px at one viewport, where a fixed 44 px medallion sat in 83 px of air. Both
 * numbers now come from the track:
 *
 *  * `--cv-track` CAPS the row, so a tall overlay gets a compact list centred in
 *    it rather than nine rows stretched to twice the size of their contents.
 *  * `--cv-med` fills what the row then has, and the two pictograms follow it
 *    (exhibit.css derives their offsets from the same variable).
 *
 * The medallion is then given back whatever the NAMES turn out to need, because
 * the real ceiling is horizontal and it is not the same on every screen — see
 * widestOverflow.
 *
 * At the kiosk this is a no-op on the track (56 px is already under the cap) and
 * takes the medallion 44 → 48, so spec 46.8's fit is unchanged.
 */
function sizeRows(root) {
  const rows = Number(getComputedStyle(root).getPropertyValue("--cv-rows")) || 1;
  const gap = parseFloat(getComputedStyle(root).rowGap) || 0;
  const height = root.clientHeight;
  if (!height || !rows) return;
  const track = Math.floor((height - gap * (rows - 1)) / rows);
  const capped = Math.min(track, ROW_MAX);
  let medallion = Math.max(MEDALLION_MIN, Math.min(capped - 8, MEDALLION_MAX));
  root.style.setProperty("--cv-track", `${capped}px`);
  // `--cv-med-FIT`, not `--cv-med`: an inline custom property would outrank the
  // density steps' own declaration, and a roster that had to go dense could
  // then never shrink its medallion. The stylesheet resolves which wins.
  root.style.setProperty("--cv-med-fit", `${medallion}px`);
  // …then hand back whatever the NAMES need. Two passes, because giving the
  // width back can only help: the deficit is exact, and the second pass is the
  // check rather than a search.
  for (let pass = 0; pass < 2; pass++) {
    const over = widestOverflow(root);
    if (over <= 0 || medallion <= MEDALLION_MIN) break;
    medallion = Math.max(MEDALLION_MIN, medallion - over - 1);
    root.style.setProperty("--cv-med-fit", `${medallion}px`);
  }
}

/**
 * How many pixels the longest name or year phrase is short of its column.
 *
 * THE OVERFLOW THIS CATCHES IS INVISIBLE TO `fitRoster`: `.cv-entry-name`
 * ellipsises, so the roster's own `scrollWidth > clientWidth` check never fires
 * and a truncated "Nikolaus Harnon…" ships looking deliberate. Found on the
 * kiosk itself (user's photograph, 2026-09-18) after the medallion grew — the
 * 1024 px test geometry had 10 px to spare and the real screen did not, which
 * is exactly why the medallion is now measured against the names rather than
 * capped at a number that happened to fit one device.
 */
function widestOverflow(root) {
  let over = 0;
  for (const text of root.querySelectorAll(".cv-entry-text")) {
    const room = text.clientWidth;
    if (!room) continue;
    for (const line of text.children) {
      if (line.scrollWidth > room) over = Math.max(over, line.scrollWidth - room);
    }
  }
  return over;
}
