# German translation sheets for the exhibit (draft, for proofreading)

Last changed by David M. Weigl, 2026-11-30.

These files are the German half of the "Same Procedure…?" exhibit, drafted by Claude on
2026-11-28 for David and Chanda to proofread. They are written in the **translation-sheet
format** proposed in working-docs `docs/design-2026-11-28-exhibit-i18n.md`.

**This is now the copy to edit (2026-11-30, i18n step M3).** The sheets moved here from
working-docs `docs/i18n-2026-11-28-de/`, which stays behind as the frozen original. After
an edit, run `tools/prep_exhibit_i18n.py` (it validates and compiles; `--report` prints
what is reviewed, draft, stale, and missing). The interface (`ui.md`) reaches the exhibit
through it; the other sheets follow in steps M4 and M5. Until a unit is `reviewed`, it is
visible only with `?i18nDrafts=1`.

The `src=` hashes were moved on 2026-11-30 to a hash over NORMALISED English (quote style
and spacing do not count), so a typographic-apostrophe change in the English stales nothing.

Every unit whose status is `draft` is unreviewed machine-drafted German. Units marked
`existing` are the German the exhibit already shows today (the attract band, the "Did you
know?" heading, the portrait credits, and the two piece titles); they are copied verbatim
and are not drafts.

## How to proofread

One unit per `##` heading. Under each heading:

```
## dyk:years/1945/kids
<!-- register=kids status=draft src=1a2b3c4d -->
<!-- query: a question from the translator, if any -->
> The English source, for reference only.

Die deutsche Übersetzung. Das ist der einzige Teil, den Sie bearbeiten.
```

- Edit the German in place. Change `status=draft` to `status=reviewed` when it is right.
- Leave the heading, the `src=` hash, and the `>` lines alone: the hash is how the tools
  will later notice that the English changed after the German was written.
- Keep `{placeholders}` exactly as they are, and keep `**bold**` and `*italic*` markers.
- A `query` line is a question to you. Delete it once it is answered.
- An empty translation means "not translated": the exhibit then shows the English.

| file | what | units |
|---|---|---|
| `ui.md` | interface chrome from `strings.js` (buttons, tour, explorers) | 117 |
| `sections.md` | piece titles and the ribbon's section labels | 72 |
| `annotations-fledermaus.md` | Fledermaus annotations, all three registers | 63 |
| `annotations-kaiserwalzer.md` | Kaiser-Walzer annotations | 47 |
| `annotations-pizzicato.md` | Pizzicato-Polka annotations | 62 |
| `dyk-years.md` | "Did you know?": six concert years | 24 |
| `dyk-conductors.md` | "Did you know?": twenty conductors | 63 |
| `misc.md` | the Scholz recording's explanatory note | 2 |

## Registers: the three audiences are three voices

Every unit carries a `register`. The exhibit's audiences are not only filters; each one is
written in its own voice, and the German has to keep those voices apart.

| register | shown as | German voice |
|---|---|---|
| `kids` | Kids | **du**. Short sentences, concrete images, playful questions, no technical terms without a picture to hang them on ("Glissando" only if the sentence explains it). Exclamation marks are fine. |
| `adults` | Adults | **Sie**. The museum's general voice: clear, warm, and informative; technical terms explained in passing. |
| `expert` | Scholars | **Sie**, or impersonal. Precise musicological vocabulary (Partitur, Takt, Auftakt, Agogik, Rubato), names and dates in full; no simplification. |
| `all` | interface chrome | **Sie**, short, and neutral. A `.kids` twin of a chrome string (the tour) is `du`. |

## Conventions

- **Austrian German** where it differs: *Jänner*, not *Januar*; *heuer* only if the English
  says "this year" colloquially. The exhibit is in Vienna.
- Quotation marks **„…“**, inner **‚…‘**. Apostrophe **’**. Spaced en dash **–** for a
  parenthetical dash; the English em dash **—** becomes **–**.
- **Gender-fair language** without forcing a form: prefer neutral wording (*das Publikum*,
  *das Orchester*, *wer dirigiert*). Where a gendered person noun cannot be avoided, the
  draft uses the colon form (*Dirigent:innen*) and marks it with a `query`, because the
  house style (mdw, House of Strauss) is for Chanda to rule on.
- **Length.** German runs longer than English, and the kiosk must not scroll. Aim for no
  more than about 1.2 times the English length; prefer the shorter of two good phrasings.
- **Fidelity.** Chanda's English is rendered verbatim in the English exhibit, slips
  included. The German translates what she *meant*; where her English has a slip
  ("Neujarhskonzert", "Radetzsky"), the German is correct and a `query` names the slip.

## Glossary

| English | German |
|---|---|
| New Year's Concert | Neujahrskonzert |
| New Year's Eve / Day | Silvester / Neujahrstag |
| Vienna Philharmonic, the Philharmonic | die Wiener Philharmoniker, die Philharmoniker |
| Volksoper orchestra | das Orchester der Volksoper Wien |
| Musikverein, Golden Hall | Musikverein, Goldener Saal |
| recording | Aufnahme |
| stripe (one recording's row) | Streifen |
| medallion (the portrait buttons) | Medaillon |
| the glass, the listening marker | die Lupe; the mark it leaves: die Markierung |
| chip (an annotation's button) | Marke |
| annotation | Anmerkung |
| section (of the music) | Abschnitt |
| waveform | Wellenform |
| programme | Programm |
| encore | Zugabe |
| conductor | Dirigent (see the gender note) |
| score, bar, upbeat | Partitur, Takt, Auftakt |
| woodwinds, brass, strings, percussion | Holzbläser, Blechbläser, Streicher, Schlagwerk |
| overture, waltz, polka, march, operetta | Ouvertüre, Walzer, Polka, Marsch, Operette |
| The Blue Danube | „An der schönen blauen Donau“ (the Donauwalzer) |
| Radetzky March | Radetzky-Marsch |
| Emperor Waltz | Kaiser-Walzer |
| Pizzicato Polka | Pizzicato-Polka |
| Johann Strauss II / I | Johann Strauss (Sohn) / Johann Strauss (Vater) |
| Kids / Adults / Scholars | Kinder / Erwachsene / Fachpublikum (`query`: Chanda) |
| Did you know? | Wussten Sie schon? (existing) |
