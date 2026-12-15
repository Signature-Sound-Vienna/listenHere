// exhibit/config.js
//
// Display geometry, as configuration rather than as assumptions baked into CSS.
//
// The laptop, the iPad, and the eventual museum table are three CONFIGURATIONS of
// one build, not three builds (plan §7.8). The hardware install date is an
// external dependency with no date attached, so the geometry has to be a value we
// can change rather than a layout we have to rewrite — and if the table turns out
// to be a different size or a different split, that must cost a query parameter.
//
// Every field is overridable from the query string, which is how Spike C was run
// across two very different screens without editing it. Same idea here.
//
// ZERO imports, by rule (see ENGINE-WANTS.md).

/**
 * Two viewports facing each other across the table: the portrait screen splits
 * into two landscape halves, and the far half is rotated 180° so the person on
 * the other side reads it the right way up.
 *
 * Measured on the real device 2026-08-24: the 13-inch iPad Air is 1024×1366 CSS
 * at dpr 2, so each half gets 1024×~640 and ten 38 px strips use 380 px of it.
 */
const DEFAULTS = {
  // --- content selection ---
  // Which prepped payload to load. The stretch goal for the attract loop is a
  // second piece (Kaiserwalzer, which needs no annotations to autoplay), so the
  // piece is a parameter from the start rather than a path spelled out in the
  // loader — `?piece=kaiserwalzer` is the whole change.
  piece: "fledermaus",

  // --- geometry ---
  viewports: 2,
  splitOrientation: "horizontal", // "horizontal" = stacked halves; "vertical" = side by side
  rotations: [0, 180], // per viewport, degrees; index beyond the end means 0
  // TEN since 2026-09-01, eight before it: the author raised the shown-set cap for
  // this piece and every future one, and named VPO-2002 (the "D or E?" pivot) as
  // the first addition. A cap, not a target — `tools/prep_exhibit_data.py` decides
  // WHICH recordings; this is only how many of them a viewport stacks.
  stackedRecordings: 10,
  // 38, down from 48, down from week 1's 54. The commentary panel absorbs
  // whatever height the strips leave over, so the strip height IS the panel
  // height, inverted — and each cut has been made for the panel, because the
  // waveforms are the overview and the commentary is the exhibit's voice.
  //
  // WHY 38 AND NOT 48: raising the shown set to ten (2026-09-01) added 96 px of
  // strips, and the panel is the residual. Measured at 1024×1366, the real iPad
  // geometry, with the Expert set shown:
  //     8 × 48  panel 159 px   description box 57 px visible
  //    10 × 48  panel  59 px   description box  0 px visible — the text is GONE
  //    10 × 38  panel 159 px   description box 57 px visible
  // So 38 is not a taste call: it is the height at which ten strips leave the
  // panel exactly what eight strips left it. `?stripHeight=48` still shows the
  // taller waveforms, at the cost of the annotation text.
  //
  // SEPARATELY, and NOT caused by the above: `.ann-detail` is `overflow: auto`,
  // and even at the 159 px baseline the long Expert descriptions show 57 px of
  // the 397 they need — 14% of "Oboe Solos", 18% of Agogic, 34% of "D or E?".
  // That is the museum-hardware check the author asked for on Q13, answered
  // early: they do not run in full at this geometry, on a kiosk whose rule is
  // that nothing scrolls. It needs an editorial or UI decision, not a number.
  stripHeight: 38, // CSS px per waveform strip
  // …and under ?explorers=zone, unless ?stripHeight is given (user, 2026-11-25):
  // the listening zone under a 386 px explorer has 14 px to spare, and the
  // ribbon's now-playing line needs 30 above the strips; ten strips at 36 give
  // the other 20. For the whole session, not only while the explorer is open:
  // WaveSurfer sizes its canvases once, at creation.
  stripHeightZone: 36,
  // The strip caption (conductor · orchestra · year; roadmap 33, museum feedback
  // "too hard to read"). "halo": as shipped, the theme's type with a glow.
  // "plate": a semibold sans on a plate of the strip's own ground, so it never
  // crosses the ribbon's blocks or the waveform's ink (2026-12-10, opt-in for
  // the museum session). stripLabelSize: the plate's type size in CSS px.
  // The strap under the explorer zone (user's idea, 2026-12-01; tried
  // 2026-12-10): "zone" widens the zone over the strap's column, so the
  // leather runs underneath it like a strap under a sheet laid on top.
  // "off" (shipped): the strap runs the full height beside the zone.
  strapUnder: "off",
  // The explorer zone's height in px (user, 2026-12-10: the glass fell off a
  // 1080 x 1008 half). It is a CEILING: the zone gives up height, down to
  // 250 px, so the strips, the strap's arrows, and the glass's hook always fit
  // below it. Below 386 (shipped) the zone's tab row also compacts to 36 px.
  zoneHeight: 386,
  // The year timeline's multi-year runs (?explorers=zone): "band" (default) —
  // one band over the run's columns, its label pinned while the decades slide
  // (Boskovsky 1955–79, Maazel 1980–86); "repeat" (user, 2026-12-14, in the
  // museum) — no bands, every year's column carries its conductor's own
  // medallion and name, as a single year already does.
  timelineRuns: "band",
  // The landing page (landing.js; museum feedback 2026-12-10, ruled 2026-12-14):
  // "page" lays a sparse white sheet over each half (title, one sentence, a
  // cycling conductor medallion, one tap target) that replaces the attract band;
  // a half untouched for attractAfterIdleMs is tidied and its sheet comes back,
  // whatever the other half is doing. "off" (shipped): no sheets.
  landing: "off",
  // A uniform scale for the whole screen (user, 2026-12-10, the iPad demo):
  // 1 is the shipped size. Below 1 the screen is laid out larger and scaled
  // down as one final transform on #screen, like stageRotation, so a small
  // display shows the full table at the cost of smaller type and targets.
  uiScale: 1,
  // Fit the design size (museum, 2026-12-14): when true, uiScale is worked out
  // from the window, min(width/1080, height/1920) (swapped under a stage
  // rotation), and again on every resize, so the layout is always the 1080×1920
  // the halves were designed at. Whatever Edge's zoom or a device scale factor
  // already enlarged is RENDERED sharp; the transform only does what is left.
  // A 1440×2560 window gets 4/3; the museum panel at its native 4K and 200 %
  // (1080×1920 CSS px) gets 1, so nothing. Overrides uiScale.
  fitDesign: false,
  // The annotation header's buttons with the glass on (user, 2026-12-10):
  // "merged" (default) — one button, the glass glyph and "Jump to annotation",
  // that jumps and then sets the glass there; "split" — the Jump and the Mark
  // buttons side by side, as before.
  annButtons: "merged",
  // What a tap on an annotation chip does (user, 2026-12-14, in the museum):
  // "panel" (default) — shows the text, a second tap closes the side panel, as
  // shipped; "jump" — shows the text AND jumps playback to the annotation's
  // start and sets the glass there (the merged header button's two steps); a
  // second tap jumps to the start again instead of closing. The header's Jump
  // (and Mark) buttons go, since the chip does both.
  chipTap: "panel",
  stripLabel: "halo",
  stripLabelSize: 13,
  middleBandHeight: 96, // conductor, year, portrait — and NO UI labels (plan §6.3)
  // How the shared band handles being read from two opposite sides at once —
  // plan §4.3's orientation question, pulled forward by user feedback after the
  // week-2 eyeballing. Three candidates behind one switch so the user study can
  // compare them live rather than argue about them:
  //   "upright"  — as built: right-way-up for the near visitor, inverted for the far one.
  //   "rotated"  — everything turned 90° (reads from the near visitor's right),
  //                equally sideways for both readers. Costs band height: rotated
  //                text pays for its length vertically, so main.js raises the
  //                band to `middleBandHeightRotated` unless the height was
  //                explicitly overridden.
  //   "mirrored" — two copies, the far one rotated 180°: each reader gets a
  //                right-way-up copy at no height cost, but the piece is named
  //                once per READER rather than once per view.
  //   "flip"     — upright, but the cluster TURNS to face whichever side last
  //                took the clock (Chanda, demo feedback 2026-09-01). One
  //                cluster, so the piece is named once per view like upright,
  //                and the same 96 px — unlike rotated it costs the commentary
  //                panel nothing. The play control and the time readouts stay
  //                out of the rotation (middle-band.js says why). Needs two
  //                facing viewports to mean anything, so it degrades to
  //                upright at ?viewports=1, like mirrored.
  bandOrientation: "upright",
  // HOW the flip changes over, which is a separate question from whether it
  // flips at all. The first cut animated the rotation itself and the user found
  // it over the top (2026-09-01) — a 180° spin on the one surface both visitors
  // are reading is a large gesture for a small fact.
  //   "fade" — the cluster dips almost out, turns while it is faint, and
  //            settles. The change is still announced, but as a soft beat
  //            rather than a movement across the band. THE DEFAULT.
  //   "spin" — the original animated rotation, kept so the two are comparable
  //            at the user testing rather than settled by one viewing.
  // Either way `prefers-reduced-motion: reduce` gets the change with no
  // animation at all.
  bandFlipMotion: "fade",
  middleBandHeightRotated: 176, // fits the longest sidecar name turned 90°
  // The GENERIC side slot (feedback item 5, 2026-08-24): a region beside the
  // strips, on each viewport's own right — "right" is per READER for free,
  // because the slot lives inside the viewport and rotates with it. The value
  // names the TENANT occupying it; "" keeps the shipped below-strips layout.
  // Deliberately not called "annotationsBeside": the Verovio score view (plan
  // §2.3's optional bonus) is the confirmed second tenant of exactly this
  // split, so the seam is tenant-agnostic and main.js dispatches by name
  // (SIDE_TENANTS). An unknown name changes nothing and warns, rather than
  // narrowing the strips for an empty column.
  sideSlot: "",
  // Percent of the viewport's width the slot takes; the strips keep the rest.
  // 40 leaves the waveforms dominant (the resume note's "~60%" reading), and a
  // different balance is one query parameter, per the §7.8 rule.
  sideSlotWidth: 40,
  // Desktop-debugging convenience, never set on the kiosk: rotate the WHOLE
  // composed screen 90° or 270° so a physically turned laptop or a swivelled
  // monitor shows the portrait kiosk at its intended aspect. Applied as one
  // final-touch transform on #screen (see exhibit.css) — layout, measurement,
  // and WaveSurfer's canvas sizing all run untransformed, and the browser maps
  // pointer coordinates back through the transform, so nothing inside can tell.
  // A query parameter rather than any environment sniffing, by the §7.8 rule:
  // laptop, iPad, and table are configurations of one build.
  stageRotation: 0,

  // --- waveform ---
  // 0 means FIT THE WHOLE RECORDING INTO THE STRIP, which is WaveSurfer's
  // `fillParent` behaviour when `minPxPerSec` is 0. That is the right resting
  // state for this interface and not merely a convenient default: the exhibit's
  // whole proposition is seeing every interpretation of the *same* moment at
  // once, and at the previous default of 30 px/s a 582 s overture shows about 3%
  // of itself, so the stacked comparison has nothing to compare. Per-viewport
  // zoom and scroll arrive in week 2 (plan §4.2); until then `?zoom=30` is still
  // one query parameter away.
  zoom: 0,
  // The steps the per-viewport zoom buttons walk (1 = fit-to-width, the resting
  // state above). Capped at 8× deliberately: the renderer draws lazily in
  // container-width chunks (measured, see exhibit/zoom.js), but chunks
  // accumulate as a visitor scrolls, and at 8× a fully-scrolled viewport stays
  // inside the canvas-memory envelope Spike C measured on the real iPad. Raise
  // this only with the §7.2 device test in hand.
  zoomLevels: [1, 2, 4, 8],
  // Whether the −/+ zoom buttons render at all (?zoomControls=0 hides them —
  // user feedback doubts their value on the museum floor, so the study panel
  // can flip them off live). The zoom MACHINERY stays wired either way: the
  // moment-synced scroll and the setLevel API do not depend on the buttons.
  zoomControls: true,
  peakBuckets: 4096, // what the alignment JSON ships
  // Regions narrower than this vanish entirely at fit-to-width — 582 s across
  // ~1000 px is 0.58 s per pixel, and `D or E?` region (a) is 0.012–0.120 s wide
  // (plan §5.2d). Sub-pixel regions are widened symmetrically to at least this,
  // and marked provisional when they were flagged for hand placement, rather than
  // being silently dropped or silently drawn at a misleading width.
  minRegionPx: 4,
  // HOW LOUDLY a strip says which group it is in (Chanda, demo feedback
  // 2026-09-01: the current indicator can get overlooked). The shipped edge is
  // 4 px on the left of a ~1000 px strip, which is a legend a visitor has to
  // be looking for.
  //
  //   "edge" — the shipped 4 px rule. The default, per the A/B rule.
  //   "wide" — the same rule at 12 px: the cheapest real gain in salience, and
  //            still nothing but a rule, so it cannot be read as meaning
  //            anything the 4 px version did not.
  //   "tint" — the wide rule PLUS the group's colour washed across the strip
  //            behind the waveform. The loudest option, and the one that most
  //            risks reading as "this recording is highlighted" rather than
  //            "this recording is in that group".
  //
  // WHAT THIS DOES NOT CHANGE is WHEN a grouping paints at all: that is still
  // `hasGroupStory` — an annotation must have something authored to say about
  // its groups — which the user reaffirmed on 2026-09-01, the observation
  // having been made about the one annotation that does. So these variants
  // make "Die Glocke" louder; they do not give the other five a legend.
  groupIndicator: "edge",

  // --- content ---
  // Audience and language are resolved PER VIEWPORT, never swapped globally, so
  // these are only the starting values for each half (plan §5.3).
  audiences: ["adults", "adults"],
  // Codes from the language registry (content/i18n/languages.json).
  languages: ["en", "en"],
  // STAFF ONLY: show the unreviewed (draft) translations as well as the
  // reviewed ones (i18n design §3.4; scope (b), user 2026-11-30). Off, a draft
  // is invisible and the text falls back to English, as for visitors.
  i18nDrafts: false,
  // The visitor's language picker (0.138.0; i18n design §4, P2): "globe" puts a
  // globe in each half's toolbar listing the languages by their own names
  // (never flags). It changes that half only, and the attract sweep returns
  // every half to `languages`. Lists the published languages, and the drafts
  // too under i18nDrafts; with fewer than two to offer it stays hidden. "off"
  // (the default) is today's exhibit, the language fixed by staff (P0).
  langPicker: "off",
  // Feedback item 4 (2026-08-24): offer an "All" position on the audience
  // switch that UNIONS every audience's annotations, each chip marked with the
  // audience it targets (annotation-list.js). Opt-in, current three-way switch
  // stays the default; "all" is a UI pseudo-mode, never a payload audience —
  // the payload's byAudience index and the AUDIENCES list are untouched. In
  // this comparison view audience is exactly an annotation filter; future
  // views (programme listings, quizzes) will need their own answer, which is
  // why this is a switch option and not a change to the filter's meaning.
  audienceAll: false,

  // --- views (plan §11; years-view.js, conductors-view.js) ---
  // Which VIEW each viewport starts in, per viewport like `audiences`:
  //   "listen"     — the listening interface, the shipped exhibit.
  //   "years"      — the by-year explorer of the whole New Year's Concert
  //                  series, drawn OVER this viewport's strips and commentary
  //                  while the other half keeps listening; the band and the
  //                  clock are untouched. Views are switched in-session, per
  //                  viewport, with nothing reloaded (user ruling 2026-09-02).
  //   "conductors" — the by-conductor explorer of the same series: every
  //                  conductor, their years, and the portrait large where the
  //                  exhibit has one (its photo credit sits at the view's foot).
  views: ["listen", "listen"],
  // Whether each viewport's toolbar offers the switch between them. OFF by
  // default so the shipped exhibit stays byte-identical — on the wire too: the
  // concerts sidecar (~0.5 MB) and the views' modules are fetched only when an
  // entry is configured (this switch, or `bandTap` below). Forced on when
  // `views` starts any viewport outside the listening view, because a view you
  // cannot leave is a trap. Since 0.52.0 this is the DEBUG / FALLBACK entry:
  // the ruled entry is the band (plan §11(f)), and every overlay carries its
  // own close control, so the switch is no longer the only way back.
  viewSwitch: false,
  // THE BAND IS THE INTERFACE (plan §11(f), ruled 2026-09-02, conditional on
  // the MIRRORED orientation): the facts the band shows are the way into the
  // views — tap the year for the by-year explorer with that concert open, tap
  // the conductor (name or portrait) for the by-conductor explorer with them
  // open. Only mirrored copies can say WHICH reader tapped (each cluster is one
  // viewport's copy, by construction — turns.js bandTapViewport), so under any
  // other orientation this resolves to "off" with a warning and the toolbar
  // switch stays the entry. A fact leads only where the series can follow: the
  // year is tappable when the audible recording IS that year's concert, the
  // conductor when the series knows them; the shared play control is never a
  // fact and takes no turn in any orientation.
  //
  // The value is the WORDLESS AFFORDANCE the tappable facts wear — the band's
  // no-labels rule (§6.3) holds, so tappability has to be seen, not read, and
  // which cue works on a museum table is an A/B question, not a taste call:
  //   "off"       — the shipped band; nothing tappable, nothing fetched.
  //   "plain"     — tappable, no visual cue: the discoverability baseline.
  //   "chip"      — each tappable fact softly outlined, the portrait ringed,
  //                 like the other tappables on the table.
  //   "underline" — a hairline under the name and the year.
  //   "glyph"     — a small chevron after the name and the year.
  //   "shimmer"   — a sheen passing across the name and the year, and a light
  //                 travelling once round the portrait's rim, both resting
  //                 between passes on one rhythm; reduced motion gets the
  //                 underline instead.
  bandTap: "off",
  // WHERE THE EXPLORERS LIVE (roadmap 29, ruled 2026-11-19):
  //   "overlay" — the shipped interface: an explorer is drawn over the half,
  //               behind the band's facts or the view switch.
  //   "zone"    — the split layout: an always-visible explorer zone on top of
  //               each half (tabs By year / By conductor, holding the grid and
  //               the roster), and a tapped year or conductor opens its card in
  //               the SIDE SLOT beside the waveforms. Implies
  //               `sideSlot=annotations`, and counts as an explorer entry
  //               (viewsEnabled), so the sidecar and modules load.
  // Not `layout=split`: `root.dataset.split` already names the halves' split.
  explorers: "overlay",
  // WHERE THE "DID YOU KNOW?" STORY LIVES (user, 2026-12-15; dyk-scroll.js):
  //   "card"   — the shipped place: under the card's own facts (`dykSkin`).
  //   "scroll" — a rolled scroll drops onto the card's foot shortly after
  //              the card opens (`dykScrollDelay`), and a tap unrolls it. Needs
  //              `explorers=zone`; elsewhere it falls back to the card.
  dykHome: "card",
  dykScrollDelay: 1, // seconds from a card to its scroll; a new card starts it again
  // THE "DID YOU KNOW?" FIGURES (content/dyk/, dyk.js). The museum text itself
  // is CONTENT and always on — there is no knob for it, and the A/B rule for UX
  // variants does not reach authored content (user, 2026-09-18). What IS a knob
  // is the two PICTURES it refers to: both are press photographs of unknown
  // licence, so the exhibit draws a placeholder frame at the right aspect in
  // their place. "on" shows those frames, "off" hides them and leaves the text.
  dykImages: "on",
  // THE HAND (user, 2026-09-19). Which face the museum's story is set in:
  // "print" is the card's own serif, as the archive data around it; "hand" is a
  // researcher's handwriting on the notepad the story is drawn as, which is the
  // reading the sheet invites.
  //
  // A PARAMETER RATHER THAN A DECISION, per the A/B rule: handwriting is the
  // riskier choice for a museum audience — lower legibility at a glance, and
  // worse for a reader with dyslexia or low vision — so it is opt-in and the
  // October testing can say whether the charm is worth it. SYSTEM FACES ONLY,
  // like the parchment serif: the kiosk has no network, and nothing here is
  // licensed. On the iPad the stack lands on Bradley Hand or Noteworthy.
  dykFont: "print",
  // HOW the story is DRAWN: "pad" is the clipboard — paper, ruled lines, a metal
  // clip, a pad of pages under it and a degree of tilt; "plain" is the accent
  // rule down its side that the exhibit shipped with through 0.72.0.
  //
  // PAD IS THE DEFAULT, which is a deliberate exception to the A/B rule that the
  // shipped behaviour stays default (user, 2026-09-19: they asked for the object
  // and then for more of it, three rounds running). `plain` is one word away,
  // and the October testing can still put the two side by side — which is the
  // part of the rule that was actually load-bearing.
  dykSkin: "pad",
  // THE PAD'S GEOMETRY, as two numbers rather than two opinions (user,
  // 2026-09-19). Both only mean anything when `dykSkin` draws an object.
  //
  // THEY INTERACT, and the study panel's hints say so: a rotated box needs room
  // for its corners, and the room is what the width gives up. At the single
  // viewport the sheet is ~540 px tall, so each degree of tilt swings it about
  // 9 px wider — 3° against a 100% width will have its corners clipped by the
  // card. 94/1.3 is the shipped pair and clears at both geometries, measured.
  dykWidth: 94,   // percent of the card's width
  dykTilt: 1.3,   // degrees, anticlockwise

  // --- appearance ---
  // Palette preset (exhibit/themes.js). PARCHMENT IS THE SHIPPED LOOK since
  // 2026-09-19 (user: "it's what I'll lead with anyway") — the aged cream,
  // iron-gall ink and bronze accent of a hand-written concert diary, which is
  // also the palette the exhibit's physical-object family was drawn for: the
  // leather strap, the stitched chips, the gold medallions, and now the story's
  // notepad all say what they are on parchment and merely tint on the others.
  //
  // NOTE FOR ANYONE READING A DIFF: "dark" is still the CSS BASELINE — the
  // token defaults in exhibit.css are its values, and every other palette is
  // applied as inline overrides on :root. So the default boot now writes a
  // token set where it used to write none, which is what 35.11 checks; the
  // zero-override case moved to `?theme=dark`.
  //
  // SALON SUCCEEDS IT on 2026-11-17 (museum feedback: parchment did not match
  // the room; the user: "make Salon the default"). It keeps parchment's
  // physicality — honey-wood strap, brass, velvet nap — on the room's cobalt,
  // and keeps a paper "Did you know?" sheet. ?theme=parchment restores it.
  theme: "salon",
  // Per-category pins on top of the preset — empty means "follow the preset".
  // Eight categories so museum-staff discussions can bikeshed one component at
  // a time and every outcome is still just a URL: ?theme=nord&themeWaves=amber.
  themeCanvas: "",
  themeStrips: "",
  themeWaves: "",
  themeCaptions: "",
  themeText: "",
  themeControls: "",
  themeAccent: "",
  themeBand: "",
  // "authored" shows the annotators' own colours (the shipped behaviour);
  // "theme" replaces them with the preset's 12-colour diverging series
  // (themes.js, recolorAnnotations) — divergence strongest at the front, since
  // real payloads carry fewer than 12. Display-only: the payload is untouched.
  annotationColors: "authored",

  // --- focus (main.js's follow machinery) ---
  // What drives each viewport's focused annotation:
  //   "manual"   — taps only (the shipped behaviour).
  //   "playhead" — focus follows the shared clock through region ENTRIES on
  //                the audible recording (each side in its own audience list);
  //                a chip tap PINS focus and suspends following until the
  //                below-layout toggle-off or the side panel's × releases it.
  //                The chip/× machine was designed for exactly this driver
  //                (2026-08-24); the panel never opens or closes by itself —
  //                that stays tap-owned.
  focus: "manual",
  // The agreed definition of "in focus" (2026-08-25) splits it into two
  // surfaces: the WASH — everything painted on or beside the strips (chip
  // highlight, region emphasis, group edges, strip deemphasis) — and the
  // DETAIL — the commentary text, which lingers so playback moving on never
  // snatches away text mid-read. focusWash sets the wash's lifetime:
  //   "clear"  — the wash paints while the playhead is inside a region and
  //              clears when it leaves; the lingering detail keeps a subtle
  //              chip anchor (.is-shown) so the text stays findable.
  //   "sticky" — the wash lingers after exit along with the detail: week 3's
  //              shipped behaviour, kept as the A/B comparator.
  focusWash: "clear",
  // Deemphasize the strips the painted annotation does not target: waveform
  // and caption fade, the background and the grouping edge stay. "auto" = on
  // under ?focus=playhead and off in manual mode, so the untouched manual
  // exhibit stays byte-for-byte the shipped behaviour per the A/B rule;
  // "on"/"off" force it either way.
  focusDim: "auto",
  // Minimum lifetime of the wash's paint, in ms (focusWash=clear only): a
  // region shorter than this — the sub-frame "D or E?" spans — keeps its paint
  // for the bound instead of blinking for one frame. Exits from longer regions
  // clear immediately, and a discontinuity (seek, recording switch) drops held
  // paint at once: jumps land, they do not carry. 0 disables.
  focusHoldMs: 2500,
  // Pin auto-expiry (feedback round, 2026-08-25): "off" (default — pins hold
  // until the machine's unfocus), "auto" (a reading-time heuristic over the
  // shown text: length, audience speed, group story), or a fixed ms value.
  // Near the deadline a "Keep reading…" ring appears; tapping it re-arms the
  // full time. Expiry unfocuses AND re-derives the wash immediately — a
  // timeout is not a dismissal, so the table comes back to life at once.
  pinExpiry: "off",
  // The "Keep reading…" ring's minimum wait, in reading-clock ms (user,
  // 2026-12-14, in the museum: on short annotations it came up before the
  // text could be read). 0 (default) = as shipped. Above 0, for a TAPPED text
  // (a pin) the ring never shows before it has been up this long, and the
  // pin's expiry moves out so at least 4 s of ring follow. A playback-shown
  // text is not affected: its ring still counts down to the next annotation's
  // start (user, same day).
  ringAfterMs: 0,
  // Playback-triggered text fades out (feedback round, 2026-08-25): "off"
  // (the default — the detail is sticky and follows entries instantly),
  // "auto" (each shown text lives for its reading time, the pinExpiry
  // heuristic), or a fixed window ms. When on: text summoned by the wash is
  // displayed for its window, the "Keep reading…" ring warns before the end —
  // squeezed earlier when the next annotation's region arrives sooner (while
  // playing), never below the focusHoldMs floor — and a ring tap bumps the
  // text to its full time, deferring any switch. At the window's end the text
  // catches up to whatever is relevant then, or fades out entirely. Under
  // ?sideSlot=annotations the same machine opens the panel on entry and
  // closes it on fade; a chip tap still pins, exempt from all of this.
  detailFade: "off",
  // The shown annotation's TITLE above its commentary (ruled 2026-08-25):
  // once playback switches the text (?focus=playhead) and ?detailFade removes
  // it, "which annotation am I reading?" needs answering where the reader is
  // looking. "auto" = title under ?focus=playhead only, so the manual exhibit
  // stays byte-for-byte the shipped behaviour per the A/B rule (the focusDim
  // pattern); "on"/"off" force it either way.
  detailTitle: "auto",
  // The detail header's "Jump to annotation" button: make a recording the
  // shown annotation targets audible at its earliest region start — the
  // active recording when targeted, else the first targeted strip in stack
  // order. ON EVERYWHERE by explicit ruling (user, 2026-08-25) — a deliberate
  // departure from params-keep-defaults, because in manual mode the chips are
  // pure focus controls and this is the only direct route from a text to its
  // music; "off" keeps it A/B-testable.
  detailJump: "on",

  // The PER-RECORDING note (`targets[].description`) — the annotator's comment
  // about one recording within one annotation, as distinct from the annotation's
  // shared description. 31 of the 61 targets in the shown set carry one and NO
  // CODE PATH READ THEM until 2026-09-01 (Chanda, demo feedback: "we need a way
  // to access per-waveform annotations, which are currently completely hidden").
  // Among the invisible: all ten "D or E?" notes, and the 235-character danced-
  // origins note that was the whole argument for showing VPO-1951-1954.
  //
  //   "on"  — the audible recording's note under the shared description, and a
  //           dot on every strip that has one while its annotation paints.
  //   "off" — the shipped-until-now behaviour, kept so the addition stays
  //           A/B-comparable at the user testing.
  //
  // ON BY DEFAULT, deliberately against the usual params-keep-defaults rule:
  // this is not a variant of a shipped behaviour, it is authored content that
  // was never rendered. The notes are also SHORT — 23 to 235 characters against
  // the shared descriptions' 657 to 1,669 — so the panel absorbs them where it
  // cannot absorb the long text (Q13). See the marks note in main.js.
  targetNotes: "on",

  // ANSWERS BEHIND A CARD (museum feedback, the user, 2026-10-20). Where an
  // annotation asks a question ("Which recording has just the bell?") its
  // per-recording notes are the answers, and showing them beside the question
  // gives the game away. Which annotations: an editorial `reveal` list in the
  // piece's overrides file, carried into the payload by prep_exhibit_data.py.
  //
  //   "off"  — the notes show as they always have.
  //   "peel" — each flagged note lies under a peel-off card ("Show answer"):
  //            a tap peels it off, a drag peels it under the finger. Peeled
  //            per (annotation, recording), until the attract loop's sweep.
  reveal: "off",

  // THE SECTION RIBBON (roadmap 28; museum feedback, the user, 2026-10-20):
  // an alternative LOOK of the same strips — the score's sections as blocks
  // instead of the waveform — so glass, regions, zoom, and switching keep
  // working unchanged. Only for a piece whose payload carries sections.
  //
  //   "off"    — waveforms only, nothing of the ribbon in the DOM.
  //   "switch" — a waveform/ribbon switch per viewport, waveform first.
  //   "first"  — the same switch, ribbon first.
  // The shipped default is "switch" (the user's ruling, 2026-11-17): an
  // exception to the opt-in A/B rule, since the waveform stays the first look.
  ribbon: "switch",
  // How much of the waveform shows through the switch's middle option,
  // sections over a ghosted waveform (0–1). 0 drops that option; plain
  // sections always hide the waveform — the ribbon is meant as the less
  // daunting look, and a ghost may undo that.
  ribbonGhost: 0.2,
  // The ribbon's colouring. "hue": each form section its own colour (from the
  // back of the theme's series). "ink": neutral paper tones and ink rules, so
  // colour on a strip means an annotation and nothing else — the rule the
  // waveform look already keeps (strips.js, Colours). "pastel": ink's rules
  // with each form section's hue faded far toward the paper. The defaults
  // below are the user's pick of 2026-11-11 (pastel, full height, 8 %).
  ribbonTone: "pastel",
  // "full": the blocks fill the strip, under the annotation washes as a
  // waveform is. "partial": a 20 px band along the strip's foot — above the
  // washes under "hue", whose full colours would otherwise hide them.
  ribbonHeight: "full",
  // How much of each section's hue "pastel" mixes into the paper, in percent
  // (the playing strip gets 1.6 times as much).
  ribbonMix: 8,
  // Theme names INSIDE the strips (the caption above them always names the
  // form and theme playing now). "none": form labels only, as first built —
  // the user's lean once the caption existed (2026-11-17). "playing": form
  // labels, plus full's outline and pill on the playing theme (the staff
  // preset, 2026-12-10). "short": each
  // recurring theme's short name where it fits. "full": those, plus the
  // playing theme's full name in a pill on the audible strip.
  ribbonNames: "none",

  // --- tap semantics (alpha-tester feedback, 2026-08-26) ---
  // What a tap on a NON-ACTIVE waveform means:
  //   "aligned" — the shipped behaviour: switch to that recording and carry
  //               the current musical moment across through the alignment;
  //               the tap's x-position is deliberately ignored (spec 34.8).
  //   "direct"  — the tap is taken literally on BOTH axes: switch to that
  //               recording AND seek to the tapped time (the turns.jump path,
  //               so the ruled jump semantics apply — explicit time honoured
  //               across the switch, plays if paused, the reader's own seek
  //               for the fade rules). Because this removes the aligned
  //               switch from the strips, direct mode also mounts the SWITCH
  //               STRAP (strap.js): a per-recording button column left of the
  //               waveforms whose buttons do the aligned switch instead.
  tapMode: "aligned",
  // THE SWITCH STRAP ON ITS OWN SWITCH (alpha testing, user, 2026-09-22): the
  // medallion column with the conductors' faces is wanted whatever the
  // waveform tap means. Its buttons ALWAYS do the aligned carry-the-moment
  // switch; the waveform keeps whatever tapMode says.
  //   "auto" — the shipped coupling: the strap comes with tapMode=direct only.
  //   "on"   — the strap in either tap mode.
  //   "off"  — never; in direct mode that leaves no aligned switch at all,
  //            which is a staff experiment, not a visitor configuration.
  strap: "auto",

  // --- the listening marker (week 4, ruled 2026-08-27; marker.js) ---
  // "glass" mounts one magnifying-glass marker per viewport, resting on a hook
  // in the left rail (the strap's column; aligned mode reserves the same
  // column for the hook alone). Anchored as an alignment index: while YOUR
  // marker exists, your bare recording switches land on it instead of
  // carrying the moment — the marker's existence IS the mode. Placement,
  // moving, and adoption route through the jump path as the reader's own
  // seek; a marker-snap switch counts as a SEEK for the fade rules (ruled).
  // "off" is the shipped behaviour, byte-identical per the A/B rule.
  marker: "off",

  // --- turn-taking (plan §4.3; turns.js) ---
  // Which policy a tap goes through when the OTHER side holds the clock:
  //   "hijack"      — take it instantly, silently (the shipped behaviour).
  //   "attribution" — take it instantly, but tell the side that lost it.
  //   "request"     — while the other side is actually listening, a tap becomes
  //                   a request they grant or deny (auto-grant below).
  // "hijack" stays the default so the variants are opt-in per the A/B rule.
  turnPolicy: "hijack",
  // WHOSE SIDE THE CLOCK IS ANSWERING, marked on the shared band (Chanda, demo
  // feedback 2026-09-01: signal the turn more clearly, and in every band
  // orientation). Nothing marked it before — `.strip.is-selected` says what
  // YOUR side chose, and the `.vp-turn` notices are transient and exist only
  // under two of the three policies.
  //
  //   "edge" — a bar along the holder's edge of the band. Hard-edged,
  //            language-free, orientation-free, and safe on every palette.
  //   "wash" — the author's own suggestion, a tint rising from the holder's
  //            side. Prettier, and the riskier of the two: the band's text and
  //            portrait contrast is tuned against a flat background.
  //   "off"  — no mark, the behaviour before this landed.
  //
  // ON by default, unlike the other A/B parameters, because this is a MISSING
  // signal rather than a variant of a shipped one — the same reasoning as
  // targetNotes above, and "off" keeps the comparison available.
  //
  // WHAT IT CLAIMS DEPENDS ON THE POLICY, and the difference is not cosmetic:
  // under ?turnPolicy=request the holder can actually withhold the audio, so
  // the mark means "this side may play back"; under hijack and attribution
  // nobody can withhold anything and it means "this side chose what you are
  // hearing". Marking a turn nobody has would be the dishonest reading, which
  // is why the honest one is written down here and in the study panel.
  turnIndicator: "edge",
  // request policy: a pending request is granted by itself after this many ms,
  // so an absent visitor can never lock the table. 0 = explicit grant only.
  turnGrantMs: 8000,
  // request policy: after "Not yet", the denied side waits this long before a
  // tap of theirs is put to the holder again — repeated taps meanwhile show
  // the requester "the other side is still listening" and prompt nobody
  // (user, 2026-09-03: minimise request-spamming). The holder's implicit
  // denial (tapping their own strips while a request stands) counts too.
  // 0 = ask again at once, the shipped behaviour.
  turnDenyCooldownMs: 0,
  // How long the transient notices stay ("the other side changed the
  // recording", "…is still listening") before fading. UI only.
  turnNoticeMs: 4000,
  // Room-level audio arbitration (arbiter.js): "local" is inert single-screen
  // behaviour; "broadcast" yields this screen's audio when another same-profile
  // window claims the room's. Last claimant wins, except that a visitor's claim
  // always outranks the attract loop's. The two-screen attract loop (its muted
  // mirror and the tap hand-off) needs "broadcast".
  arbiter: "local",

  // --- the room (room.js; the room machine, plan §4.4, planned 2026-09-11) ---
  // Which screen of the room this window is. Room viewport ids are
  // screen × viewports + the local index, so two windows of one PC name four
  // distinct viewports. Per WINDOW: it lives in each window's URL, never in a
  // preset (the study panel's reset keeps it).
  screen: 0,
  // Where screen s+1 stands as seen by the UPRIGHT reader (local viewport 0) of
  // screen s: "ltr" = to their right (and so to the far reader's left), "rtl"
  // the reverse. Only the oriented ghosts read it; both screens are assumed to
  // stand the same way round.
  screenOrder: "ltr",
  // "off"    — each window is its own screen: the mirror and the hand-off run
  //            only while a screen is idle under the attract band (v2, 0.60.0).
  // "shared" — the room is one machine: EVERY non-audible window mirrors the
  //            audible one muted and in step, a take anywhere fades that window
  //            in, and the loser mutes and follows instead of pausing. Implies a
  //            room-wide arbiter (a "local" arbiter is upgraded to "broadcast").
  //            The shipped default stays off, per the A/B rule.
  room: "off",

  // --- operations ---
  // Warm the audio at boot (user ruling 2026-08-26, from the iPad §7.2 round:
  // the exhibit must not be half-ready for its first visitor). "off" is the
  // shipped behaviour — each recording's first tap pays its ~9 MB fetch; "on"
  // fetches every recording's bytes sequentially after boot, reference first,
  // so every later first tap builds from warm bytes. Bytes only: players are
  // still built on first use, so decoded memory stays governed by playerCache.
  preload: "off",
  // How many built players the transport keeps alive (LRU). 2 keeps an A/B
  // comparison instant at ~18 MB of blob; 8 pins every player once built and
  // makes all switches permanent-instant — pending the week-4 soak's memory
  // verdict (plan §7.4) before it becomes the kiosk value.
  playerCache: 2,
  // Show "Loading…" only after a wait this long, in ms (0 = immediately, the
  // shipped behaviour). Once the cache is warm a switch completes in well
  // under half a second, and a text that flashes for two frames between
  // seamless switches reads as a glitch (user, 2026-08-26); with a grace it
  // appears only when there is a genuine wait to explain.
  loadingGrace: 0,
  // Loudness boost in dB (museum, 2026-12-14: Windows and Edge at maximum and
  // the room still too quiet). 0 = off, the shipped sound, untouched; above 0 a
  // gain, a limiter, and a soft clipper end the chain (audio.js `buildBoost`): quiet
  // passages come up by about this + 2 dB, peaks hold under 0 dBFS, and the
  // loud passages are compressed to make room. Pick the value by ear in the room.
  // A TEMPORARY STOP-GAP (user, 2026-12-14) while the cause of the quietness is
  // found; remove it once the room's sound is fixed at its source.
  boost: 0,
  // --- alpha-tester feedback, 2026-09-10 ---
  // How loudly the AUDIBLE strip says so ("quite subtle"). A/B variants; the
  // shipped look stays the default:
  //   "surface" — the brighter surface and waveform (as built).
  //   "edge"    — plus an accent line along the strip's top edge.
  //   "glow"    — plus an accent ring and soft glow round the strip.
  //   "bars"    — plus a small three-bar "now playing" glyph after the caption,
  //               moving while the clock runs.
  activeStrip: "surface",
  // A switch the reader did NOT make themselves — the other side's, or the
  // attract loop's — is shown as a looping arrow from the old strip to the new
  // one at the moment of the switch, on every viewport but the taker's. A
  // reader who chose the jump needs no telling. "off" | "arrow".
  switchCue: "off",
  // A crossfade at a TAPPED switch, in ms (user, 2026-12-15). Very short, so the
  // tap still feels answered at once: a plain cut (0, shipped) leaves 30–190 ms
  // of silence while the new recording starts. The loop's own is ?attractFadeMs.
  switchFadeMs: 0,

  // --- the tour (roadmap 27; tour-steps.js + ../js/tour/tour.js; user rulings
  // 2026-09-22/23) ---
  // A live, INTERACTIVE walkthrough drawn over the real interface, per
  // viewport, in that reader's language and register. Steps complete on the
  // visitor's own action (a switch, an audience change, a chip tap), with Next
  // as the escape and Skip always there; the layer never swallows a tap.
  //   "off"      — the shipped kiosk: nothing mounted, nothing fetched.
  //   "arrival"  — the touch that lowers the attract band starts the arrival
  //                walkthrough on the half that was touched.
  //   "buttons"  — "?" buttons per area (toolbar, annotation panel, explorer),
  //                each running only its own fragment.
  //   "both"     — the staff preset.
  tour: "off",
  // How a step draws attention to its target, an A/B: "mask" dims everything
  // but the target; "loop" is a hand-drawn loop round it in the switch cue's
  // line — drawing itself once and a sixth round, staying, redrawing, and
  // undrawing before the next step's loop draws (user, 2026-09-23).
  tourStyle: "mask",
  // The tour's popup: "theme" wears the palette's panel colours; "light" is the
  // landing page's look, a near-white sheet with cobalt ink and brass, the same in
  // every theme, so it lifts off a dark table (user, 2026-12-15).
  tourCard: "theme",
  // A step with no progress for this long folds the tour away quietly. 0 =
  // never; the attract loop's own idle timer is separate and untouched.
  tourIdleMs: 45000,
  // The loop's stay once drawn: after this it undraws and draws itself again
  // while the step is still up, so a visitor who looked away sees it drawn
  // afresh (user, 2026-09-23: six seconds). 0 = drawn once, stays.
  tourLoopHoldMs: 6000,

  // --- the attract loop (attract.js; plan §4.4, design ruled 2026-09-07, the
  // idle model replaced 2026-09-16) ---
  // A SCREEN untouched for this long — touches only; music playing or stopping
  // does not move the count — tidies its own table and raises the attract band.
  // While the other screen is in use it rests under the band, mirroring the
  // room; once both screens are past the window the loop plays the piece
  // through by itself, carrying on from the playhead if music is on the
  // speakers, from the top if the room is silent. 0 = off, the shipped default
  // until release (the staff preset carries 3 min); a visitor's touch ends the
  // loop on that screen and finds a live table.
  attractAfterIdleMs: 0,
  // Silence between passes of the piece, so the room breathes (user, 2026-09-07).
  attractGapMs: 25000,
  // Reload the page in the middle of that silence: invisible, it flushes any
  // leak (plan §7.4) and is how the pieces will cycle (`?piece=`). Needs the
  // kiosk browser's autoplay policy opened, or the loop resumes as "tap to
  // start" — which it also does after any refused playback.
  attractReload: true,
  // Which audience's annotations each pass shows: "cycle" walks the three, or
  // one of them by name.
  attractAudience: "cycle",
  // Which language's institutional logos the attract band shows ("de" | "en");
  // the FWF line is bilingual regardless. Undecided (user, 2026-09-07), so a knob.
  attractLogos: "de",
  // The pieces the loop cycles through, comma-separated payload ids; empty =
  // the one piece loaded. Each reload in the silence moves to the next.
  attractPieces: "",
  // When a pass changes recording: "annotations" (shipped) at each shown
  // annotation's moment, to the recording it speaks of; "often" (user,
  // 2026-12-15) every 10 to 15 seconds, on section boundaries where the pace
  // allows, among the New Year's Concert recordings only (attract-switches.js).
  attractSwitch: "annotations",
  // A crossfade at the loop's own switches, in ms (user, 2026-12-15: a cut nobody
  // tapped for is jarring). 0 (shipped): a cut, as at a tapped switch (?switchFadeMs).
  attractFadeMs: 0,
  // ?studyPanel=true mounts the staff-facing cog + tabbed parameter panel
  // (study-panel.js) for in-situ design discussion. Never on for visitors.
  studyPanel: false,
  debug: false,
};

