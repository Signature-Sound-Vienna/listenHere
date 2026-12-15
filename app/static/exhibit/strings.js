// exhibit/strings.js
//
// Every visitor-visible string goes through here. No inline literals anywhere in
// the exhibit, from week 1 — because German plus English is release-blocking for
// December and retrofitting i18n across every view is the expensive way to do it
// (plan §6.6, §7.7).
//
// Two separate jobs, deliberately not conflated:
//
//   * `t(key, lang)` — UI CHROME. Short, ours, translated in-house, and keyed.
//   * `resolveText(value, {language})` — AUTHORED ANNOTATION CONTENT. Arrives from
//     the merged payload as a language-tagged object, not from this catalogue.
//     `audience` selects WHICH annotations are shown, and is a filter applied
//     before this point; language selects which text of the one that survived.
//
// Both take the language EXPLICITLY rather than reading a global, because audience
// and language are resolved PER VIEWPORT — the two halves of the table can differ
// at the same time, so there is no single "current language" to read (plan §5.3).
//
// No Latin-only layout assumptions: if Japanese or Chinese follow, they need
// different fonts, different line-breaking, and roughly 40% more width — worst in
// the narrow, two-sided middle band. Hence the middle band carries no labels at
// all (plan §6.3), which is why this catalogue is as small as it is.
//
// ZERO imports, by rule (see ENGINE-WANTS.md).

/**
 * The SOURCE language (user, 2026-11-30: English is the single source; German is
 * a translation like any other). Every chain of fallbacks ends here.
 */
export const FALLBACK_LANGUAGE = "en";

/**
 * Where a DRAFT translation sits in a language map: `{"de~draft": "…"}` beside, or
 * instead of, a reviewed `{"de": "…"}`. Drafts are read only when the page runs
 * with `?i18nDrafts=1` (setDrafts), so one compiled file serves staff and
 * visitors alike. tools/prep_exhibit_i18n.py writes the same suffix.
 */
export const DRAFT_SUFFIX = "~draft";

/**
 * The UI catalogue: the ENGLISH, keyed. Keys are dotted and stable.
 *
 * No other language lives here any more (step M3, 2026-11-30). Translations are
 * kept in hand-editable sheets (`content/i18n/<lang>/ui.md`), compiled by
 * tools/prep_exhibit_i18n.py into `data/i18n/ui.js`, and merged in before the first paint by
 * registerTranslations (i18n.js) — so every translation has exactly one home, and the
 * developer adding a string writes the English and its rule here, together. If
 * the translations are absent, the English still works.
 */
