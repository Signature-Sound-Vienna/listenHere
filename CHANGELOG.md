# Listen Here! CHANGELOG.md

### 0.175.0 -- Correction: the loop works as in the listening view

* L in correction mode is the listening view's: the first L starts playback and a loop grows from the playhead, the second sets it and jumps to its start, the third removes it (playback carries on). While it grows, a seek forward keeps its start, a seek back pulls its end, and a seek to before its start removes it. A growing loop is not handed to the time-stretch player, so it cannot wrap at the playhead.
* Shift+L loops the selection, as L did: a multi-selection up to the next onset, or the selected onset's bar. Pressed again on the loop it made, it removes it.
* There is no off state: the dashed outline is gone. A drawn, set, or Shift+L loop puts the playhead at its start. Played from before the loop, playback runs into it; from after its end, it runs on (it used to jump to the start).
* The loop shows the listening view's signs: its sign at the foot of the band (green on the blue disc, amber while growing, struck through on hover; a click removes it), and the transport's loop button, now shown in correction too, last in the row (its square buttons a little narrower, so the eight fit inside the pill's rounded ends). A growing loop has no end rule or end tab.
* The growing state lives in engine/loop-region.js, shared by both views.
* Continuous score: at either end of the piece the view goes as far as the score needs, not only the strip, so a loop at the start no longer leaves its active notes outside the pane or behind the sticky clef column.
* Page view: a chord taller than the pane shows its highest note each time it is selected; re-selected (by a loop's wrap, say), it flipped between its top and its bottom.
* Testing: 43.99 rewritten, 43.104 and 43.105 new, 43.100 and 65.1 adjusted.

### 0.173.0 -- Listening controls, step 2b: the loop region in the listening view

* Drag along a waveform's time ruler to draw a loop; it shows as a band on every recording, each mapped through its own alignment, with a loop sign at its foot, styled like the transport loop button (on a round blue disc: green and glowing when set, amber and pulsing while growing; struck through in red on hover, and a click removes the loop). Drawing or moving an end puts the playhead at the loop's start. Playback crossing its end from inside wraps to its start (played from after the end, it runs on). A click on the ruler still seeks. The ruler is the loop's in annotation mode too.
* L loops by ear (the user's design, 2026-12-07): the first L starts playback and a loop grows from the playhead; the second sets it and jumps back to its start; the third removes it, playback carrying on; the fourth starts a new one. A loop button beside the marker button in the transport does the same, its state shown (amber and pulsing while growing; green with a soft glow on a disc like the play button's while set, struck through on hover since a click then removes the loop). While it grows, a jump forward keeps its start, a jump back pulls its end back, and a jump to before its start ends it. Esc removes the loop at any point, before it clears a selection. There is no "off" state in the listening view. PageUp and PageDown also stop at the start of a set loop.
* The loop is correction mode's (0.165.0), on the reference timeline: a loop drawn in one view shows in the other.
* Every annotation card ends in a loop button: it loops and plays the annotation, and lights while the loop is that annotation's; pressed again, the loop goes. Moving or replacing the loop puts it out.
* The wrap is a seek, so it can click at the seam; correction mode wraps seamlessly inside its time-stretch player, which the listening view does not use. It needs the tab visible.
* After a first look (the user, 2026-12-07): markers are back to 2 px, unselected ones at half strength, the selected one 3 px; the moved marker flashes twice, quickly and thinly; the "Marker moved" toast sits in the gap below the waveform, under the marker (kept inside the waveform's width); the restart option is called **Compare from marker** and fits on one line; the hover time box is drawn above the markers; the group dialog's tab bar no longer shows a scrollbar.
* The loop sign is drawn for the app (an SVG in engine/loop-view.js, which also fills the transport button), not a font glyph. Correction mode does not show the transport loop button yet.
* Testing: spec 65 new (13 tests).

### 0.171.0 -- Listening controls, step 2: close listening becomes a marker selection

* Close-listening mode, its checkbox, and the C key are gone. One marker or annotation region start is **selected** instead: clicking a marker selects it and moves the playhead there (it no longer switches a mode on); placing a marker selects it; PageUp/PageDown step through markers and region starts; a card click selects its first region start; Esc clears. The selected marker is drawn wider.
* Delete/Backspace delete the selected marker at any time, leaving nothing selected. Paused at it, Shift(+Alt)+arrows nudge it and the Mark button removes it; elsewhere arrows always seek. Home/End go to the start/end.
* **Compare from marker** (checkbox, off by default) keeps close listening's restart at the selected marker or region start.
* A card click plays once: the region no longer loops (it looped only while close listening was on, which a marker click turned on unseen).
* M on an existing marker selects it instead of stacking a duplicate. Letter shortcuts follow the typed character, so M works on AZERTY.
* Testing: spec 07 rewritten as 07-marker-selection (22 tests).

### 0.169.0 -- Listening controls, step 1: markers always draggable, Revert moved, New group

* Markers are always draggable; the **Drag Markers** checkbox and its hints are gone. A press must land within 6 px of the line and move 5 px to become a drag (less is a click). While dragging, a dashed line keeps the start and a label shows the shift; Esc cancels. After a move or a run of Shift+arrow nudges, a toast says how far the marker moved, with Undo, and the marker flashes.
* **Revert alignment edits** left the listening controls. As **Revert to the alignment as loaded…** it is in the correction chooser's footer and, as before, in a correction session's Edits panel; its confirm says it also restores the markers.
* **+ New group** scrolls the new group into view and focuses its empty name field (placeholder "New group"). On Apply an unnamed group becomes "Group N" and a repeated name gets a suffix. Esc in a field of the group dialog leaves the field; a second Esc closes.
* Testing: 8.1, 8.2, 8.7 rewritten; 8.2b–8.2d, 8.7b, 9.18 new; 9.17 adjusted (two Escs). Specs 08, 09, 19, 22, 31 and 43.15/43.79 pass on both browsers. Full suite, both browsers: 1,482 passed, 4 skipped, 3 failed — the known Firefox failures 45.7, 45.11, and 50.3.

### 0.167.2 -- Exhibit: the programme's type no smaller than it needs to be

* The by-year explorer judges whether a programme fits by its items' boxes rather than by scrollHeight, which Chromium and Firefox round 1–2 px past a list that fits. Chromium set the longest programme two type steps smaller than needed, and Firefox set it at the smallest step and flagged it as overflowing. WebKit, the kiosk's engine, was already right and is unchanged.
* Testing: 45.7 (now also checks the chosen step) and 45.11 measure the same way; 50.3 taps a hit-tested point on the far half instead of a band seam. The three Firefox failures are fixed; specs 45 and 50 pass on both browsers (48).

### 0.167.1 -- Correction: no re-base onto a score whose length changed

* The re-base across added or removed events is refused when the piece's length changed: a bar inserted or deleted, or a meter changed, shifts everything after it, and matching by score position would tie later events to the wrong music. Simulated on Werner Goebl's Fledermaus alignment, one inserted bar left 1,013 of 1,345 later events matched to the wrong bar, under the 90 % rule's reach. The #41 grace fix keeps the length and still re-bases (9 added, 0 removed).
* Testing: 41.26 extended (an inserted bar refuses). Spec 41 passes on both browsers (52), as do 42.49–42.51.

### 0.167.0 -- Correction: re-base onto a score that gained or lost events

* Entering correction on an alignment whose score has since gained or lost events (a note added or deleted, or a grace re-encoded so its main note leaves a shared event) now offers a re-base instead of refusing. Events found unchanged in the current score keep their recording times, and moved ones pair up as before. An added event takes its time from its neighbours, interpolated by score position. Anchors follow their events, and anchors on removed events are dropped, with the dialog saying how many.
* Refused when under 90 % of the stored events are found in the current score, or when an added or removed event falls inside an unscored gap.
* The main view's score row takes the re-based timing when correction mode closes.
* Made for #41: in Fledermaus bars 51, 53, and 61 the first violins' two-note slides are encoded as accented graces, which Verovio plays on the beat, a sixteenth each, so the main note sounded an eighth late, together with the cello's second eighth. Re-encoded as unaccented (unchanged engraving), the score gains nine events, and Werner Goebl's corrected alignment re-bases onto it with nothing removed.
* Testing: 41.26, 42.49–42.51 new. Specs 41 and 42 pass on both browsers (154). Full suite, both browsers, over 0.165.1 and 0.167.0: 1,469 passed, 4 skipped, 4 failed — the known Firefox failures 45.7, 45.11, and 50.3, and 52.8 in Chromium (a load timeout; it then passed 3 of 3 alone).

### 0.165.1 -- A bare Alt no longer opens Firefox's menu bar

* On Windows and Linux, Firefox opened its menu bar when Alt was released alone — also with the mouse button held, as when freeing a dragged tick from snapping — and took the keyboard focus with it. Every page now keeps the Alt key's own press and release from the browser; Alt still works as before in the app, AltGr is untouched, and F10 still opens the menu bar (#42).
* Testing: spec 61 new (3 tests).

### 0.165.0 -- Correction: the loop region

* A loop that controls playback: drag along either of the strip's rulers to draw it, its ends snapping to ticks (Alt: free); drag an end to move it. L loops the multi-selection up to the next onset, or the selected onset's bar; with that onset inside the loop, L turns it off and on. Esc clears it.
* Shown as a band over the strip with grab tabs on both rulers, and a bracket over the score (open where it runs on past the page or the view); a loop turned off keeps a dashed outline.
* Play from outside the loop starts at its start; a seek while playing is honoured. Inside the loop nothing stops at a page end or the view's edge, held or not, and there is no run-on.
* The wrap happens inside the time-stretch player, whose grains crossfade it: no click at 100 % or slowed. Each end plays 30 ms before its onset.
* The page view turns to and fro with a loop across a page end; held or with Auto-page off, the page stays. In the continuous view a loop that fits is brought into view once and then holds it still; a wider one is followed and glided back at the wrap.
* A fix inside a loop replays as the loop: playing, its next pass; paused, from the loop's start.
* The loop is kept on the reference recording's timeline, so it stays on the same music in another recording's correction, and lasts until the piece is reloaded.
* The strip's time rulers lie over the ticks, which show faintly through them, so ticks no longer cross the labels or the loop's grab tabs; the selection caps sit just below the top ruler.
* A plain click or drag on one tick drops the multi-selection, so Enter, S, and Backspace act on that tick alone (#39).
* Distribute works in audio ↔ reference correction too, wherever there is a score: the moved ticks become distributed anchors on the recording's grid.
* Testing: 43.99–43.103 new; 43.90 now expects Distribute enabled in audio ↔ reference. Specs 42 and 43 pass on both browsers (150 each). Full suite, both browsers: 1,451 passed, 4 skipped, 3 failed — the known Firefox failures 45.7, 45.11, and 50.3.

### 0.163.0 -- Correction: autopaging in the continuous score

* "Follow" (Score, continuous view only; Scroll stays the default; remembered): Page holds the view still while the playhead crosses it, then glides one step on as the playhead passes the end of the last bar wholly in view, that bar becoming the first. A playhead outside the view brings the view to it. Holds and Auto-page off work as before.
* What is in view is now what the score AND the strip show: with the score zoomed past the strip's scale, steps, bar jumps, paging, and the held stop at the right edge go by the score's narrower stretch.
* The score zoom goes to 800 % (400, 500, 600, and 800 % added).
* The settings drawer's push on its pull buttons is a sibling selector instead of `body:has(…)`: with the one system mounted, every node inserted anywhere had cost a whole-document style pass, and glides across a view dropped a frame in six on Fledermaus. They now hold 60 frames per second.
* Testing: 42.48, 43.97, and 43.98 new; 42.47 takes the longer zoom list. Specs 42 and 43 pass on both browsers (145 each). Full suite, both browsers: 1,446 passed, 4 skipped, 3 failed — the known Firefox failures 45.7, 45.11, and 50.3.

### 0.161.0 -- Correction: the continuous score

* A second view of the score, "Continuous" (Score, View; "By page" stays the default): the whole piece as one system that scrolls under the playhead, over a strip at one fixed time scale. Playback keeps the playhead at the middle; a playhead in the view's left half is waited for, and one outside the view is glided to.
* A marker interaction or a wheel scroll over the strip during playback holds the view still, and playback stops at its right edge; the next play follows again. With Auto-page off the view never follows.
* The transport's page arrows step one view less a bar, the page field takes a bar number, and Home and End go to the first and last bar. A, the marquee, and tick drags work on the ticks in view.
* A column pinned at the pane's left shows each staff's label and bracket with the clef, key signature, and meter in force there.
* "Stretch" sets how far the system is spread sideways (100–400 %); "Strip" sets the seconds across the strip, or matches the score's pace. The score is fitted to the pane's height, never drawn larger than a page would be; its zoom list starts there, at 100 %. All remembered. Score-less sessions stay on pages.
* A wheel up-and-down over the score scrolls a score zoomed past its pane, wherever the keyboard focus is, and never moves the view in time; over the strip, or sideways, it moves the view.
* "Keep notes in view" (Score, on by default, remembered), in both views: a zoomed score glides to the selected or sounding notes (the page view jumped before), in the continuous view the highest first. Off, the score stays where it was scrolled. A hand scroll during playback suspends it until the next play.
* A section picked while the view is held, or with Auto-page off, goes there and plays on.
* The overlay redraw reuses its connector lines and reads layout once per frame: with the one system mounted, following playback on Fledermaus went from 7 to 60 frames per second.
* Testing: 42.44–42.47 and 43.91–43.96 new. Specs 42 and 43 pass on both browsers (142 each). Full suite, both browsers: 1,440 passed, 4 skipped, 3 failed — the known Firefox failures 45.7, 45.11, and 50.3.

### 0.159.1 -- Firefox: no error page for a reload during loading

* Firefox cancels the fetches still in flight when a navigation starts, and the alignment load's failure path answered that by sending the page to the landing page with "Could not fetch alignment data", cancelling the reload or navigation the user asked for. A load cut short because the page is being left no longer redirects; genuine failures still do.
* Testing: 57.7 new (red on Firefox before the fix). Specs 29 and 49 now pass on Firefox (19), clearing 8 of the 13 known Firefox failures; specs 01, 29, 49, and 57 pass on both browsers.

### 0.159.0 -- Correction: distribute ticks by the score's rhythm

* Distribute (D, or the Edits button): the ticks from the first to the last selected go to a constant tempo in score time, so each keeps its rhythmic proportion. The ends stay (a free end is anchored), and an anchor inside stays and splits the span; a gap inside is refused. Score ↔ reference correction only; one undo step.
* Distributed ticks are anchored, so no refill moves them, but look unreviewed: the free ticks' colour with an open diamond. Enter, a drag, a nudge, or S makes one an ordinary anchor. Saved as kind "drag" with `distributed: true`, so older versions still open the file.
* Testing: 41.25 (closed form), 43.89, and 43.90 new. The spec-43 marquee helper now presses in the wider outer gap, at the whole pixel farthest from every tick: Firefox's whole-pixel mouse events had put the press inside a tick's hit window (43.32 had failed on Firefox since 13 November). Specs 42 and 43 pass on both browsers (132 each). Full suite over 0.149.0–0.159.0, both browsers: 1,404 passed, 4 skipped, 12 failed — 11 of the 13 known failures, plus 43.90 on Firefox, fixed here.

### 0.157.0 -- Correction: slowed playback without the rumble

* The audition's time-stretch runs in two bands split at 300 Hz: long grains with a wide search below, short grains above (after Driedger, Müller & Ewert, IEEE SPL 2014). At 50 % on Fledermaus the 60–120 Hz rumble goes from +8.6 to +1.2 dB, bass tones stay clean, and attacks come out 4.3 ms early instead of 8.4. Costs: 80 Hz attacks 19 ms early (8 before), faint fragments near hard edges, the worklet's copy of the audio doubles. 100 % is unchanged. Measurements and ruling: working-docs design-2026-11-30-two-band-stretch.md.
* Testing: 60.1 pins the burst times and the edge fragments' measured level; specs 43 and 60 pass (91, Chromium).

### 0.155.0 -- Correction: clicks follow the music's level

* In Clicks, each click's level follows half the music's level change in dB over the 0.3 s around its tick, never below −12 dB of the track level; the balance slider still sets the mix. On Fledermaus's 2,446 ticks the loudest 5 % had the click under the music (−0.7 dB at p5); now +5.6 dB.
* Testing: 43.88 new; spec 43 passes (87, Chromium).

### 0.153.0 -- Correction: settings remembered across reloads

* Correction mode remembers its settings across reloads: lanes and their sizes, spectrogram and onset detector, snap, score zoom, balance and Synth / Clicks, reach, bend, and the auto switches. Playback speed is not remembered. A stored value that fails its check keeps the default.
* "Reset settings", under the side panel's fieldsets, restores every default and forgets the stored settings, reopening the session on the same page; alignment edits are untouched. It waits while fixes wait for Re-align.
* Testing: 43.87 new; specs 42 and 43 pass (129, Chromium).

### 0.151.0 -- Correction: a waveform switch

* Lanes → Waveform turns the recording's waveform lane off and on (remembered). Off, the strip keeps its height and the spectrogram and onset lanes take the room; the score and the ticks do not move.
* Testing: 42.43 new; 43.59 waits a frame before counting ghost ticks (it read zero in 1 of 4 runs); specs 42 and 43 pass (128, Chromium).

### 0.149.0 -- Correction: working at the page end

* Working on a tick during playback (a press, a click on it or its note, a marquee, an edit key, a fix's replay) holds that playback: the page no longer turns, the selection stays where you put it, and playback stops at the page end. Auto-page stays on; the next play you start releases the hold.
* Playback → Run-on (off, 1, 2, or 5 s; default 2 s, remembered): when the page does not turn, playback runs on this far past the page end for context, then stops back at it. The strip makes room for it, and a grey veil marks it whenever the page will not turn.
* Testing: 43.85 and 43.86 new; 43.32 runs without the run-on; specs 42 and 43 pass (127, Chromium).

### 0.147.0 -- Score alignment: a lead-in for the first note

* The score pass puts 3 s of silence before the synthesised score and lets the score's alignment start anywhere within it (a subsequence DTW with the score's entry free, the reference span consumed in full), so the first note no longer lands in the quiet head that the open-ends span keeps on purpose. Against ground truth: Fledermaus VPO-2022's first note −2.0 s → +78 ms; on 57 (n)ASAP piano performances the first note moves from a median 0.86 s early (45 of 57 early) to 0.00 s, and the first five onsets' error from 135 to 73 ms; the rest of each piece is unchanged.
* Advanced → "Score lead-in" (3 s / Off), used with the fine pass; Off gives 0.145.0's score alignment exactly. `header.scoreAligner.leadIn` records it.
* Testing: 41.24 new, 41.20 runs without the lead-in; specs 17, 41, 42, 43, and 44 pass (185, Chromium). The worker reproduces the measurement harness exactly on both ground truths. On a recording whose music starts at once, the worst note of the synthetic test piece goes from 30 to 54 ms.

### 0.145.0 -- Correction: the refill follows the fine pass

* Correction mode's score refill has three methods: shift (no DTW: the stored alignment keeps its shape and takes each anchor's correction, fading as exp(−distance / 1 s)), onsets (the DTW with the 0.143.0 fine pass's DLNCO onset cost, after Ewert, Müller & Grosche, ICASSP 2009), and chroma (as before). Edits → Refill chooses; auto, the default, takes shift on alignments stamped with the fine pass and onsets on older ones. The choice sticks for the page.
* Against 2,115 hand-placed Fledermaus anchors, left out in turn: on a 0.143.0 alignment the chroma refill made the notes around each anchor worse (p90 80 → 138–233 ms); shift is never worse than leaving the alignment alone, and better in the median at every anchor spacing (e.g. 30.1 → 18.8 ms with every second anchor kept). On older alignments onsets beat chroma (p90 233 → 103 ms at the widest spacing).
* `header.corrections.refill` names the methods a correction session used (absent: chroma); a fix pending a Re-align remembers its tick's previous time.
* Testing: 41.23, 43.83, and 43.84 new; 41.8 and 43's pending-key checks updated; specs 41, 42, and 43 pass (148, Chromium). The worker's refill reproduces the measurement harness exactly; in Pyodide a 30 s refill takes 92 ms (chroma), 149 ms (onsets), 1 ms (shift).

### 0.143.0 -- Score alignment: a fine pass on note onsets

* The wizard's score alignment adds a fine pass: a banded DTW at 25 Hz, ±2 s around the coarse path, on chroma plus DLNCO onset features (decaying, locally normalised chroma onsets after Ewert, Müller & Grosche, ICASSP 2009; parameters after the Sync Toolbox, Müller et al., JOSS 6(64):3434, 2021; our onsets come from an STFT, not its IIR filterbank). Against ground truth, median error 52.5 → 29.3 ms on Fledermaus (2,115 hand-placed anchors, VPO-2022) and 53.2 → 23.4 ms on 57 (n)ASAP piano performances.
* All three presets turn it on and pool the coarse score pass to 5 Hz (score resolution 2); Advanced → "Score fine pass" Off restores the coarse-only score pass of 0.141.0 exactly. Saved preset choices take the new values; saved custom settings keep theirs and gain the fine pass.
* New alignments carry `header.scoreAligner`, the score aligner's method, rates, and parameters as run; correction records copy it into their base. Absent means an alignment made before 0.143.0.
* Testing: 41.20–41.22 new; specs 17, 41, 42, 43, 44, and 49 pass (195, Chromium; 43.59 failed once under load and passed 3/3 alone). The worker's own score_align reproduces the prototype exactly on both ground truths, and Pyodide 0.26.4 matches native numpy bit for bit.

### 0.141.0 -- Correction: the onset detector in a menu

* Correction mode's Snap controls set the onset detector's hop (6, 12, or 23 ms) and smoothing (off, 3–9); the `?onsetHop` / `?onsetSmooth` URL parameters of 0.126.0 are gone. Only the onset lanes are recomputed. With a score this moves the lanes and the snap targets; score-less it also re-detects the unanchored ticks, keeping anchored and added ones and dropping a re-detected tick within 50 ms of a kept one. A saved session records the detector and reopens on it, rebuilding anchored ticks a detector no longer finds; the chooser's marker total counts the same table.
* Testing: 43.73 rewritten for the menu, 43.82 new; specs 41, 42, and 43 pass (142, Chromium); a live run on Fledermaus recomputes the onset lane alone in 0.3 s.

### 0.139.0 -- Correction: clicks on the ticks

* Correction mode's Playback controls choose what the audition plays beside the recording: the synth (score-less, the reference) as before, or clicks. Clicks puts a synthesized cowbell (after Gordon Reid, Sound On Sound, September 2002) on every tick where it stands now, following each edit, with the recording in both ears; the balance slider then mixes the recording against the clicks. In all three modes.
* Testing: 43.80, 43.81, and 60.4 new; 42.32 also keeps "synth / clicks" on one line; specs 42, 43, and 60 pass (126, Chromium).

### 0.137.0 -- Correction: go to a section of the score

* Correction mode's Score controls add a "Go to section…" menu listing the MEI's sections (named by `@label`, else `@xml:id`, else the measure range; nested ones indented in the open list). Picking one selects its first note, with playback starting 0.5 s before it. The menu names the section being played, holds still while in use, and glows briefly when the section changes. Not in score-less sessions.
* Testing: 42.42 new, 43.63 checks the menu's absence score-less; specs 42 and 43 pass (120, Chromium).

### 0.135.0 -- Correction: marker totals in the chooser

* The "Correct alignment" chooser shows each row's total markers, anchored or not, before its anchor count ("2,220 markers · 2,115 anchors, 0 gaps") once the total is known: with a score after the prewarm, score-less after a first entry this load (detected plus added ticks).
* Testing: 42.41 and 43.79 new; specs 42 and 43 pass (119, Chromium).

### 0.133.0 -- Correction: time rulers

* Correction mode draws a time ruler along the strip's top and bottom edges, in the recording's seconds, with the playhead between them; score-less, the reference pane has its own ruler in the reference's seconds. The step follows the zoom (labels at least 70 px apart, down to 10 ms).
* Testing: 43.78 new; 43.30 and 43.57 follow the lanes' new place below the ruler; specs 42 and 43 pass (117, Chromium).

### 0.131.0 -- Correction: first / last page and a page field

* Correction mode adds first- and last-page buttons to the blue transport bar, outermost beside the page-turn buttons, with Home and End as keys.
* The page number in "Page n / N" is a field: type a page and press Enter (out of range goes to the first or last page, Escape keeps the current one). Score-less sessions too.
* Testing: 42.40 new, 42.2, 42.10, and 43.63 (score-less, now also typing a page, End, and Home) follow the field; specs 42 and 43 pass (116, Chromium).

### 0.130.0 -- The exhibit's section ribbon and the Salon theme
* A three-way switch in each viewport's toolbar shows the strips as the score's sections, as sections over a faint waveform, or as waveforms; on by default, waveform first (`?ribbon=off|switch|first`). Glass, regions, zoom, and taps are unchanged.
* The choice is kept per viewport across reloads; the attract loop's sweep resets it.
* A caption above the strips names the current section and theme, with a short fade on change.
* Study-panel rows: ribbon, tone, pastel strength, height, theme names, and ghost strength.
* Section labels and shared short names for Die Fledermaus and the Kaiser-Walzer come from the overrides files (`sectionLabels`, `sectionShort`); drafts for review.
* New Salon theme, the default (`?theme=parchment` restores parchment): cobalt velvet, brass, a honey-wood strap, washes drawn under the waveform, and a paper "Did you know?" sheet.
* The listening tour explains the switch; behind an explorer the switch leaves the toolbar, so the heading keeps its seat.
* Testing: 35.30–35.33, 47.26, and 50.10 pin the switch, its default, its memory, and its tour step; 46.3 and 46.8 skip controls out of the flow. Full suite on Chromium: 678 passed, 2 skipped, 0 failed (Firefox not run).

### 0.129.0 -- Correction: Enter on a multi-selection

* Enter on several selected ticks (marquee, Shift+click, or A) anchors every free one where it stands; when all are anchored, Enter unanchors them all. Either is one undo step and moves no time; gap endpoints stay with G.
* Testing: 43.76 and 43.77 new (score and audio-to-audio); specs 42 and 43 pass (115, Chromium).

### 0.127.0 -- Correction: dragging up to an anchored tick

* A tick dragged back towards an anchored tick now stops 10 ms past it, no longer 40 ms: the 30 ms push buffer is kept only against ticks that can be pushed. A grace note's main note can now sit at its real distance (m. 79 of the Fledermaus: 10.6 ms, was 40 ms).
* Audio-to-audio, behind an anchored tick a drag also stops 1 ms past the first raster sample the anchor holds, so a drop the drag allows is never refused afterwards.
* Behind a free tick, a drop before that raster sample is accepted and the span refills from the tick, which shifts with it, instead of "Cannot anchor here: not before the previous onset" and a jump back.
* A released tick stays where it was dropped while the re-align runs; it was drawn at its old place for about 110 ms first.
* Testing: 43.74 and 43.75 new, 43.51 follows the new floor; specs 42 and 43 pass (113, Chromium); the m. 79 probe on the real recordings (working-docs `tools/live-m79-grace.js`) shows the 10.6 ms floor and no flash.

### 0.126.0 -- Onset-detector trial in correction mode

* Opt-in `?onsetHop=256` (or 128) and `?onsetSmooth=1` (any odd width up to 9) set the onset curve's hop and moving-average width for the lanes, the snap targets, and a score-less session's ticks. Without them nothing changes (hop 512, width 5). Measured: piano onsets +25 ms late against about +1 ms; Vienna 4x22 first onsets +37–40 ms against +4 ms; Fledermaus VPO-2022, 73 % of the score's onsets found within 100 ms against 28 %, at 85 % precision against 97 %.
* A score-less session saved with anchors on the trial's ticks records the detector (`header.corrections.refTickDetector`). Its anchors find their ticks by reference time, so it reopens on the detector it was saved with, whatever the URL. Versions before 0.126.0 ignore the key.
* Testing: 43.73 new; specs 41, 42, and 43 pass (129, Chromium); a live entry with the real worker moved the test recording's onsets a median 32 ms earlier (64 onsets either way); the functional suite passes on top of 0.125.0 (678, 2 skipped).

### 0.125.0 -- Firefox: the alignment worker no longer waits behind the recordings

* Correction mode in Firefox on a plain-HTTP server (Flask's dev server) could hang at "Step 2/4: align runtime…" on an alignment with many recordings: the recordings held all 6 of Firefox's connections to the server, and the worker script's request waited for one indefinitely. It happened when the load-time prewarm was skipped, as for an alignment offered a re-base.
* The worker script is now fetched once, as the page loads and before any recording, and correction mode, Add recordings, and the alignment wizard start their workers from that copy in memory.
* Testing: 42.39 new; 17, 42, 52, and 57 pass (67); correction mode reaches ready on Fledermaus's re-base path in Chromium, and in Firefox at its default 6 connections (by hand: Playwright's Firefox cannot launch on macOS 27); the functional suite passes (671, 2 skipped).

### 0.123.0 -- A Piece toggle in the study panel
* The study panel's Misc tab starts with a Piece row (Die Fledermaus, Kaiser-Walzer, Pizzicato-Polka), which sets `?piece=` and reloads like every other row.
* Testing: spec 35 passed 30 of 30 on Chromium; the toggle was checked in the browser, booting Kaiser-Walzer with no console errors.

### 0.122.0 -- The Kaiser-Walzer carries Chanda's nine annotations
* The exhibit's Kaiserwalzer spine is the body Chanda authored her three sets on (reference VPO-2021, balanced preset, open ends), and the sets are prep's audience sources. Every region is a clean projection on it, so its nine index pairs are hers, without re-anchoring.
* The score, sections, and MEI are borrowed from `alignment-fast.json` (`SOURCES["score"]`), which shares the reference grid exactly; prep asserts that. The 20 sections are unchanged.
* The ten recordings are Chanda's choice: VPO 1987, 2003, 2016, and 2021, Karajan 1946, Böhm 1939, Das Grosse Neujahrskonzert (Rieu 2012), Kendlinger, Bernstein 1982, and Karajan 1984. Every question shows its answers.
* A new `texts` key in the overrides file fixes annotation texts by find and replace, so the fixes survive a re-export of her sets; a find that no longer matches warns. `kaiserwalzer-overrides.json` carries her typo fixes and the three rewordings the new ten need.
* Testing: 47.17 expects nine annotations. Specs 34–38, 45–48, and 50: 210 of 212 passed on Chromium; 38.6 and 38.8 failed on the intermittent "execution context destroyed" and spec 38 then passed alone 40 of 40. After the curation and texts, specs 34 and 47 passed 47 of 47. The Fledermaus payload rebuilds unchanged.

### 0.120.0 -- Die Fledermaus on the corrected alignment: reference VPO-2022, Chanda's regions re-anchored
* The exhibit's Fledermaus spine is `ExhibitAnnots/Alignment_Fledermaus_HQ.2026-11-10.json`: the corrected score alignment re-based onto Eulenburg 2f44c21, with the grids of the eleven recordings it lacked spliced in from `Fledermaus-all-fixed.json`. `Alignment_Fledermaus_HQ.json` is left in place for checkouts on the September table.
* The reference is VPO-2022 (26,844 frames; was VPO-2010, 29,121), so the exhibit starts on Barenboim 2022. The wall's recording order is unchanged.
* Chanda's three sets are re-anchored onto it (`exhibit_annots_on_hq.py --reanchor`, into `ExhibitAnnots/on-hq-2026-11-10/`) and are now prep's audience sources; `AUTHORED` names her originals. The twelve index pairs are re-voted; six are flagged for an ear check.
* Clapping Detective cannot be placed by a pair on VPO-1989: its applause lies past the end of the VPO-2022 grid, so it shows 7:46.8–7:51.5 until a time is hand-placed.
* The payload carries all 26 sections of the sectioned MEI.
* Testing: 34.2 asserts grid length against the reference's own grid; 37.26 rests on a recording the data allows; 47.15 ends whatever recording a pending switch point moved the pass to. Specs 34–38, 45–48, and 50: 211 of 212 passed on Chromium, with 38.14 failing once on an intermittent "execution context destroyed" and passing alone 3 of 3.

### 0.118.0 -- The exhibit payload carries the score's sections; the MEI is pinned to the alignment's commit
* `tools/prep_exhibit_data.py` writes the MEI's `<section>` tree into the payload (`sections`): id, parent, level, bars, a label from the overrides file's `sectionLabels` or the MEI's `@label`, and an index pair on the reference grid, as regions have.
* Bar times come from `tools/mei_measure_times.mjs`: Verovio's measure quarters mapped to reference seconds by `engine/time-map.js`. It refuses an MEI whose onset quarters differ from the alignment's score.
* The MEI step fetches the commit a re-based alignment names (`header.rebased.ontoMei.commit`) rather than the branch, checks `header.meiSha256` when present, refetches on every run when pinned, and warns when only a branch is known. It now runs before the payload step.
* The payload records `meiCommit` and `meiSha256`.
* `tools/verovio_node.mjs`: Verovio loading, provenance, and the quarters check, moved out of `make_standins.mjs` and shared.
* Testing: 41.15 passes; a payload rebuilt from the current sources matches the live one in recordings, annotations, and score.

### 0.116.0 -- Answers behind a card: a quiz's per-recording notes peel off
* `?reveal=peel`: a flagged annotation's per-recording note, its answer, lies under a "Show answer" card. A tap peels it off; a drag peels it under the finger, in either reader's half. Released short of the finish, it springs back.
* A covered answer keeps one height whatever its length. Peeled stays peeled for that recording, and the attract loop's sweep covers every answer again.
* Which annotations: a `reveal` list in the piece's overrides file, carried into the payload by `tools/prep_exhibit_data.py`. Four in Die Fledermaus, seven in the Pizzicato-Polka.
* Off by default; the study panel has the switch.
* Testing: 37.32 a tap peels a flagged note per recording, and unflagged notes stay bare; 37.33 a drag peels under the finger in both halves, and a short one springs back; 37.34 off by default.


### 0.115.2 -- Werkzeug 3.1.9

* `requirements.txt`: Werkzeug 3.1.6 → 3.1.9 (GHSA-g6x2-hccm-hh4m: `safe_join` let Windows device names through, which only matters on Windows/NTFS).
* `python-dotenv` stays at 1.0.0 (GHSA-mf9w-mj56-hr94 is in `set_key`/`unset_key`, which nothing calls, and 1.2.2 needs Python 3.10).
* Testing: specs 01 and 04 pass (13, 2 skipped); a test-client probe of static files and the fixture route, including the origin rewrite and traversal or device-name paths (404), on a fresh Python 3.9.6 venv; the functional suite passes on top of 0.115.1 (670, 2 skipped), though its test venv still runs Werkzeug 3.0.6.

### 0.115.1 -- Tests serve Pyodide locally

* Testing: Pyodide 0.26.4 and its numpy (27 MB) are in `tests/fixtures/pyodide/`; the shared test fixture answers the worker's jsDelivr requests from there, so no spec downloads them. The app still loads Pyodide from jsDelivr.


### 0.115.0 -- Correction mode re-bases an alignment onto an edited score

* When the score has changed since the alignment was made, but only as far as an edit moves the same events (same event count, no neighbouring events reordered, every onset within 1/8 quarter), correction mode offers to re-base onto the current score instead of refusing: the score quarters and synth times come from the fresh render, score↔reference anchors and the score hints of audio-to-audio anchors follow their events, recording times are kept, and `header.rebased` records what moved; the change is unsaved until saved. Larger differences still refuse.
* New alignments carry a SHA-256 of their MEI (`header.meiSha256`), renewed by a re-base; when it differs from the loaded score, the re-base offer and the refusal say that the score's MEI has changed.
* Testing: 42.36–42.38 new; specs 39 (4), 42 (37), and 43 (65) pass, eight tests that timed out or misplaced a drag under load passing on a re-run; the full suite was not run.

### 0.114.0 -- Score-less correction: ticks can be added on the reference where none was detected

* Where the reference's onset detector found nothing (a legato change, a soft entry), a click on the reference pane adds a tick, which drags on the recording like any other.
* "Click to seek" / "Click to add" on the gap between the panes sets what a plain click off a tick does; Shift+click adds in either mode.
* With the Magnet on, an added tick lands on the onset curve's strongest peak within 60 ms, a peak too weak for the detector included; Alt places it exactly. A click within 50 ms of a tick selects that tick.
* While a click would add, a guide in listening mode's alignment style runs down from the pointer and slants to where the tick will land, or stays straight when it lands where clicked.
* Added ticks are saved with the alignment (header.corrections.refTicks), shared by every recording corrected against that reference; adding and removing are undoable, and Delete removes an added tick that holds no anchor.
* "Magnet on drag" is now "Magnet", as it also places added ticks.
* The click-mode switch hangs from the reference pane's frame, in its colour, with an ↑ to say which pane it rules.
* The reference's spectrogram dims and shows the busy badge while a configuration change recomputes it, as the recording's does.
* Score-less, the balance slider's right-ear icon is a bullseye (the reference) instead of a microphone.
* Audio-to-audio anchors between the grid's 20 ms raster samples are now exact: a refill starting with a run past the anchor drew its tick up to 100 ms or more off where it was dropped (measured 103 ms), which looked like snapping with the Magnet off. The nearer flanking sample now moves so the grid passes through the anchor.
* Resizing the panes or lanes no longer squeezes the strip's playhead and ticks toward the left edge until release.
* The add guide is salient: bolder, cased so it reads on any ground, and the pane's full height whatever the pointer's; the pane tabs and the click-mode switch are translucent so it shows through them.
* A plain click on empty strip, in both correction modes, jumps the playhead there as a click on the reference pane does; it still clears the selection, and a drag still draws a marquee.
* A drag on the reference pane draws a marquee that selects the ticks it spans, as on the strip, in either click mode.
* A test's worker stub installed after the load-idle prewarm has booted the real worker now replaces it: on a load slower than ~2.2 s, stubbed specs had been talking to the real engine.
* In both correction modes "Page only" and "Replay off" are now "Auto-page" and "Auto-replay", on by default (as the old switches were off), and remembered across reloads.
* Testing: 41.19, 43.70, and 43.71 new; 43.43's linear-refill check leaves out the two samples flanking the anchor and checks the anchor exact instead; 43.21 and 43.28 follow the renamed switches, 43.21 checks the choice survives a reload, 43.68 the strip click; 42.35 and 43.72 new; the functional suite passes (673, 2 skipped; 13 page-load timeouts late in a slow run passed together on a re-run).

### 0.113.0 -- Score-less correction plays the reference, warped to the recording, in the right ear

* The audition's right ear is the reference recording played through the alignment: the speed control's stretch worklet gives it its own pitch-preserving grain for each of the recording's, starting where the grids map that grain's centre.
* A fix, undo, or revert hands the worklet the new grid, which it uses from its next grain; nothing is re-rendered.
* Where the reference runs more than four times faster or slower than the recording over the surrounding 2 s (a gap, applause, a repeat only one has), the right ear fades out.
* The right ear is level-matched to the recording, and the transport and balance tooltips name it.
* Testing: spec 60 new (3: the worklet rendered offline), 43.69 new; the functional suite passes (668, 2 skipped), 0.112.0's changes included. Measured on the fixture's recordings, 77 of 81 reference onsets land in the warped ear within 100 ms of their projected time (median 5 ms); a fix reaches the warped ear about 120 ms after the drag, the realign's time.

### 0.112.0 -- Score-less correction shows the reference recording above the one being corrected

* The reference recording takes the score pane's place, unwarped, over the page's span of reference time: waveform, spectrogram, and onset curve, resizable like the strip's lanes, and split 50/50 with the strip, whose resized height is remembered apart from score sessions'.
* Each pane is framed in its dominant colour and named on a tab at its corner: "Reference · file" above, "Recording · file" below.
* The Lanes box gains a Reference group with a switch per lane, all on by default; with all three off the pane closes and the recording takes the height.
* Ticks at the reference's onsets join the recording's ticks by connectors, as score notes do; a click on one selects its onset, a click between them seeks the recording to that moment.
* A reference playhead follows the audition mapped back through the recording's grid, so it moves at warped speed.
* The reference pane has its own colours per theme (a cool waveform and playhead, a viridis-like spectrogram), each measured against the theme's ticks, anchors, selection, playhead, and waveform, the three colour-vision deficiencies included.
* The alignment worker runs lanes requests one at a time: two in flight overwrote each other's results, so a quick run of spectrogram settings could paint the wrong data.
* Testing: 43.67 and 43.68 new, 43.63 updated; specs 41–43 pass (119; timeouts under load passed alone). The functional suite was not run: full runs are on hold while the machine is closed.

### 0.111.1 -- A score edited since its alignment keeps a correct score row

* When the score's MEI has changed since the alignment was made (a tempo mark over grace notes moves them in quarters), the score row's timing is matched to the fresh MIDI by event position, as long as every event is within 1/8 quarter of its stored onset, instead of falling back to the stored synth tables, which carry the old tempo map.
* Correction mode's refusal names the likely cause when Verovio is unchanged (the score's encoding was edited), shows quarters to four decimals, and sets its two paragraphs apart.
* Testing: 39.2 moved past the limit, 39.4 new; the functional suite passes (661, 2 skipped) but for 49.14, whose 60 s wizard wait a slow CDN outlasted with and without these changes.

### 0.111.0 -- Score regions: mei-friend annotations load without recordings; the score row shows their region

* Annotations loaded from Solid take the next palette colour, as a new annotation, instead of grey.
* A mei-friend annotation loads with no recordings selected; picking a recording places its one score region there, from the earliest onset to the latest offset of its MEI elements in Verovio's timemap (a chord, measure, or slur stands for the notes it holds or joins).
* Loading no longer needs the score: "Score-rendering toolkit not ready" is gone. Placing a score region waits up to a minute for the score, then says why it can't.
* The synthesised score row shows a score selection's region, nailed to its elements' times, and nothing else; it is never selected or drawn on as a recording, nor dimmed as one in Edit mode.
* The score region is dashed everywhere and can't be deleted. On a recording it moves for that recording only: its handles show a forbidden cursor until Shift is held, and a plain drag is refused with a note pointing to Correct alignment… and Shift+drag, gone at the next click or after six seconds.
* On the pod the score region is position 1 of every audio Selection; a reload links it to the score Selection again and marks recordings moved off the projection as Shift-moved.
* Regions are no longer added to a waveform before it knows its duration, which left stray copies at 0:00.
* Post to Solid, refused while recordings lack Linked Data URIs, comes on as soon as Manage recordings closes with them set, not only after the drawer is reopened.
* When an annotation's access can't be read (a dropped connection, say after a failed Make public), the card shows "Access unknown" with Try again, instead of a greyed-out button that only a reload revived.
* Testing: spec 59 new (3), 13.2 and 55.19 new; 43.62's import updated; the functional suite passes (656, 2 skipped).

### 0.110.3 -- The start page's URL field remembers earlier entries

* "Open from the Web" is now a plain GET form with a named field instead of a scripted redirect, so the browser offers previously loaded alignment URLs; the resulting `/?align=` address is unchanged.
* Testing: 1.11 new; spec 01 passes (7, 2 skipped).

### 0.110.2 -- URI fields remember earlier entries

* The wizard's MEI URI and audio URI prefix fields, and Manage recordings' global URI prefix, offer the last twelve http(s) values committed in them as a drop-down, most recent first; the two prefix fields share one history.
* Testing: 17.23 new; the functional suite passes (655, 2 skipped; eleven timeouts under load passed on a re-run).

### 0.110.1 -- The favicon stays visible in dark browsers

* The favicon sits on a round badge in the dark theme's logo tint (`#e8f0d0`), clipped to the circle, so the dark bat no longer disappears against a dark tab strip.

### 0.110.0 -- Alignments without a score can be corrected

* A score-less alignment opens the correction screen on its recordings alone: the chooser has no score ↔ reference step, and each recording is corrected against the reference.
* The ticks are the reference recording's detected onsets, or their perceived attacks when the snap toggle says so; an anchor stays on its tick whichever is shown. Pages are about 8 s of reference time, labelled by time instead of page number.
* There is no score pane; the recording's waveform and lanes take its height. The audition plays the recording alone for now.
* Anchors in a score-less alignment are stored by reference time only, without event indices.
* Testing: 41.18 and 43.63–43.66 new, on the score-less fixture `alignment-noscore.json`; the functional suite passes (654, 2 skipped; six timeouts under load passed on a re-run).

### 0.109.0 -- Annotations in the older flat layout, such as mei-friend's, can be made public

* An annotation whose resources sit directly in their type containers (everything mei-friend posts, and Listen Here's posts before the per-annotation folders) is no longer refused as "posted in the older flat layout": Make public and Make private set an ACL on each of its resources, including the score Selections of a mei-friend annotation, the MusicalMaterial's last when making public. Nothing is moved, so mei-friend still finds them at their addresses.
* An update keeps such an annotation flat; while it is public, the resources the update adds get a public ACL of their own.
* Testing: 55.7 rewritten, 55.17–55.18 new; the functional suite passes (649, 2 skipped).

### 0.108.2 -- Correction screen: one accessor for a tick's reference time

* Internal, no change in behaviour: every read of a tick's reference time in the correction screen goes through one accessor, the step before correcting alignments that have no score.
* Testing: 42 and 43 pass (95); the functional suite passes (647).

### 0.108.1 -- Regions can be drawn again after applying the grouping modal

* Applying the Group Recordings modal rebuilds every waveform, and the new waveforms did not accept a drag to draw an annotation region until the drawer was switched to View and back to Edit. Draw mode now follows each waveform as it is built.
* Testing: 22.3; 07, 20, 31, 42, and 58 pass (67).

### 0.108.0 -- Open public annotations in Primal; posts carry waveform peaks and always an oa/top

* Every posted Selection carries its recording's waveform peaks again (`ssv:peaks`, a JSON string `{peaks, duration}`, as before the annotation rework), so a reader that cannot fetch the audio, such as Primal, still draws its waveform and regions. Peaks come from the alignment JSON (4096 per recording), else from the decoded audio; amplitudes are rounded to 4 decimals.
* The top-level oa:Annotation (`sda:commenting`, `oa/top`) is now posted for every annotation, without `oa:hasBody` when it has no description. It is the one resource from which every note is reachable. Annotations posted earlier gain it on their next update.
* ↗ Primal, beside ↗ pod, while an annotation is public: opens `https://primal.mdw.ac.at/?obj=<oa/top>`. It goes when the annotation is made private. An annotation without `oa/top` shows it greyed out until it is updated.
* Testing: adapter self-test (peaks, bodiless `oa/top` round trip); 55.12–55.13 rewritten for the always-present `oa/` folder, 55.15–55.16 new; the functional suite passes (646, 2 skipped).

### 0.107.0 -- Annotations follow corrected alignments

* An annotation region now remembers where it was placed by hand: the recording it was drawn or dragged on (`sourceFile`), or, for a score annotation from mei-friend, the MEI element ids it was projected from at load (`sourceScore`). A Shift+drag on one recording marks that recording's times `local`. All three are saved in the alignment JSON (annotations `schemaVersion` 3).
* After an alignment correction (closing the correction screen, an undo or redo from the listening view, Revert all), every sourced region's other recordings are mapped again from its source through the corrected alignment; score-sourced regions are projected again from their element ids. `local` times stay; changed annotations are marked unsaved.
* Regions without a source, in every annotation saved before this version, are never readjusted. A region whose source recording is removed from its annotation loses its source.
* An open annotation drawer closes when the correction screen opens and reopens as it was when it closes: the same annotation, mode, scroll position, and unsaved edits.
* Testing: 58.1–58.3, 43.61–43.62, 42.34.

### 0.106.0 -- The audible waveform glows; a pressed tick highlights its notes at once

* The active waveform in the listening view gets an accent ring and a soft glow (the exhibit's `?activeStrip=glow`), in every theme, on top of its background tint.
* Correct alignment: pressing a tick selects its onset and highlights its notes straight away, so they show while it is dragged; before, only on release. A plain click still seeks on release. While a tick is held, playback no longer moves the selection.
* Testing: 42 passes (33); the functional suite passes (638, 2 skipped).

### 0.105.1 -- Nothing of a deleted annotation is left in the pod

* Deleting an already-deleted annotation, or tidying it up, removed only its MusicalMaterial's discovery entry. Now every entry of the annotation goes (its Extract, Selections, and oa:Annotations, matched by its folder in the per-annotation layout), and those resources, if still there, and their folders are deleted too. Annotations from before the folder layout (0.104.0) have nothing to match by: only their MusicalMaterial's entry goes.
* An update that removed a recording from an annotation left the annotation listed under that recording (its MusicalMaterial, Extract, and shared oa:Annotation entries stayed), and a later delete didn't clean it. The recording's discovery resource now loses every entry of the annotation.
* Testing: 54.43–54.45; the functional suite passes (632, 2 skipped).

### 0.105.0 -- Tidy up the Load list

* 🧹 Tidy up, beside ↻ Reload in Load from Solid: checks that each listed annotation's MusicalMaterial still exists (one HEAD each) and removes those already deleted from the list and from the pod's discovery resources (one write per resource, however many it lists). An annotation it can't check is kept, and the footer says so.
* "Found N annotation(s)" now follows the rows a delete or a tidy-up removes.
* Deleted annotations reappeared in the Load list for minutes in Firefox, though the pod no longer listed them: pods send no Cache-Control, so Firefox reused copies it guessed fresh (about a tenth of their age), even after our own writes. The loader's reads are now always checked with the pod (`cache: "no-cache"`, a 304 when unchanged).
* Testing: 54.39–54.42; the functional suite passes (629, 2 skipped).

### 0.104.8 -- A deleted annotation no longer reappears in Load from Solid

* Since 0.104.7 a deleted annotation came back in the Load list if it was reopened within about 20 s: the row went once the MusicalMaterial was deleted, but its discovery entries were removed only after its other resources, behind the pod's request limit. Now the discovery entries go straight after the MusicalMaterial, and until a delete has finished, listings in the page leave its annotation out.
* Leaving the page while a delete is still tidying up asks first (a tidy-up cut short leaves entries that list a deleted annotation).
* The discovery clean-up goes through `safelyPatchResource`: a write that meets a changed resource (412) is redone, and one the pod refuses is reported with the delete's failures, not counted as done. Its read, and every `safelyPatchResource` read, bypasses the browser's HTTP cache.
* Deleting an annotation that was already deleted (its discovery entries left over) also cleans the recordings the Load list couldn't read, not only those it found it under, and its row goes at once.
* Testing: 54.33–54.38; the functional suite passes (625, 2 skipped).

### 0.104.7 -- Deleting an annotation shows at once; the tidy-up follows

* Deleting from the load list left the row in place for about 30 s on solidcommunity.net, though the annotation's resources were already gone: the row went only when the whole delete had finished, and its discovery clean-up and folder removal wait behind the pod's request limit (20 requests, about 20 s on a mocked pod at 8 per 10 s). Now the MusicalMaterial is deleted first, and the row goes, and any loaded copy is dropped, as soon as it is gone (`onGone` in `deleteAnnotationFromPod`). The footer says the rest is being tidied up, and reports the result, failures included, when it is done.
* Until its MusicalMaterial is deleted, an annotation being deleted shows a spinner in place of the bin and is greyed out, with its controls disabled: a load-list row (also dropped from "Load selected"), and the drawer, whose bin had shown nothing until the delete finished (title "— deleting…", content inert, for that annotation only). Both come back if the delete fails.
* Testing: 54.30–54.32; the functional suite passes (619, 2 skipped).

### 0.104.6 -- The server no longer fetches ?align= URLs; the browser validates the alignment

* Security: to validate an `?align=` alignment, the server downloaded the URL itself, whatever it was: `file:` URLs were read (`file:///etc/hosts`, in a test), internal hosts were reachable, and the error text told which files existed. It now serves the page without looking at the URL.
* The browser fetches the alignment, as it always did, and validates it with `alignment-validate.js` (the server's checks and messages, ported). A failure — unreachable, refused cross-site, not found, not JSON, or invalid — goes back to the landing page with the reason. Before, an alignment the server could fetch but the browser couldn't left an empty pane.
* Large alignments are downloaded once instead of twice (the server's copy was only for the check).
* The landing page's error no longer shows escaped quotes (`&#39;`): the message was escaped twice.
* Testing: 57.1–57.6; the functional suite passes (616, 2 skipped).

### 0.104.5 -- Signed-in requests go only to the user's own pod; a link asks before it loads an annotation

* Security: an annotation loaded from a link (`?loadMM=`) could name any address, and the auth library signs every request it is given. Loading one drew a signed HEAD to its server; updating it wrote to its server with the user's credentials and gave the user's reply, in their own pod, the access that server reported (public, in a test). Now `isInOwnStorage` (in `solid.js`) gates every signed write, delete, and access read:
  * the card of an annotation outside the user's pod reads "Not in your pod" and makes no request;
  * updating such an annotation is refused before any request;
  * access is set, and a new folder's access copied, only for folders and annotations in the user's pod;
  * deleting deletes only resources in the user's pod's `at.ac.mdw.mei-friend/` container, and removes the others' entries from the user's discovery resources, leaving the resources alone.
* A `?loadMM=` link asks before loading, showing the address, and is ignored unless it is http(s).
* An access rule refuses a folder address or WebID that isn't plain http(s) or holds characters that could end Turtle's `<…>` early.
* Testing: 56.1–56.8; the functional suite passes (610, 2 skipped).

### 0.104.4 -- An annotation is found from a recording an update adds to it

* A recording added to a posted annotation by an update got only its own Selection (and new OAs) in its discovery resource, never the MusicalMaterial, which the loader lists annotations by: the annotation could not be found from that recording. The update now gives an added recording every entry a post would: MusicalMaterial (with its name and creation date), Extract, its Selections, and the OAs covering it.
* The MusicalMaterial's creation date comes from the pod: as read while the update replaces the MusicalMaterial, or else from one GET, only when a recording was added.
* Testing: 54.29; the functional suite passes (602, 2 skipped).

### 0.104.3 -- Updates reconcile discovery as posts do; every request to a limited pod host is counted once

* An update no longer sends a HEAD per recording before writing: discovery URIs are derived, and the reconcile goes through `safelyPatchResource`, so a discovery resource another writer changed meanwhile (412) is reconciled again instead of silently left out, a missing one is created by a conditional PUT when there is something to add, and one with nothing to add is not created.
* `safelyPatchResource` throws on a failed GET (other than a 404 it may create from) instead of patching the error body.
* Unauthenticated reads (`publicFetch`, for other people's pods) keep within the same per-host limit as signed-in ones, sharing one budget per host. The loader no longer retries a 429 or a network error that the limiter has already retried, so a failing read on a limited host is sent 3 times, not 9.
* `solid-load.js` uses `discoveryUriFor` from `solid.js` instead of its own copy.
* Spec 55: the post helper waits for the card's own access read, which could land in a request log a test had just cleared (seen once in 55.3).
* Testing: 54.23–54.28; the functional suite passes (601, 2 skipped).

### 0.104.2 -- A public annotation's later text is public too; Solid writes that may repeat or race

* An update that adds an annotation's first resource of a type (its first text, so its first `oa:Annotation`) gives the new folder the annotation's public/private setting. Before, that folder kept its container's private default, so the card read Public while the new text was private; and a folder emptied by an earlier update kept its old ACL, which could make text re-added to a private annotation public.
* A discovery resource is created with `If-None-Match: *`, so one that another writer created first is patched, not overwritten.
* A write repeated by `solid.fetch` after its reply was lost no longer fails or doubles: `createResourceAtUri` recognises its own resource by its `dct:created` stamp when the repeat meets 412, and a post's discovery patch adds only the entries the resource does not list yet. `safelyPatchResource` takes the patch as a function of the current document for this.
* Testing: 54.20–54.22, 55.12–55.14; the functional suite passes (595, 2 skipped).

### 0.104.1 -- Loading annotations from Solid no longer fails behind the request limiter

* Listing the annotations for many recordings failed for most of them ("Couldn't reach your pod for 20 sources") after minutes: the loader's 15 s read timeout ran while a request waited its turn at the pod's request limit (0.103.1), so queued reads were aborted before they were sent. A read's timeout now starts when the request is sent (`timeoutMs` in `solid-fetch.js`), and a request aborted while queued leaves the queue at once.
* Listing asks the pod which discovery resources exist with one request for the discovery container, and fetches only those, instead of one request per recording and URI variant. The container's description is merged from all the nodes a server returns for it, and names are compared decoded (Community Solid Server lists a child as `https%253A…` that it was written as `https%3A…`). A listing that names none of the loaded recordings is not believed: each is then read, as before, as it is when the container can't be listed.
* The profile card is fetched once however many reads need it at the same time (twenty at once made twenty fetches).
* Testing: 54.12–54.19; 55.1–55.11 for 0.104.0; the functional suite passes (589, 2 skipped).

### 0.104.0 -- Make an annotation public or private; one folder per annotation

* A posted annotation's card (signed in) shows Public or Private and a Make public / Make private button. Making it public asks first, in an amber dialog (and a brown backdrop) rather than the red ones used for deleting.
* Access is set with Web Access Control, once per folder: a HEAD and a PUT of each folder's `.acl` (at most four folders), then a read-back. The ACL gives the owner full control and, when public, everyone read access to the folder's members, not to listing it. It replaces the folder's earlier rules. A pod that uses Access Control Policies is recognised and refused.
* New posts put each resource in its annotation's folder inside its type container, as `mao/selection/<annotation>/<slug>`, and likewise for `oa/`, `mao/extract/`, and `mao/musicalMaterial/`. An update adds resources to the same folder, so they inherit its access. Annotations posted before this keep their flat URIs and cannot be made public; post them again.
* Deleting an annotation from the pod also removes its folders.
* An annotation's access is read past the browser's HTTP cache: Firefox answered a HEAD from an older copy, so a change that had worked was read back as unchanged and reported as failed.
* Testing: 55.1–55.11.

### 0.103.1 -- Solid sign-in library 5.0.3; Dependabot alerts cleared; Solid requests stay within the pod's limit

* `@inrupt/solid-client-authn-browser` 1.16.0 → 5.0.3. The vendored bundle shrinks from 424 KB to 104 KB; the old `oidc-client`, with its inlined `crypto-js` and `jsrsasign`, is gone.
* `solid.js` and specs 23 and 24 read the API from `solidClientAuthentication.default` when present, else from the global itself (the 5.x bundle has no `.default`).
* `app/static/npm`: `overrides` holds `undici` at `^6.28.0` (reached through `jsonld`, build-time only). `npm audit` reports 0 vulnerabilities.
* `requirements.txt`: Flask 2.2.5 → 3.1.3, Werkzeug 3.0.6 → 3.1.6, Jinja2 3.1.2 → 3.1.6, itsdangerous 2.1.2 → 2.2.0, blinker 1.9.0 added. `Flask-CLI` is dropped (Flask has had its own CLI since 2.0), so only one `flask` script is installed.
* `python-dotenv` stays at 1.0.0: 1.2.2 needs Python 3.10, and the code never calls `set_key`.
* `solid.fetch` keeps within a pod host's request limit: at most 8 requests per 10 s to solidcommunity.net (`solid-fetch.js`; the figure is `hostLimits`), and a 429, or the bare network error a 429 without CORS headers becomes, is retried after a cool-down.
* Signing in no longer establishes a discovery resource for every loaded recording (19 recordings drew 429s and a failed post); they are established when a post needs them.
* Posting makes two requests fewer per recording: a discovery resource's URI is derived, not looked up, and the GET that patches it creates it when it is missing. A failure to create one is logged and skipped, as a patch failure already was, instead of stopping the post before anything is written.
* `solid.js` defines the `log` it called (a ReferenceError hid every network error), and a missing discovery container fails with a clear message instead of a URL beginning `undefined`.
* Testing: 54.1–54.11; 23 and 24 pass (9/9); the functional suite passes (570, 2 skipped).

### 0.103.0 -- Fix mode is standard; the active tick stands out

* "Correct alignment…" shows for every alignment with a score, without `?fixMode`. A saved correction record is resumed on every load.
* The fix layout and the correction engine now warm up when the chooser opens. `?fixMode` still warms them at load, as before.
* The selected or dragged tick is drawn in the score's selection orange inside a dark outline, so it reads over the spectrogram and on dark themes. An anchored tick keeps its coloured square.
* Testing: 42.1 rewritten (the entry without `?fixMode`), 42.17 enters in one task for the cold path, 43.56 reads the anchor from its square, 4.9 toggles its row by a DOM click.

### 0.101.0 -- Fix mode: anchors are easier to see and remove; pages overlap

* Anchored ticks are drawn in their own colour per theme (violet on light themes, cyan or lavender on dark ones), apart from free ticks and the tick being dragged. Chosen for distance from everything else on the strip under the three dichromacies (Machado, Oliveira & Fernandes 2009), at WCAG 2.1 SC 1.4.11's 3:1 or better.
* Enter on an anchored tick unanchors it; Backspace or Delete unanchors too, and a click on its square at the lanes' foot. The tick keeps its time but may be moved by later fixes (the bend, re-alignment ahead of a fix). Undoable. A gap's endpoints are still removed with G.
* Auto-anchor on drag (on by default, sticky): off, a drag, nudge, or S moves the tick and re-aligns ahead without anchoring it. A tick already anchored stays anchored.
* A page's window reaches 0.25 s past the neighbouring pages' nearest ticks, so a page whose notes run out before its audio still shows where the next page starts. The ticks of up to two pages before are drawn dashed and faint, and cannot be grabbed; later pages' ticks are not drawn.
* After a re-alignment, undo, or redo, the strip widens when some of the page's ticks have left it, on that side only; otherwise it holds still. A page change fits it afresh.
* Testing: 43.56–43.60.

### 0.100.0 -- The wizard chooses the reference

* Choose the reference automatically, below the file table, is the new default: once the files are read, the recording the others agree with best becomes the reference. It is ranked by cycle consistency (Prätzlich & Müller's triple error, ICASSP 2016) over 1 Hz alignments between every pair of recordings, setting aside candidates on which more than 10 % of the others would fail the span guard. A row picked in the Ref column overrides it.
* It replaces the longest file as the default, which ranked last of 57 Radetzky and of 19 Pizzicato references.
* Measured in Pyodide: about 8 s for 57 three-minute recordings and 32 s for 60 eleven-minute ones. With a score, the chosen reference is decoded a second time.
* With two recordings, the longer one is the reference.
* The results name the chosen reference. `header.referenceChoice` records the mode (automatic or manual) and, for an automatic choice, the method, rate, each candidate's score, and those set aside.
* Testing: 53.1–53.7; 17.2 updated.

### 0.99.1 -- Alignment: the fine pass no longer collapses into a straight line

* The fine pass of an audio-to-audio pair could lose its path and come out as a straight line while the span guard reported success: after a passage the reference lacks, and where an open start ran along the reference's first frame. Measured on 5.9 % of Radetzky and 6.7 % of Donau pairs, now 0.7 % and 0.3 %. Saved alignments change only when re-aligned.
* Testing: 44.24, 44.25.

### 0.99.0 -- Fix mode: a tick dragged back bends the ticks behind it, and pushes them along

* A tick dragged back toward the start is no longer stopped by the tick behind it.
* Bend (beside Reach; off, 0.2, 0.6, 1.8, or 5 s, default 0.6 s, sticky): the ticks behind bend back with the dragged one, each by a share of its move that falls off smoothly (a one-sided Gaussian of that width) and reaches zero at the previous anchor or four widths back. Nothing further back moves.
* A tick that comes within 30 ms of the one ahead of it is pushed along at 30 ms, and so on back, one tick at a time, so ticks never change order. Ticks already closer than 30 ms keep their own gap. With Bend off, only this push applies.
* An anchored tick never moves: the drag stops where the ticks between would sit at their buffers against it.
* Events between moved ticks (tremolo strokes, chord voices) follow them linearly. Nothing behind a fix is re-aligned, and Reach still governs only the re-alignment ahead. Forward drags move nothing behind.
* While dragging, the moved ticks already show where they will land.
* Audio-to-audio correction bends and pushes the projected ticks the same way, on the target recording's grid.
* Testing: 43.44 is now the forward case; 43.49–43.51 cover the push with Bend off; 43.52 the bend's fall-off, preview, and undo; 43.53 a long drag that would flip ticks; 43.54 the bend reaching zero at an anchor and Bend's stickiness; 43.55 audio to audio.

### 0.97.1 -- Add Recordings: restore the original settings; save from the tab

* When the original run's settings are known and have been changed, a "Restore original alignment settings" button takes the place of the note about them and puts them back.
* After an addition, a Save data button sits beside the result. The usual Save data button still works.
* After an addition, the settings are locked to the ones it used until more audio files are chosen to align.
* A file already in the alignment is refused under any folder or case (keys such as "Kaiserwalzer/VPO-1991.wav"), and a picked reference is listed as refused instead of disappearing.
* Testing: 52.6, 52.7, 52.11.

### 0.97.0 -- Add recordings to a loaded alignment

* Manage recordings has an Add Recordings tab: picked or dropped audio files are aligned to the alignment's reference and join the session without a reload. Nothing already aligned changes; the score alignment is untouched.
* The settings default to the original run's (`header.alignmentParams`), else Balanced with a note that the originals are unknown; they can be changed per addition. Trim ends defaults to the original run's switch, per file.
* The reference's usable span is reused from the file (`alignedFrom`/`alignedTo`), not re-detected, so the new pairs are aligned over the same span as the old ones.
* `header.alignmentParams` is never rewritten. Each addition appends a record to `header.additions`: time, version, recordings, settings, and per-file open ends with what was trimmed.
* Without the reference's audio in a local-files session, the tab asks for it. Refused while fix mode is open.
* Session recovery offers a session whose only work was an addition, and on restore names the added recordings it could not bring back (the snapshot holds no grids).
* The wizard always writes its settings (the "Include alignment settings in output" opt-out is gone), and records each recording's resolved Trim ends in `header.openEnds.byFile`.
* Manage recordings works for an alignment loaded from a URL: its tabs switch, and Close, Escape, or the backdrop close it. Nothing closed it before.
* Switching grouping tabs keeps the sidebar's ticks and loading states.
* Testing: 52.1–52.10.

### 0.96.1 -- Trimmed ends are outside the alignment

* The grid indices outside the reference's aligned span (alignedFrom–alignedTo) count as unaligned for every recording: they were extrapolated from a single path step, mapping applause onto applause or onto a recording's last sample.
* No alignment lines are drawn in a trimmed head or tail, in either style.
* A jump, seek, or marker from a trimmed head or tail parks the other recordings at their aligned span's edge; so do the relative-position indicators.
* Alignments whose reference was not trimmed are unaffected.
* Alignment: the fine path keeps its starting corner when it opens with the reference advancing on the target's first frame. Its grid no longer starts before alignedFrom (up to 0.21 s on three Fledermaus recordings); the rest of the grid is unchanged. Takes effect on the next alignment run.
* Testing: 44.20–44.23.

### 0.96.0 -- Alignments from the legacy CLI open, in fix mode too

* Score tables written by the legacy SyncToolbox CLI (`align-to-score.py`: positions in seconds, onsets and offsets deduplicated separately) are converted on load to this app's table: one event per unique (start, end) tick pair of the rendered MIDI, in quarters. Fix mode refused them ("the freshly rendered score MIDI has 3926 events but the stored alignment has 2670").
* A table counts as legacy only if its onsets do not match the rendered MIDI as quarters and do match its note starts as seconds (at least 98 % within 1 ms).
* Reference times are taken from the legacy table where it has that score time, and interpolated otherwise (percussion, which the CLI drops).
* The header records the conversion (`convertedFrom`: counts of legacy entries, events, and exact matches); saving writes the converted table.
* Testing: 51.1–51.4.

### 0.95.0 -- Visualise alignments: each line runs on to the waveform below

* With Visualise alignments on, each alignment line is vertical through its waveform and slants, in the bottom sixth, to the same alignment point in the next visible waveform below — across group headings. The lowest visible waveform's lines are vertical throughout. The vertical part is drawn in one style, top included; only the slant stands out.
* The gap between waveforms is halved (9.2 → 4.6 px).
* Hiding, collapsing, regrouping, or reordering waveforms relinks the lines; a waveform's scroll or zoom redraws the one above it.
* The previous drawing, slanting to the reference timeline, stays available: To next / To reference, under the checkbox.
* Show relative position follows the same style, for every waveform including the playing one: To next, each indicator runs on to the next visible waveform's position; To reference, every indicator's tips mark the same reference position. Its tips used to sit at the playing file's clock time on each waveform's own axis, which no two waveforms of different length shared. The style choice now shows while either checkbox is on.
* All visible waveforms thin their lines by one shared stride, so a line from above always meets a line below.
* Testing: 4.9, 4.10.

### 0.93.0 -- Fix mode: an onset's line in the score is clickable

* A click on an onset's line in the score pane selects it and seeks to it, as a click on its tick in the strip does; the hit radius is the strip's (8 px). A note under the pointer still wins.
* Shift+click, on a line or a note, adds the onset to the multi-selection or takes it out, as in the strip. A Shift+click on a note used to select it plainly.

### 0.91.0 -- Fix mode: tremolo strokes are no longer markers

* Only written onsets get markers. The strokes of a measured tremolo, which the rendered MIDI writes out one by one, stay events of the alignment but have no marker of their own; they follow the refill between the written onsets around them.
* A stroke belongs to the tremolo sounding at its position (`<bTrem>` / `<fTrem>` in the MEI), not to the last note written. A melody entering over a tremolo drew several markers per note (Blue Danube, m. 2: four per horn quaver).
* Behind a fix, strokes follow the fix linearly, so a note dragged back past them cannot leave them sounding after it. The anchored onset's chord voices keep their times as before.
* A stroke that already carries an anchor stays a marker. A gap cannot be laid while a tremolo runs on between the two onsets.
* A moved onset's other alignment events at the same score position (notes that start together but end differently) now take its time. The realign ahead of a fix re-timed them from their old positions, so the marker moved but the synth still sounded that note late.

### 0.90.1 -- The empty hook always puts the glass away
* A tap on the empty hook removes the marker and rests the glass while the glass stands on a waveform, not only while it is in hand.
* Testing: 38.22 a tap on the hook with the glass placed removes the marker.

### 0.90.0 -- The Pizzicato-Polka on an HQ alignment, its annotations re-anchored
* The Pizzicato-Polka's spine is an HQ audio-to-audio alignment on VPO-1989, without the Volksoper recording that played the piece twice. The other recordings no longer stall through about two minutes of it.
* `tools/exhibit_annots_on_hq.py --piece pizzicato --reanchor` moves annotations onto a grid of another length: each region's index pair is voted from the authored per-recording seconds, and a recording whose old grid was flat at that point abstains. It reports every residual, and lists the text of targets dropped with a recording. Die Fledermaus's output is unchanged.
* An endpoint the vote cannot settle can be placed by ear on one recording (`reanchor_fixed`), and every re-run keeps it.
* The three Volksoper targets are dropped. Harnoncourt joins the ten. "The Coda Over Time" found no consensus, so its start is placed by ear, at 2:25.75 on VPO-1987.
* The zero-length first region of "The poco rit. nobody plays" is deleted at source.
* Harnoncourt's "Extra notes" starts one onset earlier, with a 70 ms lead-in so the attack is heard after a marker switch (0:39.30), hand-placed in `data/pizzicato-overrides.json`. The pair check ignores hand-placed times.
* A marker placed with an annotation's Mark button lands on that annotation's own start on each recording it targets, hand-placed overrides included, when the reader switches recordings, as the jump button does. Elsewhere it follows the alignment as before.
* Testing: 37.31 a Mark-placed marker lands on an injected override after a switch, follows the alignment on an untargeted recording, and stops following the override once the marker is placed by hand.

### 0.89.0 -- "Did you know?" shows its first pictures: Jansons in the train polka, Karajan with Kathleen Battle
* Mariss Jansons's and Herbert von Karajan's stories show AI-generated illustrations, in every register. Karajan's replaces the placeholder for the press photograph.
* The AI mark is burned small into the corner of each picture, and its XMP carries IPTC `trainedAlgorithmicMedia`. While one is shown, the explorer's foot and the lightbox say "Images showing [mark] were generated using AI (Google Gemini)." The sidecar records model, style prompt, and date.
* `tools/prep_exhibit_dyk.py` builds such illustrations from `assets/dyk-images/` (its `ILLUSTRATIONS` table: conductor, optional registers, caption, provenance) into `app/static/exhibit/dyk-images/` as 960 px WebP. The Nano Banana style fragment is in `content/dyk/image-style-prompt.md`.
* A real picture grows with the room it has: full width above the text when the whole story still fits, otherwise beside it at up to half the pad. A tap shows it big over the reader's own half, the right way up for the far reader; a tap closes it.
* The "more below" fade is measured again once a picture has loaded.
* Testing: 46.16 an illustration shows in every register, loads, carries the disclosure on the foot and in the lightbox, and opens and closes big.

### 0.88.0 -- The Pizzicato-Polka in the exhibit, provisionally; "Did you know?" for twenty conductors
* `tools/prep_exhibit_data.py --piece pizzicato` builds the Pizzicato-Polka from Chanda's three annotation sets, which share one audio-to-audio alignment; the exhibit opens it with `?piece=pizzicato`. Provisional: the alignment's reference plays the piece twice, so the other recordings crawl through about two minutes of it, and the ten recordings are a proposal.
* Zero-length regions and the hand-placement overrides file are per piece (`<piece>-overrides.json`; Die Fledermaus keeps `overrides.json`). Die Fledermaus's payload builds unchanged.
* "Did you know?" tells twenty conductors, up from six, from Chanda's new export. Nézet-Séguin (2026) and Sokhiev (2027) are not shown yet: the concerts sidecar has no conductor after 2023. `tools/prep_exhibit_dyk.py` names such stories.
* Testing: 46.13 compares the roster's marks with the stories whose conductor is on the roster.


### 0.86.0 -- Accented file names match however the browser spells them

* Picked recordings match the alignment's keys after Unicode normalisation (NFC) on both sides. Firefox on macOS reports a picked "Järvi" decomposed (NFD) while the disk and the key hold it composed, so the Pizzicato set's Neeme Järvi recording could not be loaded, even when picked on its own.
* The alignment wizard stores every recording's name composed, so an alignment made in Firefox on a Mac keys its recordings the way other browsers and the exhibit's server copies spell them.
* Testing: 17.22 the wizard stores NFC; 25.11–25.12 an NFD name matches an NFC key, and the reverse.

### 0.85.0 -- Session recovery: unsaved work survives losing the tab
* Closing, reloading, or navigating away from a tab with unsaved work now asks first. Browsers allow only their own wording there, so the app's own links that leave the page (the logo, the alignment-mode links) ask with the app's dialog instead: what is unsaved, the session's name, and how to get the work back.
* The unsaved-changes tooltip on Save data and the controls toggle says what is unsaved and when a copy was last kept in this browser.
* Markers, grouping tabs, and annotations are snapshotted to the browser's local storage 1.5 s after each change, per load ("session"), without any save. The alignment grids are not copied (≈12 MB for a real piece, beyond local storage's ≈5 MB); fix-mode corrections, which live in them, are not yet covered.
* Loading the same piece again (same score and recordings) offers unsaved work back, with its time, contents, and the alignment file it came from: Restore, Discard, or Not now. Restored work stays unsaved until Save data.
* The file picker lists unsaved work from earlier sessions and names the alignment file and recordings it needs.
* Sessions can be named: on the Manage recordings screen, and in the wizard's "Alignment complete!" panel (prefilled from the score's title). The name is saved in the alignment's header (`label`) and names the Save data file ("Fledermaus, expert set.json" rather than "alignment.json"). On the Manage recordings screen it is prefilled from the file's own label, else the chosen folder's name (Choose Folder, Chromium), else the file name. It is kept in the recovery snapshot, where it leads the recovery notes, and renaming does not count as an unsaved change.
* An alignment made in the wizard and not yet saved counts as unsaved work. The wizard page asks before closing while a run is in progress or its result is neither saved nor taken to the listen view; in the listen view, an alignment the wizard did not save lights the unsaved-changes indicator, gets the leave prompts, and is named in the leave dialog and the tooltip as not restorable without its file. Saving in either place clears it. The wizard scrolls its results into view on completion.
* Save data retires a snapshot from the offer. Snapshots older than 30 days, or beyond the newest 20, are pruned.
* Testing: spec 49 (14 tests) is new; 49.13–49.14 run a real alignment in the wizard on two copies of the short fixture (~10 s each).

### 0.83.0 -- Fix mode: nothing behind a fix moves; re-alignment reaches a horizon, or waits for a button
* A fix no longer refills the span before it, only the previous notes' offsets follow, and a tick cannot be dragged before the previous one.
* The refill ahead stops at the next anchor or at the new "Reach" horizon, whichever comes first (10 s, 30 s by default, 60 s, 2 min, or to the next anchor). The note there keeps its time. On the HQ Fledermaus alignment one fix now moves ~150 later notes instead of ~99 % of the piece.
* With no anchor ahead, the refill ends where the aligned music ends (`alignedTo`), not at the file's end, which had pulled the last notes +4.4 s into the applause.
* "Re-align automatically" (on by default) can be turned off. A fix then only pins its tick, which moves only between its neighbours, and the span ahead waits, banded, for Re-align (Shift+R, or the button). Exit and Save data re-align whatever still waits first. Undo takes a Re-align back in one step, then the pins.
* Audio-to-audio correction follows the same rules on the recording's grid.
* Testing: 43.44–43.48 are new (nothing behind moves, the horizon and the `alignedTo` corner, manual re-align with undo and the exit refill, audio mode, Save). Eight tests of the old two-sided refill are updated (43.6, 43.13, 43.17, 43.19, 43.27, 43.36, 43.41, 43.43).

### 0.81.0 -- Fix mode: session marks removed; the perceived-attack tooltip corrected
* Remove fix-mode session mark functionality. Markers in listening mode and in the exhibit are unchanged.
* The perceived-attack snap target is usually a little earlier than the detected onset, not later as the tooltip said (82 % of the Fledermaus corpus's onsets, median 24 ms). The worker's docstring now states the rule as implemented: half the linear rise from foot to crest.
* Testing: 43.11 now pins the absence (keys inert, a click on the hidden button swallowed, markers placed again after exit); 43.23 dropped; 42.23 checks the button's hiding.

### 0.80.0 -- The tour: a live walkthrough over the real interface

* `?tour=arrival|buttons|both` (alpha testing; off by default): an interactive tour per half, drawn over the live interface in the reader's language and register. `arrival` starts the walkthrough on the half whose touch lowers the attract band; `buttons` mounts a "?" per area (toolbar, annotation panel, explorer), each running its own fragment; the staff preset carries `both`. Steps complete on the visitor's own action (a switch, a placed marker, an audience change, a shown annotation, an opened explorer), Next is the escape, Skip ends it, and the layer never swallows a tap. Every fragment closes on "tap ? to see these hints again", pointing at its own "?"; a step whose target is not on the table is left out, so the dots count what is shown; the toolbar's "?" stands down behind an explorer like the zoom control.
* `?tourStyle=mask|loop`: dim everything but the target, or a hand-drawn loop round it in the switch cue's line, drawing itself once and a sixth round (the overrun a little outside and turned a little), staying `?tourLoopHoldMs` (6 s) before it undraws and draws itself again, and undrawing before the next step's loop draws (positive dash offsets only). The loop paints top-most, in its own layer beside the halves, so the band cannot cover it. `?tourIdleMs` (45 s) folds a stalled tour away. Reduced motion drops the drawing in and out and the redraw cycle.
* The drawing is `app/static/js/tour/tour.js`, a zero-import module the listen interface can host next; the exhibit's steps are data in `exhibit/tour-steps.js`. A step whose target is not on the table (no strap, no zoom buttons, no explorers) is skipped, not shown.
* The room's touch names the half it landed on, and the attract loop exposes `onArrive` for the touch that lowers its band.
* Testing: spec 50 (eight tests); 35.25 follows the preset.

### 0.78.0 -- The switch strap on its own switch

* `?strap=auto|on|off` (alpha testing): the column of conductor medallions no longer comes only with direct waveform taps. `on` mounts it in either tap mode; a medallion always does the aligned carry-the-moment switch, and the waveform keeps whatever `tapMode` says. `auto` is the shipped coupling, `off` never mounts it. The staff preset carries `on`.
* The marker's hook hangs below the strap's down arrow whenever there is a strap, not only under direct taps; under `strap=on` with aligned taps it sat on the arrow.
* Testing: 34.21 the strap under aligned taps and its absence under `strap=off`; 35.25 follows the preset.

### 0.76.0 -- The switch cue leaves cleanly on the iPad, and a marked annotation follows the reading

* The switch cue's wipe animates its dash offset from twice the path length down to the length, never below zero: iOS WebKit paints a negative dash phase wrongly (the whole line vanished at once, redrew itself towards the head, then left), while macOS Safari and Firefox render it correctly. The arrowhead now holds until the line has fully arrived, then fades over the ghost's lag.
* A marker the Mark button placed follows the reader's chip taps: showing another annotation moves it to that annotation's start, through the same landing and placement as the button, so the audio follows too. A hand-placed marker stays put, and a hand placement, adoption, or removal ends the following.
* Data: in the adults' "Die Glocke" (the bell), the Wiener Volksopernorchester (Bauer-Theussl, 1985) moves from the Vienna Philharmonic group to Other Orchestras, where its behaviour puts it. Corrected in the Adults source set (`ExhibitAnnots/`, outside version control) and the payload rebuilt; the authoring copy still needs the same move.
* The per-recording note sits directly under the annotation's text instead of at the foot of the column, where the "Keep reading…" pill covered it (kids' "Clapping Detective"). The description no longer grows to fill the column; a long one still shrinks and scrolls as before.
* Testing: 37.30 the following marker and the hand-placed one that stays.


### 0.75.0 -- Merge: the exhibit meets open-ended alignment; the museum's grids come from the new HQ run
* Third merge of `develop-exhibit` into `develop-alignment-correction`. From the exhibit: parchment, the "Did you know?" notepad, the conductor portraits, the linked explorers, and the room's per-screen idle loop (0.64.0-0.74.0). From alignment correction: audio-to-audio correction and its chooser, the legacy marker-drag mode's removal, and open-ended alignment (0.59.0-0.63.0).
* `tools/prep_exhibit_data.py` took both sides of `step_payload`: the overrides block stays guarded by `if AUDIENCES:` for pieces with no annotation sets, and `apply_overrides` keeps the `corrections` argument, so a corrected alignment is still summarised into `source.corrections`.
* The attract loop ends a pass when the recording's ALIGNED material runs out, not when the file does. Open-ended alignment leaves the tail applause unaligned, so a grid can stop seconds before its audio (1.9 s on VPO-1989, 54 s on VPO-2010) and the loop, watching the file's duration, never saw a pass end — it never reached the gap and never began another. Found by the merge's suite against the new grids, not by inspection.
* The exhibit's grids now come from the open-ended HQ re-alignment (`Listen Here! v0.63.0`), promoted 2026-09-18. Chanda's annotations transplant through the canonical index pairs, unchanged in authorship: 12/12 pairs verified, 84 region times re-derived, median shift 0.00 s and maximum 2.05 s across the curated ten.

### 0.74.0 -- Parchment ships, and the museum's story is a notepad you can turn

* PARCHMENT IS THE SHIPPED PALETTE. The aged cream, iron-gall ink and bronze accent of a hand-written concert diary, which is the palette the exhibit's physical-object family was drawn for. Dark remains the CSS baseline, so it is the one palette that still writes no tokens at all.
* Every filled control is a LIT OBJECT rather than a rectangle of accent: a gradient down the face, a bright hairline along the top edge and a shaded one at the foot, a shadow beneath, and a soft halo. One recipe, parameterised by two colours, so the roster's selected row, the audience chips, the Listen buttons, the band's play button and the Back control are all the same object in their own colour. Contrast measured at every stop, in both themes; the first cut put the lightest one at 4.19 against white ink, under AA for a 16 px name.
* "Did you know?" is drawn as a PAD OF PAPER (`?dykSkin`): a clipboard with a sprung metal clip, or a spiral notepad with wire loops and punched holes down the left, or the accent rule the exhibit shipped with. Ruled lines that stay on the baseline at any scroll offset and continue down the empty page, a margin rule, a pad of pages underneath, and a degree or so of tilt. Everything is drawn rather than drawn on, because the block's height is whatever the card has left.
* The pad's geometry is two parameters: `?dykWidth` (70–100%) and `?dykTilt` (0–3°). They are one decision in two halves — a turned box needs room for its corners in BOTH directions, and the width and a derived vertical inset are that room.
* `?dykFont=hand` sets the story in a system handwriting face. Opt-in, because handwriting is harder to read at a glance and harder again with dyslexia or low vision, and the October testing can say whether the charm is worth it.
* A story's picture floats top right and the words run round it, instead of standing in a rigid 150 px column beside them. Its width is capped as a fraction as well as in pixels, so a narrow pad shrinks the picture rather than strangling the text.
* `--ex-dyk-paper`, a new optional theme token: the paper lifts the panel towards white, so every palette gets a sheet that reads as paper rather than as another control. On the dark palettes that is the whole difference between a page and a panel.
* The programme list no longer tolerates a one-pixel overrun. A pixel of `overflow: hidden` takes a sliver off the last item, which is the failure the density ladder exists to prevent — and the serif put 2012's 24 items squarely in that band.
* The study panel remembers where each tab was scrolled to, so the reload every option change triggers no longer loses your place.
* Testing: 45.7 and 45.11 catch the one-pixel clip; 46.8 and 46.13 measure the card in LAYOUT values, since a tilted sheet inflates every client rect into an axis-aligned bounding box and reads as an overflow that is not there; 35.11 follows the palette default, 35.29 the Views tab's new rows.

### 0.72.0 -- The faces fill their medallions, the explorers link to each other, and the overlay fills the half

* Every portrait in the exhibit is a sixth wider. The assets carry a transparent margin cut for the AI mark that 0.68.0 deleted, so 13.8% of each face's diameter was empty: the medallion is 293 px of a 340 px square, measured, on all eighteen. The image is now cropped to its own edge (`--ex-portrait-bleed`) rather than the box grown, so no layout moves — the band's medallion goes 52 to 64 px, the roster's 31 to 48, the conductor card's 130 to 180. The band's shimmer now sits on the gold rim rather than a pixel outside it.
* The by-conductor roster sizes itself to the space it has. Rows are equal fractions of the roster's height, so a taller overlay gave a 44 px medallion 83 px of air; `fitRoster` now caps the row and fills it, then hands width back to the names until none is clipped — which an ellipsis had been hiding from the overflow check, and which was truncating "Nikolaus Harnoncourt" on the kiosk itself. The selected row's pill hugs its content rather than stretching to the track.
* THE EXPLORERS INTERLINK, reversing plan §11(f): a year on a conductor's card opens the by-year explorer at that concert, and the conductor on a year's card opens the by-conductor explorer on them. Same half, replacing the overlay. The band remains the way in; this is the way across. The card's year cells grow to 44x40 to be tappable, matching the by-year grid's own cells, which costs the longest conductor 30 px of story.
* A tap inside an explorer is acknowledged before it leaves, with the band's own bloom-and-dip: the element is in the overlay about to be replaced, so the switch waits for the gesture to finish rather than cutting it at its peak.
* The explorer overlay fills its half, band edge to floor, with the toolbar drawn over it — the old inset left a frame of strap on four sides and read as accidental. Where the toolbar is uncrowded the explorer's title shares its strip instead of taking a row, which is 27 px back to the story; where it is not, the title keeps its row. Measured per overlay, since the two titles are different lengths.
* The explorer's close control says "Back" with the exhibit's music note, stitched like the chips beside it and divided from them by a hairline. An x says "dismiss"; this returns to the listening view.
* The audience switch answers inside an explorer even when the card has no story to re-tell: every book mark on the half beats twice, so a visitor learns what the switch is for rather than concluding it is broken. The book marks also paint over the faces again, which the portrait bleed's transform had quietly reversed.
* The band's second, turned time readout is the mirrored band's alone. Only there does the far reader have a right-way-up copy for an upright clock to belong to.
* The study panel remembers where each tab was scrolled to, alongside which tab was open, so the reload every option change triggers no longer loses your place.
* Testing: 46.15 walks the interlink round trip and checks the far half stays shut; 46.3b hit-tests the Back control across toolbar configurations, which a count or a visibility check would have passed while it was completely covered; 35.17b pins the turned readout to mirrored across five orientations; 45.2, 46.3 and 46.8 follow the overlay's new box and the title's measured strip.

### 0.70.0 -- The explorers' marks become pictograms: a music note for the music, an open book for the story
* The two marks a visitor meets in the explorers are now drawn rather than abstract: a MUSIC NOTE where the exhibit can play that concert or conductor, an OPEN BOOK where there is a "Did you know?". They replace a hairline and a dot, which told the two apart but said nothing about which was which. The same pair appears on the year grid, the roster row, the conductor card's year strip, and the story's own heading.
* The Listen button carries the same note instead of a ▶, so one symbol means "this makes sound" wherever it appears.
* Drawn as CSS masks from inline SVG rather than as glyphs, so they take the theme's ink — including the contrasting ink on a selected cell, which the roster row had never had: measured before the fix, the mark sat at 1.43 contrast against the accent fill and was effectively invisible.
* The by-conductor roster drops its count badge: the number rides in the years instead — "1955–1979 (25 concerts)" — as one phrase rather than a fact and a badge. Three concerts or fewer are still listed by year, since you can count three.
* "All" is not offered inside an explorer: the union pseudo-audience unions annotation lists, and a "Did you know?" story has no union — its three registers are three tellings of one fact. A reader who enters on All is moved to Adults, and stays there on the way out.
* Testing: 45.10b pins both marks as masks that actually resolve and differ, that a year with neither wears neither, and that the Listen button wears the note; 45.10c the union pseudo-audience at the explorer's door, both directions; 46.6 reads the count in the years phrase.

### 0.68.0 -- The conductor portraits are freely-licensed photographs: every conductor in the series has a face, and it is credited
* Every one of the 18 New Year's Concert conductors now has a portrait, against 3 before: freely-licensed photographs from Wikimedia Commons, cut to the same gold medallion. The Gen-AI batch is deleted. Image models now decline to render living public figures even as caricature, so the remaining fifteen could not be commissioned, and a photograph of the person is better than an impression of them in every way except one — attribution.
* Portraits are keyed to the CONDUCTOR, not the recording. The old naming gave each recording its own sitting so the sitter could appear at the age they were that year; Commons offers one usable picture of a person, taken whenever it was taken. So the year shown against a medallion is the PHOTOGRAPH's — Karajan is 1963 against a 1987 concert — and where even that is unreliable, none is shown. All 88 concerts carry their conductor's face, where only the 3 with a recording did.
* The credit rides at the foot of the explorers, where the AI-disclosure sentence used to, and names the photographer of the portrait currently on the card rather than all eighteen at once — a kiosk that must not scroll has no room for a roll-call, and a credit beside its own picture is the stronger reading of CC BY / CC BY-SA. Public-domain pictures are credited too, which the licence does not compel; where the photographer is unrecorded the holding institution stands in. Ten of the eighteen need a credit — four of those because the author rejected a freer picture on sight, which is the right trade: a portrait nobody wants to look at is not a cheaper portrait. THE KIOSK URL MUST THEREFORE REACH AN EXPLORER: the band carries no labels and so no surface for a credit.
* The AI mark is gone — the gold spark and the IPTC `trainedAlgorithmicMedia` in every asset's XMP. On a photograph of a real, named person both would be a false statement about the picture, so each `.webp` now carries `digitalCapture`, the photographer, the licence, and its Commons page instead. `tools/split_portraits.py` is superseded and refuses to run.
* Three conductors have no freely-licensed photograph (Kendlinger, Bauer-Theussl, and a Kurt Schmid whose identity is unresolved) and get a placeholder medallion: the gold ring around a quiet blue field, depicting nobody. Boskovsky — 25 of the 88 concerts, and the worst gap — is the seated violinist in a Wiener Oktett plate, identified by the author; the BnF names him in the title but not which of the eight men he is.
* `tools/fetch_conductor_portraits.py` (`survey` proposes, `build` renders) with the authored `portraits/sources.json` and the generated, committed `portraits/credits.json`. Selection is deliberately not automated: ranking a conductor's Commons category by licence and resolution returns a street sign for Karajan, a grave for Boskovsky, a letter for Mehta, Renée Fleming for Thielemann, and two sixteenth-century maps for Prêtre. A build warns when a crop is clamped to fit, which is how Karajan first shipped with his chin cut off.
* `prep_exhibit_metadata.py` attaches a recording's portrait from its conductor's name and `prep_exhibit_concerts.py` emits `conductorPortraits` into the sidecar, so the three `portrait` entries in `metadata-overrides.json` are gone — derived now, with an authored override still winning if one is ever wanted.
* Testing: 34.20 asserts every known conductor has a portrait resolved against the exhibit root and that a decided-unknown identity keeps its "?"; 45.8 asserts the credit tracks the selected year; 46.6 tolerates a portrait with no knowable date; 45.1 and 45.12 follow the sentence's new wording.

### 0.66.0 -- "Did you know?": the museum's authored text in both explorers, in the reader's own register
* Six New Year's Concerts (1945, 1959, 1968, 1982, 2005, 2021) and six conductors (Boskovsky, Karajan, Krauss, Kleiber, Krips, Dudamel) tell their story in whichever register the half is set to — Kids, Adults, or Scholars. It is simply there whenever the selected year or conductor has one: under the programme in the by-year card, under the conductor's own facts in the by-conductor one, with the year's hook as its eyebrow. Content, not a variant: no query parameter earns it, and the text is rendered verbatim, emphasis and all.
* The explorers' marks are down to the two that matter, and told apart by SHAPE rather than colour: a hairline along the foot means the exhibit can play this concert or conductor, a dot at the top right means it has a story. Two dots in two corners asked a visitor to remember which corner meant what. The per-item ◆/◇ saying which archive listed an encore, its legend, and the hairline for "the current piece was on this programme" are gone — which archive vouches for what is the museum's bookkeeping, and three signals over 84 cells was noise. Every item either archive lists is still shown, and `data-source` still records which.
* The "Did you know?" heading is a proper heading — sentence case at 1.05 rem in the accent, with the same dot the marked cells wear — and the block carries an accent rule down its side, as the card's one editorial voice among archive data.
* The way into the music is the loudest thing on a card: the Listen button is taller, bolder, and carries a ▶; the collection line beside it takes its own row rather than ellipsising to nothing.
* A fourth density step for the programme list. With the story sharing the card, three were not enough for 2005: its 22 items spilled a third column off the right edge, losing the Radetzky March on the one year whose story is that the Radetzky March was left out.
* The story is the one thing in the exhibit that may scroll, and it says so with a fade when it does — the programme keeps its place and only degrades its type, because a clipped list reads as a complete one while a cut paragraph does not. A marked grid cell or roster row says which years and conductors have a story.
* `content/dyk/` holds the source markdown, `tools/prep_exhibit_dyk.py` parses it into a committed `data/dyk.json` (`lh-exhibit-dyk/1`, `--report` and `--self-test`), and `concerts.js` gains `loadDyk`/`buildDyk` beside the sidecar's — same gate, so the shipped kiosk still fetches neither.
* `?dykImages=on|off` (study panel, Views): the two stories that refer to a photograph draw a placeholder frame at the picture's own shape, since both photographs are of unknown licence; off hides the frame and keeps the text.
* The attract band carries the House of Strauss mark, between the mdw marks and the funder's. It is the first raster among them — it arrived as a WebP with no vector — and masks correctly because its wordmark is a real alpha cut-out; swapping in a vector later needs the file and its ratio, nothing else.
* The band's tappable facts work at a single viewport, in any orientation: the mirrored requirement was only ever about telling two facing readers apart, and with one reader the single cluster's facts are attributable by construction. A one-viewport table no longer needs `?viewSwitch=1` to reach the explorers, and the fact that opened one stands its cue down there too.
* The audience switch no longer stands down behind an explorer: the explorers now carry text in the reader's register, so a change of register belongs inside them. The zoom control still does.
* Study panel: a pinned height, so the frame no longer jumps 273 px between tabs — the body scrolls instead, which three of the seven tabs needed anyway. 500 px wide, so the seven tabs sit on one row again; the configuration URL is no longer echoed above the buttons, where past 300 characters it took most of the panel's height to repeat what "Copy URL" does (that button now falls back to an off-screen textarea where the clipboard API is unavailable, as it is on plain http). The fit line says "commentary not on screen" instead of a red "0 px" when the commentary box is not being displayed at all — under `?sideSlot=annotations` it lives in the side panel, which is closed until a visitor opens it.
* Testing: 45.10–45.12 (the marks and the register, the story and the programme sharing one card, missing content), 46.13–46.14 (the roster's mark, the story under the conductor's facts, the placeholder figure, `dykImages=off` and the Views row), 46.15 (the facts tappable at a single viewport, both explorers, no warning); 45.1/46.1 extend the A/B fetch guard to `dyk.json`, 45.2/46.3 to the audience switch, 35.29 to the new row.

### 0.64.0 -- The attract loop as the room's idle case: one idle timer per screen, the band per screen, presence in the worker; the grant ring; the locked pulse
* One idle timer per screen, `attractAfterIdleMs`, counting touches only (staff preset 3 min; 0 = off, the shipped default): a screen untouched that long sweeps its own table and raises its band. While the other screen is in use it rests under the band, mirroring the room; once both screens are past the window the loop plays — carrying on from the playhead when music is on the speakers, from the top (the leader) when the room is silent. A touch on the other screen during a pass or the gap leaves this one resting, the music playing on. `attractDuringPlaybackMs` is removed (study panel, preset, soak); music stopping no longer restarts the count.
* The sweep is per screen: the worker's new `reset {viewports}` intent (`TurnMachine.resetViewports`) drops only that screen's holder, choices, cooldowns, and markers; a request waiting on a swept holder is granted.
* Presence in the room's worker (`ROOM_PROTOCOL` 2): a 5 s heartbeat, a window silent for 15 s is expired as if it had said bye — its speakers claim, pending request, and markers go with it, and the leader is recomputed among the live windows (fixes a crashed window's stale claim blocking the loop for good). The worker keeps the room's touch clock, idle verdict, pass count, and the gap; `activity` wakes an idle room at once, other facts broadcast at most once a second. A window connecting during the gap joins it from its welcome snapshot; the sessionStorage record is the fallback for a fresh worker. The channel path (room=off, or no SharedWorker) is unchanged behind one presence seam; `room.detach()` is a debug seam.
* The grant ring: while a request stands with a deadline (`turnGrantMs` > 0), the holder's prompt and the requester's wait carry a depleting ring driven from the machine's deadline, the same on both tables; the prompt is rebuilt only when the request changes, so its buttons stay put under a finger.
* The locked band's tap line pulses and its glyph ring quickens in the accent colour (CSS only; none under reduced motion).
* Testing: 47.22–47.25 (expiry and the survivor's pass, the gap and the resume from the worker across a real reload, the worker's idle verdict and the rest phase, the band per screen and the scoped sweep), 36.31 (the grant ring) and 36.27 extended (both windows' rings agree), 47.4 extended (the pulse); 47.8–47.11, 47.13, 47.15, and 35.25 rewritten for the one timer; 48.3 asserts arrow counts as deltas (a pre-existing Chromium flake); 47.2 boots with a wider window.

### 0.63.0 -- open-ended alignment: audio with no counterpart in the reference
* The align wizard's coarse DTW can run open-ended (`_dtw_f32(open_ends=True)`): the reference is consumed in full, but the path may enter and leave the target anywhere within a window, so applause, announcements, or tuning at the head or tail is skipped rather than stretched. The fine pass runs unchanged over the target slice the coarse path used, which keeps its band starting at column 0 as it requires. Asymmetric by design: free ends on both sides make this best-common-subsequence, whose degenerate answer is a confident fragment.
* The window is the detector's, and it is load-bearing: an unbounded free end prefers shorter paths, and measured on synthetic pairs with nothing extra in them it still cut 0.4-2.4 s off the head and up to 1.6 s off the tail. Bounded by `detect_music_span`, the same pairs lose nothing at either end while 27 s of applause is still found. The detector decides whether there is anything to skip, the DTW decides exactly where.
* The reference's own usable span is decided once per run by a chroma-peakiness detector (`detect_music_span`): head and tail only, and no trim beyond `MAX_TRIM_FRACTION`. Grids stay in the original reference file's seconds. The score pass uses the same span, so a reference that opens with applause no longer drags the score's first note to t=0.
* A window counts as music when `MUSIC_RUN_FRACTION` (0.25) of its frames are tonal, not when all of them are. Requiring every frame cut real music off the tails: over the twenty Fledermaus recordings at hq the total tail over-trim was 424 s (worst 60 s), against 16 s (worst 7 s) at a quarter. The reference suffered most — VPO-2010 came out as 5.0-493.4 s against tonal content running to about 528 s — and since the reference's span bounds every pair, those lost seconds propagated to all twenty. Mean trim only falls from 21.6 s to 18.7 s, so the applause is still found.
* `body.audio[<file>]` gains `alignedFrom` / `alignedTo` in that file's seconds when a pair aligned open-ended; `header.openEnds` lists what was trimmed and what failed the guard. A span whose implied tempo ratio leaves `MIN_SPAN_RATIO`..`MAX_SPAN_RATIO`, or that would discard more than half a recording, falls back to the pinned alignment and says so.
* Transferred grids are clamped to `[0, duration]`, which retires four long-standing negative heads (-0.04 to -0.55 s) produced by extrapolating past a dropped leading vertical run.
* Wizard: one plain-language checkbox under the file table, on by default, with a per-recording "Trim ends" column that follows it until clicked; after a run, a per-recording report of what had no counterpart, folded into a collapsible summary so a long list cannot push the Save and Listen buttons out of view.
* Listen view: a recording's unaligned head or tail is hatched over its waveform, so a trimmed head does not read as a mis-alignment.
* Testing: spec 44 (19), driving the worker's Python directly for the DTW, the detector, the guard, and the reference-slice arithmetic.

### 0.62.0 -- The room machine: the two screens of one PC share one turn machine, one set of speakers, and each other's markers
* `?room=shared` (study panel, Turns; the staff preset carries it): every window of the PC that is not on the speakers mirrors the audible one — the same recording, muted, in step — band or no band, so a take anywhere carries on from the moment the room is at, and the screen that loses the speakers fades out and follows instead of pausing. A live table keeps its own audience; only an idle screen takes the pass's. `?screen=` names each window's screen (room viewport ids 0–3 = screen × 2 + local index; the study panel's Defaults reset keeps it); `?screenOrder=ltr|rtl` says which side the neighbouring screen stands on.
* The turn state lives in a SharedWorker (`room-worker.js`) shared by the windows: the holder may be on either table, the request prompt appears on the holder's viewport wherever it is, the requester sees the wait, the other two viewports see nothing of the negotiation, and a take — tap, grant, or auto-grant — is executed on the window that owns the taking viewport. Hijack, attribution, and request generalise unchanged; a requester's window leaving the room withdraws its request. The worker also holds the speakers (the arbiter's ranking: a visitor over the loop). Without SharedWorker the screens' turns stay independent, with a warning; the mirror still runs.
* The turn prompt's buttons are an answer, not an arrival: pressing “Go ahead” on a muted window no longer fades that window in; the window whose take executes unmutes itself.
* Ghosts of every other viewport's marker, the hilt pointing at its source: 180° for the reader across the table as before, a down-diagonal toward the neighbouring screen for the reader on my side of it, an up-diagonal for the one opposite; dropping or tapping my glass onto any ghost adopts that moment. A screen that leaves the room takes its glass with it.
* The attract loop's leader is the lowest connected screen, and with the reload on the follower reloads later in the silence than the leader, so the worker never loses every window at once. The band shows no turn mark while the holder is on the other table.
* Fixed: the loop's sweep put the glass back on its hook but kept the anchored moment, so the next bare switch snapped to a marker nobody could see.
* `tools/exhibit_soak.mjs --room shared|off`: the soak runs the room machine by default, each window on its own screen.
* Testing: spec 36 grows a 36c block (36.23–36.30: one machine across two windows, the prompt on the holder's table and the grant executed on the requester's window, deny and cooldown, auto-grant, a leaving requester, the worker's arbiter, the fallback); 38.20–38.21 pin the ghost angles and the two-screen ghosts and adopt; 47.18–47.21 the universal mirror, the idle screen's audience, the sweep's marker, the leader and the staggered reloads; 35.25 the preset's room.

### 0.61.0 -- the legacy marker-drag "Fix alignment" mode removed
* The Drag Markers fieldset's "Fix alignment" mode is gone (ruling B4): the Gaussian warp of a recording's grid around a dragged marker, its Narrow/Medium/Wide range, Ctrl+drag across all recordings, the influence-zone hover, and the per-waveform correction overlay canvas. Its edits carried no anchors, undo snapshots, or provenance; alignment correction is fix mode's "Correct alignment…" chooser. "Enable dragging" now only moves markers; the `align-fix` undo entry and measure.js's Shift-suppression seam go with it.
* Testing: 8.6 and 27.3 (the removed mode) dropped; 8.1 pins the controls' absence.

### 0.60.0 -- Attract loop v2: the idle screen mirrors the room and a tap hands the speakers over; a second piece
* The idle screen (attract band up) plays what the room hears — the same recording, muted, in step with the audible screen — whether the loop or a visitor is playing; a touch on it fades that screen in and takes the speakers, and the other screen fades out and keeps mirroring instead of falling silent. When the loop's pass ends, both screens share the silence and, with the reload on, both reload in it. Needs `?arbiter=broadcast`, which the staff preset now carries.
* The audio arbiter's claims carry a kind: a visitor's claim always outranks the loop's, so the loop never takes the audio from a person; a screen whose sound stops on its own stops defending the speakers.
* A browser that blocks autoplay is detected: a recording asked to sound whose audio context does not start within a second is reported as refused, so the band shows “Tap to get started” instead of a silent table with a frozen clock.
* `tools/exhibit_soak.mjs`: the one-hour soak of the loop (plan §7.4) — headless Chromium, the staff preset, a memory sample per minute over CDP, one or two screens; never part of the test suite.
* `tools/prep_exhibit_data.py --piece kaiserwalzer`: a second payload from the Kaiser-Walzer alignment (provisional: a fast-preset alignment, no annotations, ten proposed recordings, audio under `audio/kaiserwalzer/`); `?piece=kaiserwalzer` shows “Kaiser-Walzer, op. 437” on the band, and `attractPieces=fledermaus,kaiserwalzer` cycles the two in the silence.
* Testing: spec 47 grows to 17 (the mirror and the hand-off, the shared silence, no pass over an audible table, the refused context, the second piece); 36.22 pins the claim ranking; 35.25 the preset's arbiter.

### 0.59.0 -- Fix mode increment 5: audio-to-audio correction, the chooser entry; the wizard's inert onset-weight parameter removed
* Audio-to-audio correction: a recording other than the reference opens the same score pane with that recording's waveform and lanes on the strip, every onset projected through the composed map (score → reference → recording) into its timeline, and the audition's left ear its audio, right ear the score synth through the composed map. Dragging, approving, nudging, and "Move to nearest onset" lay (reference time ↔ recording time) anchors; the recording's grid is refilled in place between neighbouring anchors by the worker (`fix_target_begin`, `fix_target_realign`: guided-band DTW on the two recordings' chroma, the grid's current values as the band's centre, linear when too short). Undo is a snapshot of the grid slices and names the recording. Anchors persist under `header.corrections.audio[recording]`, keyed by reference time so they survive later score↔reference edits and regeneration, with the grid's length and duration as their base; an anchor whose onset has since moved draws on its own stem. Gaps are a reference-timeline label and stand down in this mode. Leaving the session redraws the recording's grid, markers, and tempo curve in the main view.
* The entry: one nav button, "Correct alignment…", opens a chooser — step 1 the score against the reference recording, step 2 the other recordings with their anchor counts, locked until step 1 has been opened this load, or the file already carries score↔reference corrections, or the user skips it. The per-row buttons are gone.
* The align wizard's "Onset emphasis" parameter is removed: it scaled each chroma frame by a scalar and re-normalised the frame, which cancelled exactly, so it never changed an alignment (measured: features and costs differ by less than 1e-6 between weight 2 and weight 0; the score alignment's output is bit-identical without it). Alignments stamped with `onsetWeight` still load; the key is ignored.
* `tools/prep_exhibit_data.py`: `source.corrections.audio` lists the recordings carrying audio-to-audio anchors with their counts; a hand-placed override on such a recording is warned about (`override-on-corrected-grid`); the docstring records that audio-to-audio corrections move region times on the wall.
* Testing: spec 41 grows to 17 (the target-anchor model; the two-tempo audio-to-audio refill against a closed-form truth, error paths, lanes on the target), spec 42 to 33 (the chooser, its lock), spec 43 to 43 (audio-mode entry with projected ticks, the drag commit with in-place refill and bit-exact undo, approve and resume across sessions, the linear fallback).


### 0.58.0 -- more salient active strip, switches shown to the side that did not make them; the attract loop on demand
* `?activeStrip=` (study panel, Layout): how the currently active strip is advertised as active. `surface` is the shipped look; `edge` adds an accent line along its top, `glow` an accent ring and soft halo round it, `bars` a small three-bar glyph after the caption that moves while the music plays.
* `?switchCue=arrow` (Turns tab; staff preset on): a switch of the audible recording, or a jump of more than a second within it, that a viewport did not make itself — the other side's take, or the attract loop's — is drawn on that viewport as a pumpkin-orange arrow from the position that was playing to the one now playing (a loop between rows, an arch within one), then gone. The taker's own viewport gets nothing. `turns.js` records the last take for the attribution.
* Study panel: a “Start the attract loop now” button on the Attract tab for demonstrations; taps on the panel no longer count as a visitor's, so the panel can stay open while the loop runs.
* Testing: spec 48 (the variants, the cue's attribution, the demo button); 35.25 pins the preset's cue.

### 0.56.0 -- The attract loop: an idle table tidies itself and plays the piece through, under the station's band
* `?attractAfterIdleMs=` (study panel, new Attract tab; 0 = off, the shipped default; the staff preset carries 90 s): when every viewport of the room has gone untouched for that long with nothing playing, the table sweeps itself (explorers closed, text and pins cleared, glasses to their hooks, zoom and audience reset, nobody holding the clock), raises the attract band, and plays the piece from the beginning by itself, switching to the recording each annotation targets at that annotation's moment. Between passes it falls silent for `attractGapMs` (25 s) and, with `attractReload` on, reloads itself in the middle of the silence and resumes; `attractAudience` cycles the three audiences pass by pass or holds one; `attractPieces` will cycle the pieces once there are several. A second timer, `attractDuringPlaybackMs` (staff preset 3 min), takes over a playing, untouched table from the current playhead instead of restarting it.
* The attract band: drawn over the middle band, one copy per reader turned to face them, with the station's title, a sentence of intent, the mdw, IWK, and FWF logos (`attractLogos` picks the language), the funder's line, and “tap to start” beside a tapping glyph, each copy in its own reader's language (`?languages=`, now on the study panel's Layout tab). Its wavy edges are cut from the band's own colour, the parchment theme's saddle leather with paper text, and it throws a shadow onto the interface. A touch on any screen lowers that screen's band at once and ends the loop's scheduling, never the music: the visitor walks into a live, playing table.
* The room: the two screens agree on idleness over a channel of their own; only the lowest peer plays, the other raises its band and rests. Playback the browser refuses (no activation yet) leaves the band up with the tap line emphasised until the first touch.
* `turns.reset()` for the sweep. The band has German for its eyebrow, intro, and funder's line; the title stays English by design.
* Testing: spec 47 (the default off; idle start with the sweep; the switch at the first annotation; interruption into a live table and re-arming; refused playback; the silence with and without the reload; two screens, one leader; a held audience; the takeover during playback; the idle timer waiting while music plays). 35.10 counts seven tabs, 35.25 pins the preset's 90 s.

### 0.55.0 -- Fix mode increment 4: unscored-audio gaps, the main view recomputes at exit, corrections provenance in the exhibit payload
* Unscored-audio gaps: `G` (or the Gap button in the Edits fieldset) labels the audio between the selected onset and the next as unscored — applause, a pause, an unwritten repeat — and `G` on either endpoint removes the label. Laying a gap moves no onset: the two endpoints take the events' current times, and only the last note before the gap has its tail clamped to its notated length at the local tempo, so it no longer rings across the gap in the right ear. Each is one undo step.
* A gap endpoint stays a gap endpoint: dragging it, approving it, or moving it to the nearest onset moves that boundary and keeps the label. The outer flank realigns as for any anchor; the gap span itself is never refilled, and the last note keeps its length.
* On the strip, a gap is a hatched band across the lanes between its two ticks, labelled "unscored" when wide enough; the endpoint ticks wear a bracket facing the gap in place of the anchor square. Gaps persist in `header.corrections` beside the anchors, and a saved file resumes them.
* The tempo curve breaks at a gap instead of plunging: the interval that crosses the unscored span is dropped, smoothing does not reach across the break, and nothing is drawn across it.
* Leaving fix mode recomputes the main view's score-synth alignment grid from the corrected tables, once, when anything changed in the session; an undo, redo, or Revert that lands while no session is open recomputes it too. Until now the synth row went stale after a correcting session.
* `tools/prep_exhibit_data.py` copies the HQ alignment's correction record — anchor and gap counts, the base they were laid on — into the payload's `source.corrections`, logs it, and documents the flow from a corrected save to a re-run payload. A score↔ref correction changes `body.score` only; the region times re-derive through the audio-to-audio grids, which such corrections never touch.
* `tools/make_standins.mjs` renders a labelled gap as inserted silence: the span between the two onsets keeps the local tempo (the median of its neighbours') and the surplus becomes extra ticks before the resume onset, every later event shifted with it; a note held across the boundary ends where the silence starts; verification holds the shifted file to the same ideal times. Per recording, since the surplus is each recording's own. Unlabelled, the tool stretches the quarter as before, and `--no-gap-silence` restores that for comparison. The manifest and the per-recording line report each gap's span, local tempo, and silence ticks.
* The audition's synth ear is level-matched to the recording: its typical level (the median frame RMS over non-silent frames) is set to 0.7 of the recording's, never past the peak clamp, instead of being normalised to a 0.9 peak, which put a sawtooth some 10 dB above the recording at every slider position. The console reports both levels and the gain at arming.
* The Correction region's fieldsets keep their natural height in a short window: the region scrolls as one instead of five fieldset bodies scrolling on their own, rows of small controls wrap instead of overflowing sideways, the snap target's two radios stay on one line, and the magnet is an icon-sized button rather than a full-width one. The exit has left the nav: it is a round × at the score pane's top-right corner, its tooltip saying that it closes the correction screen and returns to the listening mode; Escape still does the same.
* Resizing polish: dragging the strip or a lane handle no longer blanks the screen under a "Re-fitting the score" overlay. With one system per page the pane's height never changes the page model, so a strip or lane drag re-fits the page by CSS and re-measures the connectors, and re-entry after a resized strip still rides the prewarm. Only a width change relayouts, now under a small corner spinner with the stale page kept visible and dimmed. During a drag the waveform is scaled live with its lane; the proper WaveSurfer rebuild lands on release.
* Testing: spec 41 grows to 14 (an endpoint re-pinned as gap moves the boundary), spec 42 to 31 (the drag re-fit without a relayout, the live waveform scale, the corner spinner on a pane resize), spec 43 to 38 (laying, removing, undo and redo of a gap with the band drawn; endpoint drags, approve, and S keeping the gap; the exit recompute and the out-of-session undo; the tempo break). All verified red first.

### 0.54.3 -- The 2024–2026 New Year's Concerts, authored for verification
* `concerts-overrides.json` carries the 2024, 2025, and 2026 concerts (conductor, date, programme with the encores marked) transcribed from the orchestra's own programme pages, URL-cited, as unverified entries: the kiosk shows those years empty until a person has checked each against the printed programme and set `verified: true`. Two spellings the sources disagree on are noted in the entries.
* A whole authored programme is written in the archives' own shape, one `{credit, title}` per item (`encore: true` where the source marks one); composer ids and opus numbers are derived exactly as for an archive entry, the items are stamped `source: "override"`, and the pieces the exhibit can play are re-detected. The by-year card gives such a programme no per-item archive mark; its source is the concert's.
* Testing: the tool's `--self-test` covers the authored programme; specs 45 and 46 re-run.

### 0.54.2 -- Request policy: a cooldown after "Not yet"
* Under `?turnPolicy=request`, `?turnDenyCooldownMs=` (study panel, Turns: 0, 5, 10, or 20 s; 0 is the shipped behaviour) makes a denied side wait before a tap of theirs is put to the listener again. Meanwhile a repeated tap only shows the requester "The other side is still listening." and prompts nobody, so a denial cannot be spammed. The holder's implicit denial, tapping their own strips while a request stands, counts as a denial too; the cooldown ends early if the denied side gets the clock some other way.
* Testing: 36.20 pins the cooldown (no prompt, the notice, the choice still marked, the prompt back once the period is over), 36.21 that the default re-prompts at once.

### 0.54.1 -- Staff preset on parchment; the shimmer rests between passes; taps on the band's facts acknowledged
* The staff debug preset (Defaults) sets the parchment theme.
* Shimmer cue: the light round the portrait's rim now travels 220° and rests, in step with the sheen on the name and the year, instead of circling without pause; both run on a 6 s rhythm (the sheen was on 5 s). On a half whose explorer is open, the fact that opened it stands its shimmer down: the year beside the by-year explorer, the name and portrait beside the by-conductor explorer.
* A tap on a working band fact (year, conductor's name, portrait) is acknowledged at once, whatever the cue: a hairline frame blooms round the fact and fades over 400 ms while the fact dips a hair, like a key going down. A fact the series cannot follow is not a button and stays still. Reduced motion shows the frame without movement.
* Testing: 35.25 pins the parchment preset; 46.11 pins the acknowledgement's class, frame, and clearance on the plain and shimmer cues; 46.12 the shimmer standing down for the open explorer, on that reader's copy only.

### 0.54.0 -- Programme rulings per item; the eight contradictions seeded for the book
* `concerts-overrides.json` rules on single programme items: `items`, keyed by the report's item number, with `take` naming the archive the arbiter agrees with (or `credit`, `title`, `opus` setting the reading outright, derived as an archive's own entry would be). The disagreement stays on the item as `alt`, the ruling sits beside it, and the report moves ruled rows to their own table. One corrected composer no longer means retyping the whole programme.
* The eight contradictions of the 2026-09-02 reconciliation report are seeded in the overrides as unverified proposals, each with a stated prior and confidence; none is applied until a person checks the book and sets `verified: true` with the page. `--self-test` covers the item rulings, the unverified gate, and a ruling that names no `alt`.
* The staff debug preset (the study panel's Defaults button) carries `bandTap: shimmer` on its mirrored band, so the staff reach the explorers, and the disclosure sentence at their foot, through the tappable facts.
* Study panel: a Views tab — which explorer each half starts in (one row per viewport, writing that slot of `?views=`), and the toolbar view switch, moved there from Layout; the explorers' styling knobs will live on the same tab. Spec 35 counts six tabs, and 35.29 drives the new one.


### 0.53.0 -- Fix mode: score zoom-and-scroll, one peak per mark, spectrogram scales and labels
* The score pane zooms: fit the page (as before), fill the width, or a percentage of the fit, chosen in the Score fieldset or stepped with `+` and `-`. A page narrower than the pane is centred; a wider one scrolls, the connectors follow the scroll, and the selected onset is scrolled into view, during playback too. Sticky; the Verovio layout and the prewarm fit are untouched.
* The Correction region's controls sit in collapsible fieldsets like the listening interface's: Score, Playback, Snap to onsets, Lanes, and Edits.
* While a realign runs, the alignment ticks pulse, the strip's cursor says so, the magnet button stands down, and during `S` the status chip counts "Moving k of n". While the spectrogram is recomputed after a setting change, the lane dims under a spinning badge.
* "Move to nearest onset" no longer lets one detected onset attract several marks: a peak claimed by an anchor is nobody else's target (drag magnet and `S` alike), and on several marks the peaks are assigned in score order, each used once, with two moved marks never landing closer than half their score-implied interval at the local tempo (the median inter-onset rate of the surrounding events). A mark that loses its peak is left to the realign of its neighbour's segment, and the announcement says how many were.
* The spectrogram's frequency scale is selectable, mel, log, or linear, and Hz labels can be drawn on its left edge.
* The snap target ("detected" / "perceived") is a pair of radio buttons in the listening interface's shape; the drag magnet's switch is labelled "Magnet on drag"; "Move to nearest onset" is a lightning-and-magnet icon at the end of that row, its wording in the tooltip.
* Testing: spec 41 grows to 13 (the three filterbanks), spec 42 to 30 (zoom, scale and labels), spec 43 to 34 (one peak per mark, the dispersal, the claimed-peak repulsion). All verified red first. The Firefox test profiles' disk and media caches are capped; they grew to 660 MB each and, left behind by interrupted runs, filled a disk. The runner takes a machine-wide lock, so a second suite in another checkout waits for the first instead of flaking both (`E2E_NO_LOCK=1` bypasses it).

### 0.52.0 -- The band is the interface: tap a fact to explore it; the by-conductor explorer
* On the mirrored band (`?bandOrientation=mirrored`), `?bandTap=<cue>` makes the facts the way into the explorers: tap the year and the tapping reader's half opens the by-year explorer at that concert; tap the conductor's name or portrait and it opens the by-conductor explorer with them. Each reader's copy opens their own half; the clock is untouched (plan §11(f)). Off by default; the value is the wordless cue the tappable facts wear, for the user testing to compare: `plain` (none), `chip`, `underline`, `glyph`, `shimmer`.
* Any other band orientation resolves `bandTap` to off with a warning, since only mirrored copies can attribute a tap to a reader. The toolbar switch (`?viewSwitch=1`) stays as the debug and fallback entry, now with a third position.
* A fact is tappable only where the series can follow it: the year when the audible recording is that year's New Year's Concert, the conductor when the series knows them. Anything else stays a plain fact.
* New by-conductor explorer (`views=conductors`): every conductor of the series in order of first concert, with their years and a count; the card shows the portrait large where the exhibit has one (the AI mark is in the asset, nothing is added), the years with the by-year grid's marks, the archives' role literal, and one Listen button per recording of the current piece from their concerts. The disclosure sentence is at its foot.
* Every explorer overlay carries a close control — the way back lives inside the overlay.
* `turns.js` states the attribution rule (`bandTapViewport`): the shared play control is exempt in every orientation; a fact tap on the mirrored band is the tapping reader's and never takes a turn.
* Study panel: “Tappable facts” on the Band tab.
* Testing: spec 46 (10 tests: the A/B rule, the entry from both copies, the close control, attribution without a turn, facts that lead nowhere, the roster and card, Listen, the kiosk fit, the missing sidecar, the five cues); 45.2 counts three switch positions.

### 0.51.0 -- Fix mode: faster arming, a configurable and resizable lane stack, and "Move to nearest onset"
* The correction engine arms in about a third of the time: the Python runtime is warmed at load-idle under `?fixMode` and at entry while the audio decodes, and scipy is no longer loaded (its three linear interpolations and one running maximum are numpy now, checked equal to the scipy originals). Measured on the fixture: 5.9 s → 2.0 s to "Ready to correct"; the console now prints where the arming seconds went.
* The spectrogram is configurable from the Correction region: FFT size, window type, overlap, and mel bands, sticky across sessions, re-requested from the engine on change while the onset curve and its peaks stay.
* The lane stack is resizable: drag the gap under the score to trade height between score and lanes, drag the boundary between two lanes to trade between them, double-click either to reset. Both sticky; the score re-fits at the end of a drag, and the prewarm fit follows.
* "Move to nearest onset" (nav button, or `S`): moves the selected onset, or several, to the nearest detected onset within 250 ms, laying anchors in order and realigning; several moves are one undo step and one replay, and the outcome is announced, including how many had no onset in range or were blocked by a neighbouring anchor.
* Several onsets are selected by dragging across empty strip (a marquee), Shift+clicking ticks, or `A` for the whole page; `Escape` clears the selection first. Members wear their cap in outline.
* The snap target can be the perceived attack instead of the detected onset, for the drag magnet and for `S` alike: the moment the energy envelope's rise passes 6 dB below its crest, which lags the flux peak on a slow attack and sits on it for a sharp one.
* Testing: spec 41 grows to 12 (perceived attacks on slow synthetic attacks, the scipy-free interpolation checked against scipy, no scipy import), spec 42 to 28 (configuration, resizing, the runtime warm-up and arming trail), spec 43 to 33 (multi-selection, the batch command and its single undo, the perceived-attack target). All verified red first.

### 0.50.0 -- The by-year explorer: every New Year's Concert, on one half of the table
* First non-comparative view (plan §11): `?viewSwitch=1` puts a Listen / Year by year switch on each viewport's toolbar, and `?views=years,listen` starts a half in the explorer. The explorer draws over that half's strips and commentary while the other half keeps listening; nothing reloads, the band and the clock are untouched. Off by default, and the default kiosk fetches neither the view nor its data.
* The explorer: a decade grid with one cell per year from the founding concert of 31 December 1939 to the present, gaps shown as gaps, and a card per concert — date, conductor (portrait where the exhibit has one), the programme in two columns, what the project's collection holds, and one button that switches the transport to that concert's recording of the current piece through the turn machine.
* New offline tool `tools/prep_exhibit_concerts.py` writes `data/concerts.json` (schema `lh-exhibit-concerts/1`) from the two programme archives scraped in 2022 (Wiener Philharmoniker and Musikverein), reconciled year by year: conductors agree everywhere, programmes are paired by opus and composer, then title, then slot; the union is kept with each item stamped by its source, and the eight genuine contradictions are reported, shown with the orchestra's reading and the other kept as `alt`, never chosen silently. Library records join from both graph dumps (New Year's Concert releases only); `concerts-overrides.json` takes page-cited rulings and post-2023 concerts, applied only when marked verified. `--report` writes the reconciliation report.
* The one plain sentence explaining the AI mark on the portraits (plan §5.5, §11(d)) ships at the foot of the explorer. It is reachable only where the switch is configured, so the December kiosk URL must carry it.
* Programme lists fit their card by stepping down through two denser type sizes instead of spilling a clipped third column; spec 45 measures the longest programme at the iPad geometry.
* Spec 35.17 polls for the band's two time readouts advancing in step rather than for an exact second, which a loaded machine could skip.

### 0.49.0 -- Fix mode v2 lanes: spectrogram, onset curve, snap-to-onset
* The correction strip is a lane stack: beneath the reference waveform sit a mel spectrogram and the recording's onset-strength curve, all three at the waveform's zoom and scroll, with the playhead's gutter beneath them. The alignment ticks cross every lane.
* Detected onsets hang from the onset lane's top as marks, and a dragged tick snaps to the nearest one within 8 px; holding Alt while dragging places it freely, and a "Snap to onsets" checkbox in the Correction region is the sticky switch. Keyboard nudges never snap.
* "Spectrogram" and "Onset curve" checkboxes switch the lanes (sticky across sessions); the strip grows to hold them and the score pane re-fits, still above three times the strip's height.
* The correction engine computes both lanes and picks the onset peaks after it has armed (`fix_lanes`), so arming time is unchanged; until they arrive the lanes say they are computing. Peaks are picked from the onset curve at 23 ms resolution with a dynamics-aware threshold and a sub-frame parabolic refinement; on the synthetic ladder every peak lands within 9 ms of the analytic onset.
* Testing: spec 41 grows to 11 (the lanes' numerics and peak-picking against closed-form onsets), spec 42 to 25 (the lane stack, its toggles and the prewarm fit; the lanes painting from the engine), spec 43 to 31 (snap, Alt bypass, the sticky switch). All verified red first; 43.30 now measures the ticks against the lane stack's bottom.


### 0.48.1 -- The test harness follows APP_BASE_URL everywhere
* Every URL the e2e harness builds now derives from `APP_BASE_URL` (six files hardcoded `localhost:5001`), and the auto-started Flask listens on that URL's port, so a second checkout can run the suite on its own port beside a main checkout that owns :5001.
* The debug-only fixture route rewrites the fixtures' `localhost:5001` origin to the requesting origin, and the file-picker helpers do the same in memory, so a tree under test never fetches its MEI from another tree's server.
* `.gitignore`: `node_modules` and `ExhibitAnnots` lose their trailing slash, so a worktree may satisfy them with symlinks to the main checkout's copies (as the exhibit audio already could).

### 0.48.0 -- The Gen-AI portraits are marked as AI-generated
* Every conductor portrait carries a small gold bubble with a four-point spark, straddling the medallion's rim at the upper right. It is burned into the image, so the band, the strap, and any surface added later all show it.
* The portraits also carry the IPTC `DigitalSourceType` of `trainedAlgorithmicMedia` in their XMP, so the claim survives the file leaving the exhibit.
* Portrait assets become WebP with an alpha channel; the nine JPEGs are replaced.
* The band's portrait grows 72 → 80 px and the strap's portrait discs 30 → 35 px, so the visible medallion stays the size it was; the strap's portrait medallions still line up with the paper discs beside them.
* `tools/split_portraits.py` draws the mark at split time and refuses to write one that would land inside the portrait or outside the surfaces' circular clip.
* Still open: one sentence on the about page explaining the mark. Until it ships, the §5.5 labelling obligation is only half met.

### 0.47.0 -- Chanda's demo feedback: the per-recording notes appear, the band says whose turn it is
* The annotator's per-recording notes are rendered for the first time. 31 of the 61 targets in the shown set carry one and no code path read any of them; the note for the audible recording now appears below the shared description, headed by that recording's strip caption.
* Strips the shown annotation has a note for carry a dot while it paints, so which of the ten were commented on is visible at a glance. `?targetNotes=off` is the comparator.
* New band orientation `?bandOrientation=flip`: one cluster, turned to face whichever side last took the clock. Same height as upright, so it costs the commentary panel nothing; the play control and time readouts stay out of the rotation.
* The flip changes over as a cross-fade — the cluster dips almost out, turns while it is faint, and settles. `?bandFlipMotion=spin` keeps the animated rotation for comparison; reduced-motion gets neither.
* The band marks the side whose tap the clock is answering (`?turnIndicator=edge|wash|off`), in every orientation. Under the request policy it means that side may play back; under the others, that side chose what you are hearing.
* A single viewport keeps the middle band, at the top of the screen. It had none, taking the discographic identity and the exhibit's only play/pause and time readout with it.
* `?groupIndicator=wide|tint` makes the grouping edge more prominent. When a grouping paints is unchanged: it still needs the annotation to have something authored to say about its groups.
* The first Gen-AI conductor portraits: Karajan (1987), Kleiber (1989), and Barenboim (2022) appear in the middle band and on the strap medallions. Recordings without one keep their initials.
* New `tools/split_portraits.py` cuts a contact sheet into one medallion per sitter, finding each by its gold ring and cutting cells on the sheet's own rules.
* Portrait URLs resolve against the exhibit root rather than the current document, like the audio paths.
* Study panel: strip height offers 38 and recordings offers 10 (neither was selectable, so the shipped exhibit could not be restored from the panel); a footer line reports how much of the commentary is visible at the current geometry; the Defaults preset moves to the request policy, direct taps, and the listening marker.
* Testing: specs 34 to 37 gain one test each and spec 35 gains two (the single-viewport band, the grouping salience, the turn mark, flip, the per-recording note and its off switch, the portraits). All verified red first.

### 0.46.0 -- Chanda's annotation feedback; the exhibit shows ten recordings
* The exhibit's shown set rises from eight recordings to ten: `VPO-2002` (the pivot of "D or E?") and `VPO-1951-1954` join it.
* Strip height drops 48 → 38 px. At ten strips and 48 px the annotation panel loses 100 px and the description text disappears entirely; 38 px leaves the panel exactly the height eight strips left it.
* The authored annotation text is applied as answered: 24 spelling and grammar fixes, "chance" not "change", the recut *Oboe Solos* closing sentence, Eulenburg, Peters, Baumgärtel 1900, "the slowest in this section", Strauss and Joseph throughout.
* Six one-word "E6" notes become sentences; the Warren recording gains its *Lonely Bell* note; `VPO-1987` gains a note in all three Expert annotations.
* Group names: "VPO" → "Vienna Philharmonic Orchestra", "New Group" → "Other Orchestras", and "Ungrouped" is gone from every annotation (its Expert members move into the VPO group).
* The zero-length first region in *Clapping Detective* is deleted at source.
* The Warren identity note now explains what a Scholz production is; the Berky article is recorded as its source.
* `VPO-1951-1954`'s identity is hand-authored from the liner notes (Clemens Krauss, Wiener Philharmoniker, recorded 16 September 1950) — the RDF has no usable record for it. `VPO-2002`'s conductor is pinned to "Seiji Ozawa"; MusicBrainz's artist entity carries 小澤征爾.
* The strap medallion omits the apostrophe-year when the year is not a plain four digits, rather than printing the last two characters of a range.
* New `tools/annots_text.py`: splits the authored ~20 KB out of each 19 MB annotation set so the text is version-controlled, and splices it back over a fresh export.
* Prep warns when a curated recording's note is too short to be a sentence.
* Testing: spec 34's counts derive from the payload's own order, with the set size pinned in one assertion.

### 0.45.0 -- The correction controls move into the left nav
* The correction screen's controls now live in a "Correction" nav region; the Controls and Waveforms regions stand down while it is open, and the header strip over the score is gone (the score and strip get its height).
* Undo, Redo, Revert alignment edits, and Save data join that region for the session and return to Controls on exit.
* The main transport drives the correction screen: play/pause is the audition, the seek buttons step onsets, the skip buttons turn pages, and the marker button places a session mark. Tooltips and the two skip glyphs change with it.
* Page only and Replay off are checkboxes; the speed and balance sliders gain emoji end-labels.
* Fixed: the correction status chip was unreadable on the dark themes (dark green or dark red on a dark background).
* Fixed: the marker button's tooltip dropped its "(M)" hint after the first marker refresh.
* Testing: spec 42 grows to 23 (the nav consolidation, the transport takeover and its restoration at exit). Both verified red first.

### 0.44.1 -- bugfix
* Ensure waveform zooms to score excerpt on initial load (was showing full recording)
* Testing: spec 42 grows to 21 (the strip's rendered zoom and scroll on first entry, and page 1 identical on the way back). 

### 0.44.0 -- The fix-mode playhead becomes a bracket
* The correction strip's playhead is now two filled arrowheads bracketing the position — one just inside the strip's top edge, one in a gutter beneath the waveform — with no line drawn across the waveform, which was the alignment ticks' own shape.
* The selected tick's cap is a bar rather than a filled triangle; ticks, anchor glyphs, and drag ghosts stop at the waveform's bottom edge so the gutter is the playhead's alone.
* The annotation ribbon and its pencil tab are hidden while the correction screen is open; the ribbon had been covering the strip's lower 40 px, anchor glyphs included.
* Testing: spec 42 grows to 20 and spec 43 to 30 (the annotation chrome standing down, the bracket's painted geometry). Both verified red first.

### 0.43.0 -- Fix-mode round 3, second half: a bounded replay, a suppressible one, and a strip that says when it is live
* The auto-replay after a fix now starts at most 2 s before the fix itself, instead of half a second before the previous anchor — the top of the recording when there is none.
* A "Replay off" header toggle suppresses the automatic replay; the commit still happens, and `R` replays the last fix on demand. Sticky across fix sessions, like Page only.
* Until the correction engine arms, the strip's ticks dim, its cursor becomes a waiting cursor, and a drag or nudge that cannot land says why at the pointer instead of failing silently.
* The arming chip counts its phases ("Step 1/4: reference audio…" through "Ready to correct"), with the untruncated message in its tooltip.
* Testing: spec 43 grows to 29 (the replay ceiling, suppression plus R, the not-yet-live strip).

### 0.42.1 -- Sustained notes keep their length across a fix; audition diagnostics
* Fixed: an offset running past its segment's right edge was either clipped onto the next anchor or left stale, so a sustained note dragged beside an anchor collapsed into the gap it was dropped into — a ~20 ms blip at close spacing. Such offsets now continue at the segment's own average rate, capped by the recording; onsets still clip into the segment.
* Corrections saved before this fix, where the dragged note OR its left neighbour sustains past the next anchor, carry a truncated or stale offset — discard and redo them.
* Each commit now logs its own account to the console: the anchored note's onset, offset, and duration before → after, the peak rendered into the synth ear, the realign/linear/degenerate counts, the re-render window, and the previous anchor's note. A second line reports the stretch worklet's own copy — what playback reads — and warns when it disagrees with the buffer.
* A commit-time canary counts any event left with ref_offset ≤ ref_onset and warns; exposed as `lastCommit.degenerate`. The audition's re-render window now extends to the furthest offset a commit wrote.
* The audition renders a minimum SOUNDING length of 70 ms per note, bounded by the gap to the next onset, with an envelope that fits whatever length a note has. Renderer only: ref_offset is never touched by it.
* Testing: spec 41 grows to 10 and spec 43 to 26 (the worker's offset rule against a held-note ladder, a sustained note dragged beside an anchor, a collapsed note still sounding). All three verified red first.

### 0.42.0 -- Fix-mode feedback round 2: the loop refined from real hand-correction use
* Keyboard nudges commit on FULL RELEASE — the keyup that leaves no nudge key down, the keyboard twin of the mouse drag's mouseup — instead of after a 600 ms quiet period (which cut in mid-adjustment). Hold Shift to keep accumulating; Enter/Escape and other gestures behave as before; a window blur commits a floating nudge rather than abandoning it.
* Page-only playback: a "Page only" header toggle pauses the audition at the current page's boundary instead of turning the page; pressing play from outside the page snaps to its first onset − 0.5 s, so play repeats the page. A commit's auto-replay and mark jumps still cross pages deliberately (their pass expires at the target). Off by default, sticky across fix sessions.
* Fixed, a data bug: a drag beside an existing anchor left the dragged event's own OFFSET stale — interior-empty flanking segments were skipped before the offset remap, and the too-short linear fallback returned none — so a rightward drag could leave offset ≤ onset and the synth rendered the note as a ~20 ms blip (the "first-note stutter"). Interior-empty and too-short segments now remap the left-boundary anchor's offset proportionally, clipped into the span (the worker's own discipline). Corrections SAVED with such a drag before this fix carry the stale offset — discard and redo them.
* Marks: N / Shift+N now ACTIVATE the mark they jump to (drawn larger, in close-listening's active-marker colour); Delete or Backspace removes the active mark; Escape deactivates first, and only a bare Escape exits. M's ±0.35 s toggle is unchanged — its hit test could never reach a jumped-to mark across the 0.5 s preroll, which is why removal felt impossible.
* Playback speed with pitch preserved: a granular (WSOLA) time-stretch worklet replaces the plain buffer source; a 50–100% header slider plus a % button that is both the readout and the one-click reset, lit whenever speed ≠ 100%. Both ears share one grain schedule so inter-ear flams never skew, and at 100% the grains tile exactly (full speed stays bit-faithful). Per-session on purpose; costs a second in-worklet stereo copy (~doubles audition memory).
* The fix header keeps ONE stable line (controls no longer wrap when the chip text lengthens): a wrapped header changed the score pane height and silently broke the prewarm's layout reuse at re-entry.
* Testing: spec 43 grows to 24 (43.19/43.20 rewritten for keyup-commit, 43.21 page-only clamp + snap-back, 43.22 the offset follows a drag beside an anchor, 43.23 the active-mark lifecycle, 43.24 the worklet's half-speed head advance + reset); the `setNudgeCommitMs` test seam is gone.

### 0.41.0 -- Alignment correction, increment 3: the interaction loop
* L/R audition playback: one sample-locked stereo buffer — left ear the reference recording, right ear the score synth rendered through the LIVE corrected map (every MIDI note plays from its event's ref_onset to its ref_offset; §13 ruling 2's construction, in-app). Play/pause via the header button or Space; a header slider trims the ear balance in real time; only the changed span re-renders after a fix. The score highlight is bright orange (mei-friend's #ffa500) so it stands apart from the dark-red connector.
* The orientation loop: selection follows the sounding onset during playback (pages turn with it; notes brighten while they actually sound, on at onset and off at offset via the corrected map), and selecting an onset (click, tick, ◀/▶, arrow keys) seeks the audition just before it.
* Dragging a strip tick lays a HARD ANCHOR: auto-realign of the flanking segments on release (worker `fix_realign` on cached features, stored params), then auto-replay from just before the previous anchor. Enter APPROVEs the selected onset as a zero-drag anchor; drags clamp inside neighbouring anchors (and inside the piece corners). A segment squeezed too short for DTW between close anchors falls back to a LINEAR interior fill instead of failing the gesture, and a failed realign rolls the fix back wholesale without latching editing off — both from the first real-corpus run, where accumulating anchors eventually shrank a segment below two analysis frames and the error chip then silently disabled dragging.
* Keyboard fixing: Shift+←/→ nudges the selected onset's alignment point coarsely (100 ms) and Shift+Alt+←/→ finely (20 ms) — the app's existing marker-nudge convention; nudges accumulate on the strip (ghost + delta readout, exactly like a drag) and commit as ONE anchor (one realign, one replay, one undo entry) after a short pause; Enter commits a floating nudge immediately, Escape drops it (a bare Escape still exits). Bare Alt+arrows and Ctrl/Cmd combinations stay with the browser and OS (history navigation, Mission Control) by design.
* Session MARKS on the audio timeline (M lays/lifts, N / Shift+N skip through them with wrap) — QA flags that survive refills, deliberately neither persisted nor undoable.
* Global undo: `fix-anchor` snapshot entries on listen.js's unified stack (before/after values stored — undo and redo never need the worker); a hop with fix mode closed announces itself ("Undid alignment correction near bar N") instead of changing data silently. Revert-all now also restores the as-loaded ref tables and correction record.
* `header.corrections` written on every commit (anchors + base provenance); a loaded record resumes into the live model so new edits extend it. Fix mode owns the keyboard while open (listen.js's global shortcuts stand down; Ctrl+Z/Ctrl+Shift+Z stay global).
* Worker fix: a stored discontinuity (the ~36 s artifact zones) severed the guided refill's band — adjacent rows went disjoint where the prior map jumps more per score frame than the slack, the DP accumulated inf downstream, and the corrupted backtrack could displace the WHOLE segment (a first-onset fix on the Fledermaus HQ corpus mapped the opening ~55 s late). Band floors now bridge to the previous row's ceiling so the DTW genuinely traverses jumps, and the backtrack's out-of-band fallback clamps into the band. Spec 41 grows to 9 (41.9: a 16.7 s discontinuity, refill glued to truth on both sides — 15.6 s off before the fix).
* Testing: spec 43 (20 tests, both browsers: audition stereo content, play/pause/seek, playback following + page turns, drag/approve/clamp, keyboard nudge accumulate/cancel, undo/redo/closed-undo announce, marks, realign rollback + the no-latch retry + the too-short linear fallback, the `fix_realign` payload contract, keyboard standdown, balance gains, Revert-all).

### 0.40.1 -- Fix mode feedback round 2: one system per page, connectors under the score
* Fix mode renders ONE system per page (`systemMaxPerPage: 1`, broken at the encoded sb/pb via `breaks: "line"`; auto breaks when the MEI encodes none), so connectors no longer cross along x between systems.
* Connectors' in-score half now spans from the HIGHEST element sounding at the onset down to the page box's bottom, injected into the page SVG as its first-painted group — beneath every score element (staff lines included; a single line cannot sit between all staves' lines and their notes in SVG paint order). The overlay polyline continues from the content's true bottom edge, computed fresh per frame.
* The in-score lines' geometry avoids `getScreenCTM` entirely (Firefox maps nested-svg CTMs wrongly — lines bunched at the page's left; Chromium's read collapsed the bottom endpoint mid-transition — lines pointed up and out of the page): coordinates come from plain meet arithmetic on the page svg's viewBox + client rects, the bottom endpoint is the viewBox's own height, and spec 42.19 pins the PAINTED line position against the selected notes on both engines.
* Every onset now attaches to a score element: quarters match the timemap within a tick-scale tolerance (grace notes land a tick apart between the rendered MIDI and the timemap), and a sounding event with no notated entry of its own — a measured-tremolo stroke, expanded in the MIDI only — inherits its generating note's element, so its connector rises to the tremolo notehead. Fledermaus corpus: 2,220 direct + 233 tremolo strokes, 0 orphans (previously 394 onsets had ticks with no in-score line).
* Testing: spec 42 grows to 19 (42.18 one system per page, 42.19 underlay beneath the score + painted-position pin + selection emphasis + zero orphaned onsets).

### 0.40.0 -- Alignment correction, increment 2: the fix-mode correction screen
* `fix-mode.js`: a per-waveform correction mode (opt-in via `?fixMode`; defaults byte-identical without it). The score and reference rows carry an entry button; activating either replaces the content pane with the full score rendered page-fit (~85%, Verovio `renderToSVG` on the shared toolkit, layout snapshotted at entry and restored at exit) over a single reference-waveform strip (~15%, peaks-only renderer) whose viewport tracks the current page's time span.
* Every onset of the current page draws as a faint tick on the strip with a connector from its score position; ◀/▶ skip the selection between onsets (turning pages at the edges), a score note-click selects its onset, and the selected onset's notes highlight in the score.
* The item-T entry guard (plan §14 D1): entry re-renders the MIDI and refuses — naming the stamp — on a `verovioVersion` or expansion-options mismatch, or when any stored `score_onset`/`score_offset` quarter differs from the fresh render.
* Correction-engine bootstrap wired: the reference recording decodes to mono 22050 Hz and the worker's `fix_begin` runs in the background (stored `alignmentParams`, no fast parameters); the worker outlives an exit for cheap re-entry and is terminated on piece replacement. The strip's peaks upgrade from the decoded samples.
* Pages always fit the pane: `adjustPageHeight` keeps the page box tracking content (an orchestral system taller than the target page no longer clips — the viewBox scales it down instead), per first-corpus feedback.
* Entry is instant after a load-idle prewarm: the guard, onset groups, page-fit layout (resident from then on — exit no longer relayouts), page attribution (monotone divide-and-conquer over `getPageWithElement`, ~2.5× fewer wasm calls), and the first page's SVG are prepared ~2 s after the piece loads; a cold entry (or a resize relayout) shows a loading overlay instead of appearing hung.
* Testing: spec 42 (17 tests: param gating, the three refusal classes, layout swap and resident-layout exit, ticks/connectors, selection paths, page turns, prewarm + cold-entry overlay, and the `fix_begin` payload contract via a stubbed worker — the fix-message plumbing spec 41 deferred).

### 0.39.0 -- Alignment correction, increment 1: anchors engine + worker segment realign
* `engine/correction-model.js`: the pure fix-mode model — anchors (drag/approve/gap), gap objects labelling unscored audio, refill segments with corner semantics, undo before-value snapshots, `header.corrections` serialization, and the item-T quarters guard; zero imports (spec 33.3 ratchets it). Design rulings in plan §14.
* Alignment worker: `fix_begin` / `fix_realign_segment` / `fix_dispose` — a correction session keeps the reference and score-synth PCM resident and re-runs banded DTW only between neighbouring anchors, on segment features whose hop adapts to segment length (~23 ms frames for short segments vs the full-piece 100 ms), guided by the stored mapping tapered onto the anchor endpoints.
* Fixed a latent decode bug in `_guided_band_dtw` (the wizard's audio-to-audio fine pass): float32 cancellation in the prefix-min trick mis-marked parent pointers as horizontal, yielding paths far costlier than the DP optimum; row temporaries are now float64 and horizontal steps are decided from the cum-min's provenance. Tie-breaks now match `dtw_band` (diagonal wins).
* Licenses verified for the stand-in render step: MuseScore_General is MIT, VSCO 2 CE is CC0 1.0.
* Testing: spec 41 (model: segments, validation, gaps, undo round-trip, serialization, quarters guard; worker: analytic tempo-map recovery, wrong-anchor flank behaviour, adaptive hop, error paths).

### 0.38.2 -- Exhibit marker: round lens, no magnifier, and a Mark button
* The listening marker's lens is a circle again (was an oval), and it no longer magnifies the waveform beneath it.
* The lens spans 80% of a strip's height rather than all of it, and the hook's dashed ring fits inside the strap (was 8 px wider than it).
* New "Mark" button beside "Jump to annotation", shown only under `?marker=glass`: it places the reader's marker at the start of the shown annotation's first region — the same landing the jump uses. Styled as a labelled pill with a plain glyph, so it is not mistaken for the draggable glass.
* Testing: spec 38.17 now pins the round lens and the absent magnifier, and 37.27 the Mark button's landing and its button chrome; exhibit specs 222/222.

### 0.38.1 -- Stand-in tool: stereo audition mix
* `make_standins.mjs --stereo --audio-dir DIR`: one sample-locked audition WAV per recording — left = the real recording mono at 22050 Hz (via ffmpeg), right = the warped synth, channels normalised separately (§13 ruling 2's construction, offline; misalignment is heard as inter-ear flams). The in-app listen.js row remains session 2.

### 0.38.0 -- MIDI stand-ins, session 1: the composed time map and the warp tool
* `engine/time-map.js`: the composed quarters ↔ recording-seconds map (score onsets piecewise-linear, grids frame-interpolated) with inverses; zero imports (spec 33.3 now ratchets it), shared foundation for the stand-in warp and the planned time-axis modes.
* `tools/make_standins.mjs` (Node, vendored Verovio natively): per recording, a warped `.mid` by tempo-track replacement (note ticks untouched, ~2,300 cumulative tempo events) plus an opt-in preview WAV; peaks-derived note velocities (`--no-dynamics` to disable); honours the `header.verovioVersion`/`verovioOptions` stamps and refuses unless the fresh render's onset quarters match `score_onset` exactly.
* Inter-onset gaps beyond the 24-bit MIDI tempo ceiling (~16.8 s/quarter; the corpus has ~36 s alignment artifacts near the piece's end) are clamped and caught up cumulatively, with every affected knot reported; onsets elsewhere land within microseconds.
* Testing: spec 40 (knot exactness, first-pair dedupe, grid half, monotonic round-trips, score-less alignments).

### 0.37.1 -- Synth timing fix: real tick-0 tempo events win, corrected tables for existing alignments
* Alignment worker: tempo changes now sort by tick only, so a file's real tempo event at tick 0 beats the seeded 120 BPM default (Fledermaus opened 20% slow, +4.000 s by quarter 48, in synth times and in the synthesised audio fed to DTW).
* listen.js derives corrected synth onset/offset tables from the MIDI Verovio actually renders (matching alignment-event score quarters against note ticks) and prefers them over the stored `synth_onset`/`synth_offset`; stored values remain the fallback. Tempo curves and Solid score-region projection use the corrected tables; on unskewed alignments the derived values are bit-identical to the stored ones.
* Regenerating alignments after the worker fix may improve score↔reference DTW quality in a piece's opening (the synthesised audio was slow there).
* Testing: spec 39 (planted-skew A/B defence, fallback survival, and the embedded Python's tempo tie-break on a synthetic MIDI).
* (Authored as 0.36.1 in its worktree, before 0.37.0 landed; renumbered at merge.)

### 0.37.0 -- Verovio 6.3.0 and alignment provenance
* Vendored Verovio updated 5.6.0 → 6.3.0; toolkit init now probes readiness by construction (6.x drops `calledRun`), and `expandNever` pins the 5.x no-auto-expansion semantics for MIDI, timemap, and `getTimesForElement` (which otherwise returns zeros when the MEI's expansion cannot be generated).
* The alignment wizard stamps `header.verovioVersion` and, when non-default, `header.verovioOptions` (`expand`, `expandAlways`, and/or `expandNever`, read from the live toolkit) into alignment JSONs whose run rendered MEI, so score-derived timing is traceable to the toolkit and expansion semantics that produced it; a missing `verovioOptions` reads as pre-6 no-expansion semantics.
* `app/__init__.py` version re-synced with this changelog (it had stayed at 0.34.1 through 0.35.0–0.36.0).

### 0.36.0 -- Marker glass round 2: oval lens, rides the audible strip, tap-mediated seeking, real magnification
* The lens is an OVAL sized so a placed, vertical glass covers one strip top-to-bottom; the whole rendering scales with `stripHeight`.
* The glass RIDES THE AUDIBLE STRIP: any recording switch — strap, arrows, an aligned snap, the other side's action — hops it (on the position transition) to the marker's projection on the newly audible strip. The marker index never moves; ghosts follow.
* Direct mode only (user ruling): with a marker standing, a waveform tap LIFTS the glass into expect-placement instead of seeking — the strap owns switching there, so the glass mediates seeking while it is up; the second tap places AND plays. Aligned-mode snap semantics are untouched.
* Lifted taps are a HYBRID (third round): a tap still within the waveform world — the strips container or the strap's switch buttons — keeps the marker and settles the glass back onto it (a strap switch carries the glass along); a tap beyond that world returns the glass to its hook, marker and all. Either way the tap itself still acts. The hook, tapped while the glass is in hand, also removes.
* The strip stack pulses during drags too, matching expect-placement.
* The lens MAGNIFIES at 4×: a canvas under the SVG draws the waveform beneath the glass from the payload's own peaks — live while dragging — in the active-waveform ink, under the amber tint. The vertical cursor hairline is gone (the lens itself is the point).
* The ghost mirrors about its LENS CENTRE (a default-origin 180° rotation painted the lens ~38% of the box below its row); 38.11 now pins glass and ghost lens centring within 3px.
* Testing: 38.14–38.17 (two-tap seek, hybrid cancel + hook removal, the hop, the magnifier) plus the drag-pulse pin; suite 560/4 combined = 280/2 per browser.

### 0.35.1 -- Marker glass aesthetics, and study-panel hints
* Study panel: every parameter header carries a 1–2 sentence hint — a title tooltip for desktop hover, and tap-the-header toggles it inline (the panel's real home is an iPad, where hover does not exist); dotted underlines mark the headers, and the tabs carry one-liners. English-only, per the panel's staff-tooling exemption.
* The glass tilts while in hand (mid-drag, or lifted awaiting placement — the bob sways around the tilt) and hangs vertical at rest and once placed; the lens seats inside the hook's ring, and the resting anchor no longer sits 19px off-centre (the hook was centred with `translateX(-50%)`, which `offsetLeft` never sees — hooks now centre by margin).
* The handle is chunkier, modestly longer (the +50% first cut covered the next waveform when placed, so trimmed 25% — hit box shrunk with the paint), and textured as a leather-wrapped grip between a brass ferrule and end cap: cylinder shading on every theme, saddle-leather grip and pale wrap threads parchment-only (new optional token `--ex-marker-handle`; the wrap takes `--ex-thread-accent` — brown thread vanishes on dark leather, the filled-medallion rule).
* The lifted glass hovers upright over the waveform area, inside the pulsing outline — not in the rail column, where it sat on the strap medallions under `tapMode=direct`.
* `setPointerCapture` guarded with try/catch: a failed capture must not cost the tap.

### 0.35.0 -- Exhibit listening marker (the magnifying glass), and the Scholz display copy
* `?marker=glass` (default off): one marker per viewport, anchored as an alignment index (align-core; the listen.js mark-button semantic). The glass rests on a stitched hook in the left rail — the strap's column; aligned mode reserves the column for the hook alone — dragged onto a waveform to place, dragged off to remove.
* Tap path: tapping the glass lifts it into expect-placement (the strip stack pulses); the next waveform tap places it; a tap anywhere else rests the glass on its hook while still performing its own action.
* Placement, moving, and adoption are the reader's own jump — the placed moment plays. While a marker stands, bare switches (aligned cross-strip taps, strap picks, nav arrows) land on it instead of carrying the moment; explicit times still win. Marker-snap switches count as seeks for the fade rules.
* The other viewport's marker appears as a mirrored translucent ghost, interactive only while this side's glass is in hand; dropping or tapping the glass onto it adopts that moment (merge = snap-assisted placement, no persistent merged object).
* Projected ticks on every strip: salient and live-tracking while the glass is in hand, briefly prominent after placement, then settled-subtle but visible.
* The glass wears the theme accent (parchment's bronze was specified as this metal); one new optional token, `--ex-marker-lens`. `marker` in the study panel (Misc).
* Scholz display copy (option b, ruled; pending Chanda's confirmation): the Warren recording shows "Orchestra and conductor unidentified — a pseudonymous Alfred Scholz production, first issued 1982." in the band (sidecar `displayNote`, a language map), "Unidentified orchestra" in the strip caption (`displayShort`), and a "?" strap medallion; decided-empty conductor/ensemble in the overrides.
* Testing: spec 38 (13 tests), including the rotated-viewport drag mapping and the seek-classification A/B pin. 552/4 combined = 276/2 per browser.

### 0.34.1 -- Strap leather reveal: full height, medallions, arrows, stitching everywhere
* The leather band now runs the viewport's full height — from the page edge up underneath the middle band, which paints above it — so the strap reads as binding the two halves; the toolbar and commentary sit beside it. Buttons stay on a separate rail keeping exact strip-row alignment.
* Labels sit on circular medallions (discs sized to strap and strip geometry, two-line stacked — the §5.5 portrait-excerpt shape); tap targets still fill the whole row.
* Arrow medallions above and below the rail (stitched SVG arrows) step the aligned switch one strip up or down, wrapping at the ends; spec 34.19.
* Stitching generalized to every control button in both states via two optional tokens — `--ex-thread` (resting/paper) and `--ex-thread-accent` (filled/bronze) — parchment-only, a `?themeControls=parchment` pin away for other themes; chips and the pin-expiry pill deliberately excluded; :focus-visible ring restored.
* The leather gained a thresholded blotch layer (wear/oiling), stretched once over the strap's height — the parchment stains lesson applied.
* The staff cog and panel move to the window's bottom-left under a stage rotation, where the fixed bottom-right corner would land on a strap.

### 0.34.0 -- Exhibit direct tap mode and the switch strap
* `?tapMode=direct` (default aligned, alpha-tester feedback): a tap on another waveform is taken literally on BOTH axes — switch and seek to the tapped position — via the ruled jump path (explicit time survives the switch and contention; plays if paused; the reader's own seek to the fade rules).
* The switch strap: in direct mode each viewport gains a per-recording button column left of the waveforms (strap.js) doing the aligned carry-the-moment switch the strips gave up. Buttons show conductor initials + year ("HvK ’87") until the §5.5 portrait excerpts exist, and mirror the active recording.
* Parchment styles the strap as leather via two new OPTIONAL theme tokens (`--ex-strap-bg`, `--ex-strap-btn`); every other theme keeps the panel/card fallbacks.
* `tapMode` in the study panel (Misc); the staff preset stays aligned by ruling.
* Testing: 34.17 pins the literal both-axes tap (the mirror of 34.8's aligned carry), 34.18 the strap — direct-only, labels, aligned carry, active marking.

### 0.33.0 -- Exhibit readiness: audio preload, player cache, loading grace
* `?preload=on` (default off): after boot, every recording's bytes are fetched sequentially — reference first — so the exhibit is never half-ready for its first visitor; a visitor's tap always outranks the warm loop. Bytes only; players still build on first use.
* `?playerCache=N` (default 2, the shipped LRU): 8 keeps every built player, making all switches permanently instant — kiosk adoption pending the week-4 soak's memory verdict.
* `?loadingGrace=ms` (default 0): "Loading…" appears only after a genuine wait this long, so warm switches never flash it.
* All three in the study panel; the staff "Defaults" preset now carries `preload=on&playerCache=8&loadingGrace=500`.

### 0.32.0 -- Exhibit "parchment" theme
* New `?theme=parchment` preset: aged-paper ground with procedural staining, foxing, grain, and vignette (inline SVG turbulence — no asset, no fetch); iron-gall-ink waveforms on clean untextured lanes; bronze accent; an old-style system serif stack (Iowan/Palatino/Georgia); a historical-pigment annotation series for `?annotationColors=theme`.
* The structured stain layer renders as ONE non-repeating cover image (tiling drummed a visible repeat); only the scale-critical fine grain tiles. Full-screen rasterization cost noted for the iPad/soak watch list.
* Theme machinery: palettes may carry OPTIONAL tokens (`--ex-texture`, `--ex-texture-repeat`, `--ex-texture-size`, `--ex-font`) — absent ones keep the :root defaults, so every existing theme renders byte-identically (35.11's zero-override pin holds).
* Testing: 35.26 pins the optional-token mechanics both ways. 256/2 per browser, green on both.

### 0.31.0 -- Exhibit detail header: the annotation's title, and a jump to its music
* **Title above the commentary** (`?detailTitle=auto|on|off`, auto = playhead mode only): playback-driven switching makes "which annotation am I reading?" forgettable — the shown text now carries its chip's label and colour swatch, pinned above the scrolling text.
* **"Jump to annotation"** (`?detailJump=on|off`, ON everywhere by explicit ruling — manual mode's chips are pure focus controls, so this is the only direct route from a text to its music): makes a recording the annotation targets audible at its earliest region start — the active recording when targeted, else the first targeted strip in stack order; plays if paused. Routed through the turn machine via a new jump request whose time survives a recording switch (and a contended grant); to the fade machinery it is the reader's own seek, so the relevance hold protects the very text they jumped from.
* Both parameters in the study panel.
* Testing: 37.25/37.26 pin the header's two controls, 36.17 pins the jump's kept time across a pending switch; 37.4's synthetic-span plant hardened against re-render races. 255/2 per browser, green on both.

### 0.30.0 -- Exhibit detailFade edge rules: relevance, the reading clock, jump ownership
* **Relevance holds off the fade**: text whose annotation is under the playhead cannot expire — the deadline defers to the region exit, the ring draining toward it (extend-only; switchover at overlaps stays exempt, ring first).
* **The reading clock**: fade windows and pin expiry drain only while the music runs — pause freezes them, play resumes where they stopped (supersedes "paused = natural window only"). Test hook: `_exhibitTest.readingClock.advance(ms)`.
* **Jump ownership**: your own time-jump lands — switching to an annotated landing or starting the "Keep reading…" countdown on unannotated ground (spent windows still get the full warning) — while the other viewport's text is never snatched: countdown first, catch-up after. Recording switches exempt for the jumping side; relevance voids a countdown; pins untouched. Attribution via the turn machine's holder.
* All three folded into `?detailFade` (no new parameters; shipped default `off` untouched).
* Fix: the transport reported a paused player's uncalibrated VBR position (a second-plus off at depth), so a `select()`'s async settle read as a fresh user seek; `_time` is now authoritative while paused.
* Testing: spec 37 grows 20 → 24 (the genuine reading clock, jump ownership across viewports, relevance voiding the countdown, the recording-switch exemption via a payload-derived probe); 37.17–37.19 rewritten to the new semantics. 252/2 per browser, green on both.

### 0.29.0 -- Exhibit playhead-focus feedback round: the agreed definition of "in focus"
* **Focus split into two surfaces** (agreed 2026-08-25): the WASH — all strip-side paint (chip highlight, region emphasis, group edges, deemphasis) — clears when the playhead leaves a region; the DETAIL (commentary and group cards) lingers, so text is never snatched mid-read. A tap-pin holds both regardless of the playhead. By explicit ruling this is now `?focus=playhead`'s default; `?focusWash=sticky` keeps week 3's lingering wash as the A/B comparator.
* **Strip deemphasis**: strips the painted annotation does not target fade — waveform and caption only; background and grouping edge stay. `?focusDim=auto|on|off`; auto (default) dims in playhead mode only, keeping the manual exhibit byte-for-byte shipped.
* **Distinct chip states**: `is-on` for the paint as before, an accent ring on pinned chips, a subtle ring (`is-shown`) anchoring lingering text. Chip states and dimming transition over 200 ms.
* **Union wash at overlaps** (ruled in-round): every annotation with a region under the playhead paints — chips, region emphasis, and deemphasis over the union of their targets — while the detail text and group edges follow the single latest-start winner.
* **Minimum wash hold** `?focusHoldMs=` (default 2500, 0 disables): paint from a region shorter than the bound is held to it, so a sub-frame region cannot blink for one frame; seeks and recording switches drop held paint at once.
* **Pin auto-expiry** `?pinExpiry=off|auto|<ms>` (default off): "auto" derives a reading time from text length, audience pace, and the group story. A "Keep reading…" ring counts down near the deadline, a tap re-arms the full time, and expiry — unlike the × — re-derives the wash immediately.
* **Playback-triggered text fades out** `?detailFade=off|auto|<ms>` (default off — the detail stays sticky): text the wash puts on show lives for its reading window; the ring warns before the end (squeezed when the next region arrives sooner while playing, never below the focusHoldMs floor) and a tap bumps the text to its full window, deferring switches. At the end the text catches up to whatever is relevant, or fades out; under `?sideSlot=annotations` the same machine opens the panel on entry and closes it on fade. Pins are exempt.
* Study panel: the focus tab gains all five parameters, and the footer gains a "Defaults" button — a staff debug preset that resets the whole URL (the shipped defaults and the A/B baseline are untouched).
* Testing: spec 37 grows 9 → 20 (clearing default, sticky comparator, deemphasis, focusDim pins, chip visuals, union at overlaps, hold + discontinuity drop, pin expiry, detailFade lifecycle, both A/B default pins); spec 35 updated to the split state. 244 numbered tests per browser, green on both.

### 0.28.0 -- Exhibit week 3: turn-taking, and the audio arbiter
* **Three turn-taking policies behind one interface** (`?turnPolicy=hijack|attribution|request`) — the central staff-feedback question: two visitors share one clock, so "play my region" takes the room's audio, and the question is what that taking should feel like. `hijack` is the shipped instant switch and stays the default, so the variants remain comparable at the autumn user testing. `attribution` switches just as instantly but tells the side that lost the clock. `request` turns a contended tap — the other side holds the clock and the music is actually playing — into a request the holder answers from their own half ("Go ahead" / "Not yet"), auto-granting after `?turnGrantMs=` (default 8 s; 0 means explicit grants only) so an absent visitor can never lock the table. The holder's own tap while a request stands is the implicit "not yet"; a requester's newer tap replaces their older one; a contended seek keeps the moment the finger pointed at, however much later the grant lands. The prompts and notices render per viewport in that viewport's own language — the middle band stays label-free — and the band's shared play/pause belongs to no side, so it neither takes nor needs the turn.
* **Per-viewport recording selection**: each half now marks its own last-chosen recording with a right-edge accent, independent of the highlight on the audible one. Active is the screen's audible truth; selected is one side's expressed desire — under the request policy they differ for exactly as long as the request is pending, which is how the requester sees what they are waiting for.
* **The `AudioArbiter` in its minimal form** (`arbiter.js`): a claim/revoke interface deciding which *screen* may make sound in the room, as distinct from which visitor holds one screen's clock. The default in-process arbiter is inert on a single screen — no behaviour change — and `?arbiter=broadcast` opts windows of one machine into last-claimant-wins arbitration over a `BroadcastChannel`, the guard a two-screen room will need (plan §2.3's release-required list).
* The study panel grows a Turns tab: policy, auto-grant timeout, notice duration, and arbiter, each one URL parameter away, live-switchable at the table.
* **Playhead-driven focus** (`?focus=playhead`, opt-in; manual taps stay the default): each viewport's focused annotation follows the shared clock through region entries on the audible recording — the exhibit's cousin of the listening interface's card wash, and the driver the chip/× machine was designed to survive. Edge-driven, so it acts only when the annotation under the playhead changes and can never fight a visitor by rewriting focus every frame; sticky, so leaving a region keeps the commentary rather than blanking it mid-read; sweep-aware, so a region narrower than one frame (the 12 ms "D or E?" spans) still raises its entry between two clock samples, while seeks and recording switches count only where they land. A chip tap pins focus against the wash — including re-tapping the focused chip to open the side panel, since reading is engagement — and the machine's unfocus (the below-layout toggle-off, or the side panel's ×) releases the pin, with the wash resuming on the next region entry rather than instantly re-grabbing the region it is still inside. An audience switch re-derives immediately against the new audience's list, per viewport. Containment reads the authored region spans, never the widened display spans.
* Fix: a tap on an annotation chip could be silently eaten if a re-render landed between the finger's down and its up — every render rebuilt all chip elements, so the click fired on the row (the common ancestor of the old and new targets) instead of on any chip. Rare but real on the museum floor, and more likely now that the focus wash re-renders on every region entry; it surfaced as low-rate Firefox test flakes racing the boot-settling resize re-render. Chips are now reconciled in place — same-list renders keep every element and only an audience switch rebuilds the row — and, while in there: a re-render of the same focus no longer yanks a mid-read commentary text back to the top (only an actual focus change resets its scroll).
* Testing: spec 37 (nine tests per browser) pins the manual default, containment and sweep entries, stickiness, both pin/release machines, the per-viewport audience re-derivation, and the real-playback path. Test moments are computed from the payload's own spans and gaps at runtime, and overlap-aware — adults spans on the reference genuinely overlap, so expectations use the same latest-start tie-break the app does.
* Testing: spec 36 (sixteen tests per browser) pins all three policies — including that the default is byte-for-byte the pre-turns behaviour — the selection marks, the auto-grant, the implicit deny (and that its timer dies with it), and the broadcast arbiter across two windows. The policy machine is driven with the transport quietened and its playing state under test control, the same discipline as the tap-seek pins; the genuine audio path runs end to end in three integration tests. The full suite stands at 233 numbered tests per browser, green on both.

### 0.27.0 -- The 'Same Procedure…?' exhibit prototype
* **The museum exhibit page exists** (`/exhibit`, served entirely from `app/static/exhibit/`): a portrait kiosk split into two viewports facing each other across a table, the far half rotated 180°, each half showing eight recordings of the Fledermaus overture as stacked waveform strips. The strips render from pregenerated peaks alone — nothing decodes and nothing downloads to draw them — and playback runs through exactly one shared windowed-audio clock, with every cursor (including the audible recording's own) positioned per frame from that clock projected through the shared alignment arithmetic, so all sixteen cursors stand at the same place *in the piece*, not at the same number of seconds. Annotation regions are display-only; audience and language resolve per viewport, never globally. Every dimension and behaviour is a query parameter over one build, so the laptop, the iPad, and the eventual museum table are three URLs rather than three builds.
* **The exhibit's data pipeline**: `tools/prep_exhibit_data.py` merges the three audience alignments into one curated payload (48 kHz audio, pinned MEI), and `tools/prep_exhibit_metadata.py` builds a metadata sidecar (conductor, ensemble, and year per recording) from the project RDF plus MusicBrainz, with a small authored-overrides file whose policy is that upstream mistakes are corrected at source — every override carries a disposition, and stopgaps are named on each run so they cannot quietly become permanent.
* **The middle band** between the halves shows the audible recording's conductor, year, and ensemble, and names the piece and composer (with opus support the payload can grow into) — proper names and numerals only, no UI labels, because the surface is read in two languages from two directions at once. A shared play/pause control with the current time rendered twice, the far copy rotated for the other reader.
* **Per-viewport zoom and scroll**: zoom anchors on the playhead, and panning one zoomed strip re-centres the other seven on the musical moment at its centre — native scrolling with momentum, the sync listening rather than driving. Kiosk touch guards refuse pinch and double-tap zoom on the glass. A desktop-debugging stage rotation (`?stageRotation=90|270`) composites the portrait screen onto a physically turned monitor after layout, so nothing inside re-measures.
* **The commentary panel**: the audience's annotations as chips, the focused one's commentary scrolling internally (authored text runs to 1640 characters and may not be silently clamped), and the focused annotation's group notes as colour-matched cards — the legend for the strip edges, painted from the same resolved grouping, so card and edge cannot disagree. Group legends and strip edges render only when the annotation actually has something to say about its groups; between-group comparison texts flow through the pipeline into the same panel.
* **A first feedback round, entirely as opt-in query parameters with the shipped behaviour as default** — the standing rule, so competing variants stay comparable at the autumn user testing: three middle-band orientations (`?bandOrientation=upright|rotated|mirrored`); a staff-facing study panel (`?studyPanel=true`) — a cog opening a tabbed panel over all of these parameters, where every change rewrites the URL, so the URL *is* the configuration; ten theme presets sliced into eight independently pinnable categories plus wave and accent extras (`?theme=`, `?themeWaves=`, …); `?annotationColors=theme` replacing the authored annotation colours with the preset's twelve-colour diverging series, display-only; and `?zoomControls=0` hiding the zoom buttons while the zoom machinery stays wired.
* **A second feedback round, same rules**: a GENERIC side slot (`?sideSlot=annotations`, `?sideSlotWidth=`) — the annotation chips always keep their own row below the content area, and while the panel is open the viewport splits into strips left and panel right, "right" being each reader's own right since the panel rotates with its viewport. The panel holds the focused annotation's commentary and, whenever the annotation has one, its group story. Tapping a chip focuses and opens; tapping the same chip again closes the panel while KEEPING the focus, so the highlighted regions and group edges stay over full-width waveforms; the panel's × is the one control that clears everything. The panel changes the main area's width only, never its height — the chips row holds its exact vertical position through open and close — and opening or closing re-runs the current zoom geometry, so a zoomed strip refits to its new width. The seam is deliberately tenant-agnostic, because the optional Verovio score view would occupy exactly this split — with annotations then returning below in full. And an audience union mode (`?audienceAll=1`) adding an "All" position to the switch that shows every audience's annotations at once, each chip marked with the audience it targets.
* Fix: tapping a strip to seek only placed the playhead correctly on the unrotated half. The renderer's own tap handling maps `clientX` against the *painted* box, which is transform-naive: on the 180° half every seek landed mirror-image from the finger (at `duration − t`), and under the stage rotation every tap collapsed to the strip's visual centre line. The exhibit now owns the tap→time mapping from local-space offset coordinates, which the browser maps back through every ancestor transform — measured on both engines, and reproducing the renderer's own arithmetic exactly in the one geometry that already worked.
* Fix: switching recordings twitched the whole exhibit screen for a frame — the transient status line took its height back. Its height is now reserved and the text written only on change.
* Fix: if the exhibit booted while its window was still mid-resize, the strips could be laid out a few pixels wide and the minimum-width floor then inflated every annotation region to essentially the whole recording — and an idle kiosk kept them that way, because only a re-render repairs them. The widening floor is now capped at 2% of the recording, and each viewport re-derives its regions whenever the renderer reports a real width change, so a late-settling display heals itself.
* Engine: the fit-to-width arithmetic moved into `engine/zoom-fit.js`, so the exhibit imports the zoom-out one-pixel-overflow fix (0.25.0) instead of copying it — the only engine change in this release, and `listen.js` keeps its behaviour through the shared function.
* Testing: the exhibit is covered by specs 34 (thirteen tests: loader, strips, regions, audience, band) and 35 (twenty-three tests: stage rotation, zoom and scroll sync, the commentary panel, and every feedback-round parameter, including seek positions through both viewport rotations and the stage rotation, poison-verified). The full suite stands at 207 numbered tests per browser, green on both.

### 0.26.0 -- Exhibit groundwork
* **Two engine modules now stand entirely alone**, the first step in preparing the listen engine for a second consumer — the museum exhibit for 'Same Procedure...?'. They are the alignment index↔time arithmetic, and the grouping read model that answers which group a recording belongs to. Both encode semantics every consumer has to agree on, so they are shared rather than copied: a divergent copy is how two codebases start disagreeing about which moment, or which recordings, an annotation is about. `listen.js` keeps wrappers under the existing names, so all 37 alignment call sites and every grouping call site are unchanged, and the grouping read model now takes the little it needs from the surrounding application as a parameter rather than reaching in for it.
* Testing: a source invariant enforces the rule that the exhibit page may not import `listen.js` — directly or through any chain of imports — and reports the whole import chain rather than just the fact. It carries a self-check, so it cannot pass merely because the import walker broke. The multiset reconstruction check that verified every step of the refactor is now a repository tool (`tools/verify_multiset.py`) instead of being rewritten from scratch each time it is needed.

### 0.25.0 -- Large-scale refactor
* **Phase-1 engine modularisation.** Large parts of `listen.js` have been pulled out into fifteen focused modules under `app/static/js/engine/` — zoom & scroll, audio normalisation and the windowed-player lifecycle, playback transport, time-axis ticks, marker rendering and interaction, off-screen region navigation, time measurement, waveform rendering, waveform event wiring, waveform row layout and group placement, the grouping model that answers which group a recording belongs to, the sidebar / content-pane / tab-strip views that draw it, the Group Recordings dialog, MEI MIDI parsing and software synthesis, and the alignment/session data seam. Every extraction is behaviour-preserving and was landed only with the full e2e suite green on both browsers. Groundwork for running the listen engine in more than one place (e.g. the museum kiosk as part of 'Same Procedure...?') rather than a feature in itself.
* **A `DataSession` seam** now owns the maps that describe the loaded piece, with `listen.js` aliasing them behind unchanged exports, so state ownership can migrate incrementally instead of in one risky cut.
* **Replacing the loaded piece is now safe (#32).** Loading an alignment whose recordings don't overlap the current ones is recognised as a different *piece*: the app asks first, then either tears the previous session down properly or abandons the load, instead of layering the new piece on top and leaving stale renderers whose alignment grids had been replaced. Piece identity uses the score plus an alignment-grid fingerprint. Re-picking the piece that is already loaded prompts too, but only when there is unsaved work. Both dialogs use the shared confirm shell, the file picker no longer mutates state before asking, and retired object URLs are revoked.
* **Large collections load lazily.** Above twelve recordings, rows are laid out up front and each waveform is built when its row comes within one pane-height of the viewport, behind a small concurrency gate. Deferred rows show a quiet placeholder and a `queued` sidebar state rather than a spinner that would never resolve.
* **The load is now covered visually**: a phased pane spinner, reserved row heights so the page doesn't jump as waveforms arrive, and each row claiming its own spinner immediately.
* Unified the settings drawer so the theme is owned in one place on every page, with `listen.js` keeping only the waveform repaint.
* Removed the dead DH-2023-era timer feature, long superseded by Shift durations, along with its key handlers, timer regions, session fields, and two workarounds.
* Solid discovery denormalises `schema:name` / `dateCreated` to cut HTTP calls, and the listen UI now degrades gracefully when Solid features fail to load (e.g. on very old browsers).
* Swapped the order of the "align" and "listen" buttons.
* Fix: blank waveforms after resizing a zoomed session. `applyZoom` pins WaveSurfer's pixels-per-second to the width it saw, so a later resize kept re-rendering at the stale rate — content wider than its container, a scroll container that stayed scrollable, and a parked scroll offset showing a slice that was never drawn. Waveforms now refit on resize, and a restored scroll position is clamped to the new maximum.
* Fix: zooming in and back out to 1x left some waveforms one pixel wider than their container, so they stayed scrollable and could hold a stale one-pixel horizontal scroll. `applyZoom` fitted each waveform against the duration in the audio file's header, while WaveSurfer sizes its wrapper from the *decoded* buffer's duration — microseconds longer for some recordings, which was enough to round the width up. Fitting against the renderer's own duration removes it; whether a recording was affected depended on the file, which is why it hit some and not others.
* Fix: the Score group is displayed at the top of the waveform pane again, where the saved group order puts it. A leftover sort at the end of waveform creation — from before recordings could be grouped, and written to order individual waveforms rather than group containers — was reversing the order of the group containers each time a waveform was added, so the pane came out upside-down whenever an odd number of waveforms had been built. 
* Fix: score-source failures are now reported honestly instead of silently, and a Verovio toolkit that isn't built yet can no longer empty the page mid-load.
* Fix: recordings listed inside a coloured group card were illegible in dark mode. The group colours are a fixed set of pale pastels that ignore the active theme, so the theme's near-white text colour was landing on a pale background; the card already worked out a dark contrast colour for itself, but each filename row set a colour of its own that overrode it. The card now hands that colour to its text, including the hover state, which would otherwise have put dark text on the theme's dark hover background.
* Fix: in every non-light theme, all twelve buttons of the Group Recordings dialog rendered as the same grey — "Discard" and the delete-group ✕ lost the red that marks them as destructive, "New Group" and "Add" lost their accent colour, and the bare ✕ icons became solid grey boxes. A general "buttons in a non-light theme" rule was picking up ID-level precedence from an exclusion written into it, which no ordinary rule could outrank; "Apply" had been kept blue by brute force, and that workaround is now gone. Also fixes "Apply" quietly depending on the same workaround in light mode.
* **A recording now belongs to exactly one group at a time**, within a given grouping context (a tab, or an annotation's pinned grouping). Switching context can change that affiliation — that is what tabs are for — but two groups could previously claim the same recording at once, because "which group is this in?" was answered independently in six places that disagreed: waveform creation took the first matching group, switching tabs took the last, and the sidebar, the group containers, the tempo-curve scope, and the grouping saved with an annotation each counted the recording under every group it matched. So a recording could change group just by switching tabs and back, and a group could sit in the pane permanently empty while its badge claimed a recording that was actually shown elsewhere. An alignment file that puts a recording in more than one group is now reported on loading and corrected to the first of them.
* The score is no longer groupable: a group whose filename pattern happened to match the synthesised score could pull it out of its own Score group entirely.
* Testing: the e2e suite runs four-up and no longer silently included the performance budget specs, cutting a full run from roughly twelve minutes to four. The score MEI is served from a local fixture rather than GitHub (enforced by a source-invariant check, so no fixture can reintroduce a remote fetch), about 37 s of fixed sleeps were replaced with real load and geometry signals, and browser audio is muted so a background run stays silent.
* Testing: fixed the long-standing flake in the close-listening navigation spec. Drawing a second annotation region re-used the same span as the first, and a pointer-down inside an existing region is claimed by that region rather than starting a new selection, so the second region was intermittently never drawn — the apparent load-sensitivity came from the annotation drawer's 200 ms width animation moving the target between runs.
* Removed the routeless `app.py` stub and the superseded `align.html`; the Playwright config now starts Flask via `wsgi.py`, so suite auto-start works.

### 0.24.0
* Solid annotation discovery improvements (#30)
* Allow reloading of discovery process
* "Load from Solid" while signed out now waits up to 5 minutes for sign-in to complete (was a few seconds), auto-opening the load modal as soon as login finishes. Button icons adjusted to communicate intent ('click on connect'), ('wait for completion'). Also added test coverage for this behaviour.
* Fix annotation playback during close-listening: correctly jump to start-of-region when switching waveforms (rather than switching seamlessly)

### 0.23.0
* Rename Group / Manage files to Group / Manage recordings to avoid confusion (recordings: in app, files: in filesystem)
* Comprehensive improvements to group recordings modal UI: multi-select, make regex less cryptic, drag between groups, drag to create groups, prompt user when exiting modal with unapplied changes
* Annotation editor: Selection groups are now editable after an annotation is created: re-pin, modify, and recover the groups (and any attached notes) of an existing annotation, rather than fixing them at creation time
* Annotation ribbon refinements: replaced the "Annotation" label with the pencil icon (matching the drawer pull) and the "Filter…" field with a compact magnifying-glass search box. Improved styling of annotation cards during overflow. 
* Simplified annotation playback to a single interface: removed the per-card play/pause buttons. Clicking an annotation card now activates it, jumps the playhead to the beginning of its first region, and starts playback. In close-listening mode, if the active jump target is a region beginning, that region loops (back to its start at the region end); switching close-listening off mid-playback lets playback continue past the region end as normal.
* Close-listening left/right marker navigation: widened the backward window (100ms → 800ms) so a quick double-press of Left reliably steps to the previous marker rather than re-selecting the just-reached one. Annotation region beginnings are now also navigable stops (alongside markers).
* Close-listening's "active marker" concept generalised to an "active jump target" that can be a marker *or* any annotation's region start: entering close-listening now activates the closest such target at/before the playhead. When the active target is a region start it's marked with a left border (marker thickness, annotation colour) instead of the marker highlight.
* Annotation cards now highlight during playback: any card whose region currently contains the playhead fades in a wash of the annotation's own colour, fading back out when the playhead leaves (several can light at once when regions overlap). This is visually distinct from the blue "active" ring marking the single annotation open in the editor, which is left in place; a card that is both keeps the ring and the colour wash.
* Disabling close-listening mode no longer moves the playhead: it stays exactly where it was (so playback continues uninterrupted), and waveform switches and left/right arrows revert to the normal, non-close-listening behaviour. Previously exiting reset the playhead to the start.
* Add e2e coverage for the close-listening active-jump-target rework: entering activates an active-annotation region start (left-border indicator + seek), ArrowRight steps from a marker to a region start, and exiting leaves the playhead in place. Plus the new card-driven playback: clicking a card plays from its first region (no per-card buttons), the active region loops at its end in close-listening, and disabling close-listening lets playback continue past the end.
* Fix: drawing an annotation region no longer leaves the waveform dimmed (opacity 0.6) after the editor drawer is closed. Drawing fired the waveform's native HTML5 reorder `dragstart` (adding a `dragging` class) but no `dragend`, so the class stuck; edit mode masked it and closing the drawer revealed it. Native reorder drag is now cancelled while draw mode is active. Affected Firefox in particular, where the existing `-webkit-user-drag` guard has no effect.
* Fix: play/pause transport icon no longer flips to "Play" mid-playback when arrow-navigating between waveforms across a VBR ↔ non-VBR boundary (stale events from the no-longer-active waveform are now ignored)
* Add e2e coverage for the group recordings modal (multi-select, add-by-filename + regex toggle, remove, fixed height, unapplied-changes prompt, and drag into/between/out-of groups, drag-to-create, hover preview) and for annotation group re-pinning (diff dialog, adopt/cancel, detached-note recovery)

### 0.22.0
* Address visual<->audio mismatches when working with variable bitrate formats
* Send VBR formats through a custom Web Audio player that uses an in-memory frame index to decode 30-second audio chunks on demand, ensuring precise seeking and alignment with visual waveforms.
* Optimize to retain fast audio loading (when peaks pre-rendered) and seamless switching between waveforms even in VBR case
* Add new e2e tests to guard against regressions for new VBR playback

### 0.21.0 
* Comprehensive reworking of annotation functionalities
* New ('V6') annotation UI integrating Solid login / load
* Annotate individual selections, groups of selections, and group comparisons, according to ongoing MAO extension work
* Integrate discovery service UI to find existing relevant annotations in Solid pod.


### 0.20.0
* Streaming alignment: decode → extract chroma → discard raw PCM one file at a time, enabling alignment of very large audio collections (verified against prior method — bit-identical output)
* Off-screen annotation region navigation: clickable left/right arrows appear on each zoomed waveform when annotated regions are off-screen, scrolling the region fully into view with cross-waveform sync
* Tempo curve control now disabled with explanatory tooltip when no score alignment is loaded
* Fix: "Post to Solid" button now becomes enabled after updating linked-data URI prefix
* Fix: waveforms no longer disappear after a zoom-in/zoom-out cycle

### 0.19.0
* Introduce settings drawer
* Add comprehensive theming support (configurable in settings)
* Add e2e unit tests for settings and theme functionalities

### 0.18.0
* Time-axis ticks along the top of each waveform with adaptive density and smart labelling
* Shared time axis mode: all waveforms use the same time scale, with shorter recordings displayed proportionally narrower
* Shift-hold to reveal durations between consecutive markers; Shift+drag to measure arbitrary time spans projected across all aligned waveforms
* Ctrl/Cmd+scroll to zoom in and out over waveforms
* Waveform labels and time-axis tick backgrounds now match their waveform's background colour

### 0.17.0
* Allow styling and reordering of file groups, implement tab groups, persist in alignment JSON
* Persist markers in alignment JSON
* Styling improvements for fix-alignments

### 0.16.0
* Global waveform zoom (1x–50x) with alignment-aware cross-waveform scroll sync
* Three playback scroll modes: Page (jump at edge), Follow (auto-centre), Manual
* Add count indicators and Add/Remove all to file-groups in content pane

### 0.15.0
* Reflect waveform groupings into content pane
* Make waveforms reorderable through click-and-drag in nav bar

### 0.14.0
* Improve styling of navigation menu
* Implement 'drag marker' modes for marker movement and alignment correction
* Expand header of alignment JSON to save file groups, marker placements, URI prefix configs

### 0.13.0
* Popup-based Solid authentication: log in without losing loaded audio, waveforms, or draft state
* Falls back to redirect-based login if the popup is blocked
* Implement alignment configuration wizard
* Write alignment info and other metadata into alignment output

### 0.12.0
* Create MAO annotations directly from the interface: select regions across recordings, group them into Extracts and MusicalMaterials, and post to a Solid pod
* Manage audio Linked Data URIs via a dedicated tab in the file picker, with per-file prefix overrides and live URI preview
* Broaden annotation loading to match any loaded audio URI (not just MEI), with user feedback when annotations are skipped
* Reorganise the file picker into a tabbed layout (Load Files / Linked Data URIs) with backdrop and Escape close support

### 0.11.0
* Add "Describe" button on annotation cards to post textual Web Annotations (OA) targeting MusicalMaterial resources on Solid
* Add "Open in Primal" button linking to the posted Web Annotation in the Primal viewer
* Optionally allow 'peaks' to be included within MAO:Selections to enable viewing in Primal (if not otherwise available)

### 0.10.0
* Add dynamic file grouping: users can organise recordings into named, reorderable groups via a dual-pane modal with drag-and-drop and regex matching, persisted to localStorage
* Improve annotation workflow with Solid-backed linked-data annotations: selection mode, loop playback across waveform switches, annotation cards pinned at the bottom of the interface
* Fix Solid URI doubling and 412 retry storm when patching resources
* Score waveform now always sorted first in the waveform list and sidebar

### 0.9.1
* Comprehensively update documentation and landing page for better clarity and accessibility

### 0.9.0
* Upgrade to WaveSurfer v7 ESM with vendored local copies of all external dependencies (wavesurfer, regions, hover plugins)
* Localise all external JS dependencies (Solid, JSON-LD, fast-json-patch) to avoid CDN reliance
* Merge alignment and listening into a single page — audio decoded for alignment is handed directly to the listen view without page reload or re-fetching
* Extract alignment logic into ES module (align.js) shared with listen.js
* New `/?mode=align` entry point; `/align` now redirects there
* Remove spectrogram display (performance issues with long audio; vendor files kept for future use)

### 0.8.0
* Implement in-browser score synthesis and alignment
* Fix resize behaviour for alignment and relative position indicators

### 0.7.0
* Implement in-browser alignment functionality
* Implement close-listening mode (marker navigation and interaction via keyboard commands)
* Removed "Jump to marker" checkbox and "Play from last marker" button (close-listening mode supersedes)
* UI and overlay improvements for per-waveform loading, progress, and resize

### 0.6.1 patch
* Implement ?useFiles to allow users to load audio from their local filesystem

### 0.6.0 patch
* Refactor to allow specification of Web-hosted align.json referencing (Web-hosted) audios using ?align=
* Refactor to allow ?useLocal= to allow a server run on localhost (or elsewhere) to overwrite audio URLs from the align.json, e.g., to adequately handle copyright constraints.