/** Coerce a query-string value to the type of the default it is replacing. */
function _coerce(raw, fallback) {
  if (Array.isArray(fallback)) {
    const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return fallback;
    return typeof fallback[0] === "number" ? parts.map(Number) : parts;
  }
  if (typeof fallback === "number") {
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : fallback;
  }
  if (typeof fallback === "boolean") return raw !== "0" && raw !== "false";
  return raw;
}

/**
 * Resolve the display configuration, letting the query string override any field.
 *
 * @param {string|URLSearchParams} [search] defaults to the current location
 * @returns {typeof DEFAULTS} a fresh object; DEFAULTS is never mutated
 */
export function readConfig(search = typeof location === "undefined" ? "" : location.search) {
  const q = search instanceof URLSearchParams ? search : new URLSearchParams(search);
  const out = { ...DEFAULTS };
  for (const [key, fallback] of Object.entries(DEFAULTS)) {
    if (!q.has(key)) continue;
    out[key] = _coerce(q.get(key), fallback);
  }
  // A viewport count the other per-viewport arrays cannot cover is a config bug
  // that would otherwise surface as an undefined rotation halfway through layout.
  out.viewports = Math.max(1, Math.round(out.viewports));
  // A viewport that starts in another view needs the switch to get back.
  // The explorer zone puts its cards in the side slot, so it brings the slot;
  // an unknown value keeps the shipped overlay rather than half a layout.
  if (out.explorers !== "overlay" && out.explorers !== "zone") {
    console.warn(`exhibit: unknown explorers "${out.explorers}" — using "overlay"`);
    out.explorers = "overlay";
  }
  if (out.explorers === "zone") {
    out.sideSlot = "annotations";
    if (!q.has("stripHeight")) out.stripHeight = out.stripHeightZone;
  }
  if (out.dykHome !== "card" && (out.dykHome !== "scroll" || out.explorers !== "zone")) {
    console.warn(`exhibit: dykHome "${out.dykHome}" needs to be "scroll" with explorers=zone — using "card"`);
    out.dykHome = "card";
  }
  // A viewport that starts in another view needs the switch to get back —
  // unless the zone is the way in, where the tabs are always there.
  if (out.explorers !== "zone" && out.views.some((v) => v !== "listen")) out.viewSwitch = true;
  return out;
}