const CATALOGUE = {
  "app.title": { en: "Same Procedure…?" },
  // The attract band (attract.js): the first SHARED surface allowed to carry
  // text — it exists only while nobody is at the table, so the two-readers
  // tension of the middle band (plan §6.3) does not arise. Each copy shows ONE
  // language, its reader's (user, 2026-09-08). The title stays English by design
  // (user, 2026-09-07).
  "attract.eyebrow": { en: "Vienna's New Year's Concerts" },
  "attract.title": { en: "Same Procedure as Every Year?" },
  "attract.intro": {
    en: "Every New Year's Day the Wiener Philharmoniker perform pieces from the Strauss repertoire to an audience of millions around the world, and never the same way twice. Use this exhibit to listen your way through the recordings, lined up note-for-note. Switch between them mid-phrase to explore the differences!",
  },
  // The room is already listening — the loop plays — so the tap BEGINS, it does not
  // start the listening (user, 2026-09-08).
  // Not "a recording": under the strap the intended tap is a medallion, and the
  // band itself takes the first tap anyway — any tap begins (user, 2026-09-08).
  "attract.tap": { en: "Tap to get started" },
  "attract.fwf": {
    en: "A science communication project funded by the Austrian Science Fund (FWF): https://doi.org/10.55776/SCP1556025",
  },
  // The landing page (?landing=page, landing.js; 2026-12-14). The hook is a DRAFT
  // for the museum and Chanda to correct (user, 2026-12-14). {years} is a list of
  // years and ranges ("1955–1979", "1988, 1991"); "conducts" is for a concert
  // still to come (Sokhiev, 2027).
  "landing.hook": { en: "Explore the music and the history of Vienna's most famous concerts." },
  // While music plays, the sheet says what is heard (user, 2026-12-15): two small
  // headings, over the piece and over the conductor's portrait, and under the
  // portrait the concert's year.
  "landing.hearing": { en: "You are now hearing:" },
  "landing.performed": { en: "Performed by:" },
  "landing.concert": { en: "New Year's Concert {year}" },
  "landing.conducted": { en: "Conducted {years}" },
  "landing.conducts": { en: "Conducts {years}" },
  "listen.nowPlaying": { en: "Now playing" },
  "listen.tapToListen": { en: "Tap a recording to hear it" },
  // PROVISIONAL wording, to be settled by the user testing in Oct/Nov 2026.
  //
  // The KEYS track the internal audience ids, which come from the authored source
  // filenames (Alignment_Fledermaus_{Kids,Adults,Expert}.json) and are stamped on
  // every annotation in the payload — so `audience.expert` displays as "Scholars"
  // while staying keyed on `expert`. Do not "fix" that mismatch by renaming the
  // key: the lookup is t("audience." + <the payload's audience value>).
  "audience.kids": { en: "Kids" },
  "audience.adults": { en: "Adults" },
  "audience.expert": { en: "Scholars" },
  // The ?audienceAll=1 union mode (config.js) — a UI pseudo-audience, so it is
  // catalogue chrome here rather than a payload id like the three above.
  "audience.all": { en: "All" },
  // aria-labels only: the buttons themselves show +/− glyphs, which need no
  // translation on a two-language surface (same rule as the middle band).
  "zoom.in": { en: "Zoom in" },
  "zoom.out": { en: "Zoom out" },
  // The waveform/ribbon switch (?ribbon): aria-labels only, glyphs on screen.
  "look.wave": { en: "Show waveforms" },
  "look.ribbon": { en: "Show sections" },
  "look.ghost": { en: "Show sections over faint waveforms" },
  // The language picker (?langPicker=globe): aria-label only, a globe on screen;
  // the languages in its list are their own names (registry endonyms).
  "language.choose": { en: "Choose a language" },
  "transport.play": { en: "Play" },
  "transport.pause": { en: "Pause" },
  // aria-label only: the side panel's close control shows an × glyph
  // (main.js, ?sideSlot=…) — nothing to translate on the glass itself.
  "panel.close": { en: "Close the side panel" },
  // The pin-expiry warning (config.pinExpiry, main.js): shown near the
  // deadline; tapping re-arms the reading time.
  "panel.keepReading": { en: "Keep reading…" },
  // The detail header's jump control (config.detailJump, main.js): make a
  // recording this annotation targets audible at its first region — reading
  // without jumping stays possible, jumping is one tap. PROVISIONAL wording,
  // to be settled by the Oct/Nov user testing.
  "panel.jumpToAnnotation": { en: "Jump to annotation" },
  // The detail header's MARK control, beside the jump (?marker=glass only):
  // puts this reader's own marker on the annotation's first region. Deliberately
  // a labelled button rather than a bare glass glyph — a magnifying glass with
  // no chrome invites a visitor to try to DRAG it, and the draggable one is the
  // object on the hook. PROVISIONAL wording, like the jump beside it.
  "panel.markAnnotation": { en: "Mark" },
  // The peel-off card over a per-recording ANSWER (?reveal=peel, peel.js): a
  // tap or a drag peels it. PROVISIONAL wording (the user, 2026-10-20: "maybe
  // just labeled 'show answer'").
  "panel.showAnswer": { en: "Show answer" },
  "panel.showAnswerLong": {
    en: "Show the answer for this recording — tap, or peel the card back",
  },
  "panel.markAnnotationLong": {
    en: "Place my marker at the start of this annotation",
  },
  // Turn-taking (plan §4.3; ?turnPolicy=…, turns.js). These render on the
  // viewports' own surfaces, so unlike the middle band they MAY carry language
  // — each half shows its own reader's copy. PROVISIONAL wording, to be
  // settled by the Oct/Nov user testing like the audience labels above.
  "turn.prompt": { en: "The other side wants to choose the music." },
  "turn.grant": { en: "Go ahead" },
  "turn.deny": { en: "Not yet" },
  "turn.waiting": { en: "Waiting for the other side…" },
  "turn.denied": { en: "The other side is still listening." },
  "turn.taken": { en: "The other side changed the recording." },
  "state.loading": { en: "Loading…" },
  "strap.prev": { en: "Previous recording" },
  "strap.next": { en: "Next recording" },
  // The listening marker (?marker=glass): aria only — the glass is a physical
  // object and deliberately carries no words on screen.
  "marker.glass": { en: "Listening marker" },
  "marker.ghost": { en: "The other visitor’s marker" },
  "state.nothingForAudience": { en: "Nothing here for this view — try another." },
  // A kiosk that fails must say so on the glass, not only in a console nobody can
  // open. The message names no cause on purpose: the visitor cannot act on one and
  // the technician has the console.
  "state.dataError": { en: "This exhibit is temporarily unavailable." },
  // The per-viewport VIEW SWITCH (?viewSwitch=1, ?views=…; main.js): the
  // listening interface, or the by-year explorer of the whole New Year's
  // Concert series (plan §11). These render on the viewport's own toolbar, so
  // like the turn notices they may carry language. PROVISIONAL wording, to be
  // settled by the Oct/Nov user testing.
  "view.listen": { en: "Listen" },
  "view.years": { en: "Year by year" },
  "view.conductors": { en: "Conductors" },
  // The explorer zone's tabs (?explorers=zone, roadmap 29): the wireframe's
  // wording; a tab names the chooser it shows, so "By …" rather than a title.
  "zone.years": { en: "By year" },
  "zone.conductors": { en: "By conductor" },
  "zone.tabs": { en: "Explore the New Year's Concerts" },
  "zone.close": { en: "Close the explorer" },
  "zone.lead": { en: "Explore:" },
  "card.close": { en: "Close the card" },
  // The way out of an explorer, back into the listening view — since the band is
  // the way IN (plan §11(f)) and the toolbar switch only the fallback entry.
  //
  // TWO STRINGS FOR ONE CONTROL, since 2026-09-19: the short word is what the
  // button SHOWS, where it shares a strip with the audience switch and a title;
  // the sentence is its aria-label, for a reader who cannot see what is behind
  // the overlay. The short one is a substring of the long one on purpose — a
  // visible label that is not part of the accessible name is a trap for anyone
  // driving the glass by voice.
  //
  // It was an × until 2026-09-19 (user): an × says "dismiss", and this goes
  // somewhere.
  "view.back": { en: "Back" },
  "view.close": { en: "Back to listening" },
  // aria-labels only, for the band's tappable facts (?bandTap, mirrored
  // band): the facts themselves are a proper name and a year, so the glass
  // stays wordless per the band's no-labels rule.
  "band.openYear": { en: "Open the New Year's Concert of {year}" },
  "band.openConductor": { en: "Open {name}" },
  // The by-year explorer (years-view.js). The concert facts themselves —
  // titles, composers, conductors — arrive from the concerts sidecar as data
  // (German, as the archives wrote them; composers carry a language map), so
  // only the chrome is here.
  "years.heading": { en: "The New Year's Concerts of the Wiener Philharmoniker" },
  "years.founding": { en: "The founding concert, on New Year's Eve" },
  "years.noConcert": { en: "No concert was given this year." },
  "years.afterArchives": { en: "This concert is not yet in our archives." },
  "years.missing": { en: "This concert is missing from our archives." },
  "years.programme": { en: "Programme" },
  // The author's own caveat (2026-09-02): the archives list the printed
  // programme, and the encores — the Blue Danube, the Radetzky March — were
  // often not written down.
  "years.programmeCaveat": {
    en: "As listed in the concert archives. Encores were often not recorded.",
  },
  "years.programmeUnknown": { en: "The programme is not in our archives." },
  "years.with": { en: "With" },
  "years.inLibrary": { en: "On disc in the project's collection" },
  // The direct route from a concert to its music: switches the transport to
  // the recording of this piece from that concert (the aligned switch, like a
  // strip tap) and returns to the listening view. `{piece}` is the payload's
  // piece title, resolved per language.
  "years.listen": { en: "Listen to {piece} from this concert" },
  "years.onProgramme": { en: "{piece} was on the programme." },
  "years.unavailable": { en: "The concert history is temporarily unavailable." },
  "years.chooseYear": { en: "Choose a year" },
  // The by-conductor explorer (conductors-view.js). Names, years, and the
  // archives' role literals are data from the sidecar; only the chrome is here.
  "conductors.heading": { en: "The conductors of the New Year's Concerts" },
  "conductors.chooseConductor": { en: "Choose a conductor" },
  "conductors.summary": { en: "{n} New Year's Concerts, {first} to {last}" },
  // The roster row's years. A conductor with three or fewer is listed by year —
  // you can count three. Beyond that it is a span, and the count rides WITH it
  // rather than in a badge of its own (user, 2026-09-18): one fact, one phrase.
  // The whole phrase is the string, punctuation included, so a translation can
  // reorder it rather than having brackets hardcoded around a number.
  "conductors.yearsSpan": { en: "{first}–{last} ({n} concerts)" },
  "conductors.summaryOne": { en: "One New Year's Concert, in {year}" },
  // The direct route from a conductor to their music: one button per recording
  // of the current piece the exhibit holds from their concerts.
  "conductors.listen": { en: "Listen to {piece} from {year}" },
  // THE WAY ACROSS to the other explorer (user, 2026-09-18, reversing §11(f)).
  // Neither string is ever DRAWN — the cells carry numerals and the card carries
  // a name, and §6.3's wordless rule holds on both. They are the aria-labels,
  // which is the one place the exhibit may say in words what a tap does: a
  // screen reader hearing "2010" alone learns nothing about where it leads.
  "conductors.openYear": { en: "See the New Year's Concert of {year}" },
  "years.openConductor": { en: "See every New Year's Concert of {conductor}" },
  // THE ONE PLAIN SENTENCE the portraits need (plan §5.5, §11(d)) — this view is
  // the first surface allowed to carry text. It used to explain the AI mark; since
  // 0.68.0 the portraits are photographs and it carries their credit instead.
  // "Did you know?" (dyk.js) — the museum's authored text about six concerts
  // and six conductors, in the reader's own register. Only the chrome is here;
  // the text itself, and each year's hook, are Chanda's, and arrive as content
  // from data/dyk.json (content/dyk/).
  "dyk.heading": { en: "Did you know?" },
  // Inside the placeholder frame that stands in for a picture the exhibit may
  // not yet show (licence unresolved — content/dyk/README.md).
  "dyk.imagePending": { en: "Picture to come" },
  // The plan's §5.5 disclosure for the illustrations we made with AI: the spark
  // burned into each picture, said in words ONCE, with the spark itself drawn in
  // the sentence at {sigil} (dyk.js aiDisclosure). On the explorer's foot while
  // such a picture is shown, and in its lightbox (user, 2026-10-20 — it replaced
  // a "made with AI" line under every caption).
  "dyk.aiImages": {
    en: "Images showing {sigil} were generated using AI (Google Gemini).",
  },
  // At the foot of the opened scroll (?dykHome=scroll, dyk-scroll.js): its
  // pictures were painted by an AI model from our own drawings.
  "dyk.aiScroll": { en: "This scroll is an AI-generated illustration." },
  // A real picture in the story opens big on a tap (dyk.js openLightbox).
  "dyk.enlarge": { en: "Show the picture bigger" },
  "dyk.closeImage": { en: "Close the picture" },
  // THE PORTRAIT CREDIT (0.68.0). The Gen-AI portraits are gone — image models
  // will no longer render living public figures — and freely-licensed photographs
  // replaced them. That swapped one obligation for another: the AI batch had to be
  // DISCLOSED, and a CC BY / CC BY-SA photograph has to be ATTRIBUTED, which is a
  // licence condition rather than a courtesy.
  //
  // The band carries no labels (plan §6.3), so the credit lives here, at the foot
  // of the explorers, where the AI sentence used to. It names the photographer of
  // the picture CURRENTLY on the glass rather than listing all eighteen: eighteen
  // lines do not fit a kiosk that must not scroll, and a credit beside its own
  // image is the stronger reading of the licence anyway.
  "about.portraitsPhoto": {
    en: "The conductor portraits are photographs from Wikimedia Commons.",
  },
  "about.portraitCredit": {
    en: "Photo: {artist} ({licence}).",
  },
  // THE ILLUSTRATED SET (2026-11-27, tools/portrait_restyle/): the medallions are
  // now AI-generated illustrations made from those photographs, so the AI batch's
  // obligation is BACK and the photo's stays: DISCLOSE the generation, and still
  // ATTRIBUTE the photograph, since a CC BY / BY-SA credit travels with its
  // derivatives. The photo strings above stay for the photo set kept in
  // portraits/photo/.
  "about.portraitsIllustrated": {
    en: "The conductor portraits are illustrations generated by an AI model from photographs on Wikimedia Commons.",
  },
  "about.portraitCreditAfter": {
    en: "After a photo by {artist} ({licence}).",
  },
  // THE TOUR (roadmap 27; tour-steps.js, ../js/tour/tour.js). English only for
  // now, like every other new string: German is Chanda's. A `.kids` twin is
  // picked automatically where the reader's audience is "kids" (main.js's
  // resolver, via hasString) — kid-hood is declared once, at the audience
  // switch, and taken over everywhere (user, 2026-09-23). WORDING RULE (user):
  // never imply that the annotated passages are worth more than the rest —
  // our visitors are Strauss enthusiasts; say straight what a thing is.
  // The intro's wording is a first draft, NOT final (user, 2026-09-23).
  "tour.intro.title": { en: "Same procedure every year?" },
  "tour.intro": {
    en: "At this station you travel through the history of the New Year's Concert by its recordings. Listen, switch between performances while the music plays, and compare them note for note: how the Philharmonic's playing has changed across the years and under different conductors, and how other orchestras play the same music.",
  },
  "tour.intro.kids": {
    en: "Here you can hear the same piece played by different orchestras and conductors, jump between them while the music plays, and listen for what changes.",
  },
  // {name} in the two "stripes" texts is one of the four phrases below, filled
  // from the recording's metadata (main.js recordingLabel).
  "tour.who": { en: "{conductor}, {year}, with the {ensemble}" },
  "tour.who.noEnsemble": { en: "{conductor}, {year}" },
  "tour.who.noConductor": { en: "the {ensemble}, {year}" },
  "tour.who.unidentified": { en: "an unidentified orchestra, {year}" },
  "tour.stripes": { en: "You are hearing {name}. Each stripe is one recording of the same piece, lined up note for note with the others." },
  "tour.stripes.kids": { en: "You are hearing {name}. Every stripe is one recording of the same piece, and they all line up note for note." },
  "tour.switch": { en: "Tap another stripe to switch to that recording. The music carries on from the same place in the piece." },
  "tour.switch.kids": { en: "Tap a different stripe and the music jumps to that recording, right where it is now." },
  "tour.switch.requested": { en: "You have asked the other listener for the turn. It comes to you in a moment, unless they decline." },
  "tour.switch.denied": { en: "The other listener kept the turn for now. Try again in a moment." },
  "tour.marker": {
    en: "The glass is your own marker. Drag it from its hook onto a stripe to mark that moment in every recording; your switches then land there. Pull it off the stripes to put it away.",
  },
  "tour.marker.kids": {
    en: "The magnifying glass is your bookmark. Drag it onto a stripe to mark a moment, and the music starts from your mark whenever you switch. Drag it back off to put it away.",
  },
  "tour.strap": { en: "The medallions switch recordings too, keeping your place in the music." },
  "tour.zoom": { en: "Zoom in to see the waveforms in detail, and out again." },
  "tour.look": {
    en: "Show the music's sections as coloured blocks instead of the waveforms, or the two together.",
  },
  "tour.look.kids": {
    en: "Swap the wiggly lines for coloured blocks, one for each part of the music, or see both at once.",
  },
  "tour.look.two": { en: "Show the music's sections as coloured blocks instead of the waveforms." },
  "tour.look.two.kids": { en: "Swap the wiggly lines for coloured blocks, one for each part of the music." },
  "tour.audience": { en: "Choose how much to read: written for children, for everyone, or for experts." },
  "tour.audience.kids": { en: "Choose who the notes are written for: children, everyone, or experts." },
  "tour.chips": { en: "These chips mark passages that an expert musicologist has annotated. Tap one and the music goes there." },
  "tour.chips.kids": { en: "These chips are notes from a music expert about moments in the piece. Tap one to jump there." },
  "tour.explore": { en: "The band names who is conducting and when. Tap the name or the year to explore every New Year's Concert since 1939." },
  "tour.done": { en: "Tap ? at any time to see these hints again." },
  "tour.done.kids": { en: "Tap ? whenever you want to see these hints again." },
  "tour.explorer": { en: "Every New Year's Concert since 1939: tap a year for its programme and conductor, or a conductor for their years." },
  "tour.back": { en: "Back returns you to the recordings." },
  "tour.next": { en: "Next" },
  "tour.close": { en: "Close" },
  "tour.skip": { en: "Skip tour" },
  "tour.help": { en: "Show me how this works" },
};

let _debug = false;
/** Turn missing-key reporting on; the exhibit passes config.debug straight in. */
export function setDebug(on) {
  _debug = !!on;
}

const _warned = new Set();
function _warnOnce(what) {
  if (!_debug || _warned.has(what)) return;
  _warned.add(what);
  console.warn("strings: " + what);
}

// --- the language registry (step M1) ----------------------------------------
//
// content/i18n/languages.json, compiled to data/i18n/languages.js by the prep tool
// and handed in by i18n.js before the first paint: the ONLY list of languages. Until it
// arrives, or if it never does, the registry knows the source language alone —
// which is what the exhibit can always show.

let _languages = {
  [FALLBACK_LANGUAGE]: { endonym: "English", locale: "en-GB", dir: "ltr", fallback: [], status: "published" },
};

/** Install the registry (languages.json's content: `{source, languages}`). */
export function registerLanguages(registry) {
  const langs = registry?.languages;
  if (!langs || typeof langs !== "object" || !langs[FALLBACK_LANGUAGE]) {
    _warnOnce("language registry ignored: it lacks the source language");
    return;
  }
  _languages = langs;
}

/** Every registered language code, in the registry's order. */
export function languageCodes() {
  return Object.keys(_languages);
}

/** A language's registry entry (endonym, locale, dir, fallback, status, …), or null. */
export function languageInfo(code) {
  return _languages[code] ?? null;
}