/** Rotation in degrees for viewport `i` — 0 for anything the config doesn't name. */
export function rotationFor(config, i) {
  return Number(config.rotations?.[i]) || 0;
}

/**
 * Orientations that only mean something when TWO readers face each other across
 * the band. "mirrored" renders a second cluster for the far reader; "flip" turns
 * the cluster towards whoever holds the clock. With one viewport there is no far
 * reader, so mirrored would show one person the same facts twice and flip would
 * spin the band under the only person reading it.
 */
const TWO_SIDED_ORIENTATIONS = new Set(["mirrored", "flip"]);

/**
 * Configs already warned about, so the two callers below do not say the same
 * thing twice. Keyed on the config object rather than on the value, because the
 * attract loop may one day resolve a second piece with its own config.
 */
const _warnedOrientation = new WeakSet();

/**
 * The band orientation actually in force, which is not always the configured one.
 *
 * Resolved in ONE place because two callers need to agree about it: buildScreen
 * sizes the band from it (rotated is taller) and the band itself builds its
 * clusters from it. A disagreement would reserve height for a shape that was
 * never rendered.
 *
 * A single viewport falls back to "upright" and says so, rather than honouring a
 * request that cannot mean anything — "rotated" is left alone, because equally
 * sideways for one reader is a legitimate (if odd) debug choice, while mirrored
 * and flip are not choices at all without a second side.
 */