/** The `lang` and `dir` an element in `code` carries (step M0). */
export function langAttrs(code) {
  return { lang: code, dir: _languages[code]?.dir === "rtl" ? "rtl" : "ltr" };
}

/** The Intl locale for `code`: the registry's, else the code itself. */
export function localeFor(code) {
  return _languages[code]?.locale ?? code ?? _languages[FALLBACK_LANGUAGE].locale;
}

// --- translations and drafts (step M3) --------------------------------------

let _drafts = false;
/** Show `draft` translations (`?i18nDrafts=1`, staff only). */
export function setDrafts(on) {
  _drafts = !!on;
}

/**
 * Merge the compiled translations (data/i18n/ui.js's `strings`: key → {lang
 * or lang~draft: text}) into the catalogue. The English is never overwritten, and
 * a key the catalogue no longer has is skipped (the prep tool reports it as
 * orphaned).
 */
export function registerTranslations(strings) {
  for (const [key, texts] of Object.entries(strings || {})) {
    const entry = CATALOGUE[key];
    if (!entry) {
      _warnOnce(`translation for unknown key "${key}" ignored`);
      continue;
    }
    for (const [tag, text] of Object.entries(texts)) {
      if (tag === FALLBACK_LANGUAGE || typeof text !== "string") continue;
      entry[tag] = text;
    }
  }
}

/** The languages to try for `lang`, in order: itself, its registry fallbacks, the source. */
function _chain(lang) {
  const out = [lang, ...(_languages[lang]?.fallback ?? []), FALLBACK_LANGUAGE];
  return out.filter((c, i) => c && out.indexOf(c) === i);
}

/**
 * The best text in a language map for `lang`, and the language it is in.
 * Per language in the chain: the reviewed text, then (staff only) the draft.
 */
function _pick(map, lang) {
  for (const code of _chain(lang)) {
    if (map[code] != null) return { text: map[code], language: code };
    if (_drafts && map[code + DRAFT_SUFFIX] != null) return { text: map[code + DRAFT_SUFFIX], language: code };
  }
  return null;
}

/**
 * A UI string in `lang`, falling back along the registry's chain to English,
 * then to the key itself.
 *
 * Returning the key rather than an empty string is deliberate: a missing string
 * should be visible in testing, not silently blank on a museum wall. A fallback
 * is reported in debug mode (user, 2026-11-30: a partly translated language is a
 * bug to notice, not to smooth over).
 *
 * @param {string} key   a CATALOGUE key
 * @param {string} lang  BCP-47-ish short code, e.g. "de"
 */
export function t(key, lang = FALLBACK_LANGUAGE) {
  return translate(key, lang).text;
}