export function bandOrientationFor(config) {
  const want = config.bandOrientation;
  if (config.viewports > 1 || !TWO_SIDED_ORIENTATIONS.has(want)) return want;
  if (!_warnedOrientation.has(config)) {
    _warnedOrientation.add(config);
    console.warn(
      `exhibit: bandOrientation "${want}" needs two facing viewports — using "upright"`,
    );
  }
  return "upright";
}

/** The affordance variants `bandTap` accepts; "off" is the shipped band. */
export const BAND_TAPS = ["off", "plain", "chip", "underline", "glyph", "shimmer"];

const _warnedTap = new WeakSet();

/**
 * The band-tap affordance actually in force, which is not always the
 * configured one: the facts are tappable only where a tap can be attributed to
 * a reader, and only the mirrored band can do that (each cluster is one
 * viewport's copy). Anything else — upright, rotated, flip, or a single
 * viewport that demoted mirrored to upright — resolves to "off" and says so
 * once, so the toolbar switch (`viewSwitch`) stays the way in. An unknown value
 * also resolves to "off" rather than leaving the facts tappable but unmarked.
 */
export function bandTapFor(config) {
  const want = config.bandTap;
  if (!want || want === "off") return "off";
  const warn = (msg) => {
    if (_warnedTap.has(config)) return;
    _warnedTap.add(config);
    console.warn(msg);
  };
  if (!BAND_TAPS.includes(want)) {
    warn(`exhibit: unknown bandTap "${want}" — using "off"`);
    return "off";
  }
  // ...except with ONE viewport, where there are not two readers to tell apart:
  // the single cluster's tap is the only reader's whatever the orientation
  // (turns.js bandTapViewport). Refusing it there was this rule drawn too wide
  // — it left a one-viewport table with no way in but ?viewSwitch=1 (2026-09-18).
  if (config.viewports === 1) return want;
  if (bandOrientationFor(config) !== "mirrored") {
    warn(
      `exhibit: bandTap "${want}" needs bandOrientation=mirrored (only mirrored copies ` +
        `attribute a band tap to a reader) — using "off"; ?viewSwitch=1 is the way in`,
    );
    return "off";
  }
  return want;
}

/**
 * Whether the views exist on this screen at all — i.e. whether the modules and
 * the concerts sidecar are fetched. Either entry brings them in; neither means
 * the shipped kiosk, byte-identical on the wire.
 */
export function viewsEnabled(config) {
  return (
    Boolean(config.viewSwitch) || bandTapFor(config) !== "off" || config.explorers === "zone"
  );
}

export { DEFAULTS };