/**
 * `t()`, plus the language the text is actually in — for an element's `lang`, so
 * a line that fell back to English in a German half is not announced as German
 * (design §3.5; the attract band's English-by-design title is the first case).
 *
 * @returns {{text: string, language: string}}
 */
export function translate(key, lang = FALLBACK_LANGUAGE) {
  const entry = CATALOGUE[key];
  if (!entry) {
    _warnOnce(`no such key "${key}"`);
    return { text: key, language: FALLBACK_LANGUAGE };
  }
  const hit = _pick(entry, lang);
  if (!hit) return { text: key, language: FALLBACK_LANGUAGE };
  if (hit.language !== lang) _warnOnce(`key "${key}" has no "${lang}" translation`);
  return hit;
}

/**
 * The languages a visitor may be offered (the language picker, 0.138.0): the
 * published ones, and with drafts shown (`?i18nDrafts=1`, staff) the drafts too,
 * in the registry's order. A language staff configure with ?languages= is shown
 * whatever its status; this is only what the picker lists.
 */
export function offeredLanguages() {
  return Object.entries(_languages)
    .filter(([, info]) => info?.status === "published" || (_drafts && info?.status === "draft"))
    .map(([code]) => code);
}

// --- labels that follow a language change (the language picker, 0.138.0) ---
//
// A fixed label painted with i18nText/i18nAttr remembers its key on the element,
// so repaintI18n can say it again in another language without the code that built
// it. Only for an element whose whole text is the one string; a label with
// placeholders, or text mixed with other children, is rebuilt by its owner.

const I18N_ATTRS = ["aria-label", "title"];

/** Paint `key` as `el`'s text in `lang`, and remember it for repaintI18n. */
export function i18nText(el, key, lang) {
  const hit = translate(key, lang);
  el.textContent = hit.text;
  el.dataset.i18n = key;
  // Announced in the language the words are actually in, when that differs.
  if (hit.language !== lang) el.lang = hit.language;
  else el.removeAttribute("lang");
}

/** Paint `key` into `el`'s attribute (aria-label or title) in `lang`, remembered. */
export function i18nAttr(el, attr, key, lang) {
  if (!I18N_ATTRS.includes(attr)) throw new Error(`i18nAttr: unsupported attribute "${attr}"`);
  el.setAttribute(attr, t(key, lang));
  el.setAttribute(`data-i18n-${attr}`, key);
}

/** Say every remembered label under `root` again, in `lang`. */
export function repaintI18n(root, lang) {
  for (const el of root.querySelectorAll("[data-i18n]")) i18nText(el, el.dataset.i18n, lang);
  for (const attr of I18N_ATTRS) {
    for (const el of root.querySelectorAll(`[data-i18n-${attr}]`)) {
      el.setAttribute(attr, t(el.getAttribute(`data-i18n-${attr}`), lang));
    }
  }
}

/** Whether the catalogue has `key` at all — for optional variants (the tour's `.kids` twins). */
export function hasString(key) {
  return Object.prototype.hasOwnProperty.call(CATALOGUE, key);
}

/**
 * Whether the medallions in portraits/ are the AI-illustrated set (true since
 * 2026-11-27) or the photographs, now kept in portraits/photo/. One constant
 * rather than a query parameter, by the user's choice for this change.
 */
export const PORTRAITS_ILLUSTRATED = true;

/**
 * The portraits line for an explorer's foot: the standing sentence, plus the
 * photographer and licence of the portrait CURRENTLY shown when there is one.
 *
 * One line rather than a credits list, for two reasons. The kiosk must not scroll
 * (plan §6.3), and eighteen credits do not fit under a card; and a credit next to
 * the picture it belongs to is a better discharge of CC BY / CC BY-SA than a
 * roll-call somewhere else on the screen.
 *
 * EVERY picture we can name is credited, including the public-domain ones the
 * licence does not compel a credit for (user, 2026-09-18) — the entry's
 * `attribution` flag records which were obligatory, and is not what decides what
 * is shown. What does decide it is whether anyone is NAMED: some archive scans
 * record no photographer at all, and "Photo: unknown" is worse than silence. A
 * placeholder medallion depicts nobody, so it is credited to nobody.
 *
 * @param {string} language
 * @param {{artist?: string, licence?: string, attribution?: boolean,
 *          placeholder?: boolean}|null} credit
 */
export function portraitAbout(language, credit = null) {
  // The general sentence describes the SET on the wall, which is illustrated
  // (the photo strings serve only the kept photo set); the credit line follows
  // the one picture shown, so it can still say which kind it is.
  const general = t(PORTRAITS_ILLUSTRATED ? "about.portraitsIllustrated" : "about.portraitsPhoto", language);
  if (!credit || credit.placeholder) return general;
  if (!credit.artist || !credit.licence) return general;
  const line = t(credit.illustrated ? "about.portraitCreditAfter" : "about.portraitCredit", language)
    .replace("{artist}", credit.artist)
    .replace("{licence}", credit.licence);
  return `${general} ${line}`;
}

/**
 * Resolve one AUTHORED text value, which arrives language-tagged from the merged
 * annotation payload rather than from the catalogue above.
 *
 * Accepts either a plain string (untranslated authored content, which is what the
 * current sets hold) or an object keyed by language. That tolerance is the point:
 * the prep script can start emitting `{en, de}` for translated entries without the
 * exhibit needing to change, and untranslated entries keep working meanwhile.
 *
 * @param {string|Record<string,string>|null|undefined} value
 * @param {{language?: string}} [opts]
 * @returns {string} "" when there is genuinely nothing to show
 */
export function resolveText(value, { language = FALLBACK_LANGUAGE } = {}) {
  return resolveTextIn(value, { language }).text;
}

/**
 * resolveText, plus the language the text is actually in — for an element's
 * `lang` where a half's language may not have the text yet (the band's piece
 * title in a German half before M5). A plain string is authored English.
 *
 * @returns {{text: string, language: string}}
 */
export function resolveTextIn(value, { language = FALLBACK_LANGUAGE } = {}) {
  if (value == null) return { text: "", language };
  if (typeof value === "string") return { text: value, language: FALLBACK_LANGUAGE };
  if (typeof value !== "object") return { text: String(value), language: FALLBACK_LANGUAGE };
  const hit = _pick(value, language);
  if (hit) {
    if (hit.language !== language) _warnOnce(`authored text has no "${language}" version`);
    return hit;
  }
  // Any language beats nothing on a wall in a museum — but never a draft a
  // visitor is not meant to see.
  const first = Object.entries(value).find(
    ([tag, v]) => typeof v === "string" && v && (_drafts || !tag.endsWith(DRAFT_SUFFIX)),
  );
  return first
    ? { text: first[1], language: first[0].replace(DRAFT_SUFFIX, "") }
    : { text: "", language };
}

/** Every key in the catalogue. */
export function catalogueKeys() {
  return Object.keys(CATALOGUE);
}

/**
 * The catalogue's English, key → text: what tools/prep_exhibit_i18n.py checks
 * the sheets against (it imports this module through node — hence zero imports).
 */
export function catalogueSource() {
  return Object.fromEntries(Object.entries(CATALOGUE).map(([k, v]) => [k, v[FALLBACK_LANGUAGE]]));
}

/** Keys with no reviewed translation for `lang`. Computed, not guessed. */
export function missingFor(lang) {
  return Object.keys(CATALOGUE).filter((k) => CATALOGUE[k][lang] == null);
}
