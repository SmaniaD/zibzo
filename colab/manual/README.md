# zibzo user manual

The source of the user manual, `colab/public/zibzo-manual.pdf` (linked from the help page of the app,
the `?` button). It is plain LaTeX: edit `zibzo-manual.tex` and run `make`.

There is also a Brazilian Portuguese version, `zibzo-manual-pt.tex` (with `buttons-pt.tex`), served as
`colab/public/zibzo-manual-pt.pdf` and linked next to the English one. It uses the same images, macros and
labels; the app's button names stay in English, as they appear on screen. When you change the English text,
make the same change in the Portuguese one. `make` builds both (the Portuguese one needs babel's
`brazil`, part of `texlive-lang-portuguese`; MacTeX has it).

```
cd colab/manual
make            # pdflatex three times (table of contents, references, index) and copy to ../public
```

Only the copies in `colab/public/` are committed. The PDFs that `make` leaves in this folder are
ignored by git (`.gitignore`), so the manual is not stored twice.

Needs a TeX distribution (TeX Live or MacTeX) with `tgpagella`, `tgheros`, KOMA-Script, `tcolorbox`,
`imakeidx`, `listings` and TikZ. `makeindex` is called by `imakeidx` itself, with the style `zibzo.ist`.

## What is where

| | |
|---|---|
| `zibzo-manual.tex` | the whole text, chapters, macros and layout (preamble at the top) |
| `buttons.tex` | Appendix A, the list of buttons (generated, see below) |
| `zibzo-manual-pt.tex`, `buttons-pt.tex` | the Portuguese version (descriptions of `buttons.tex` translated by hand) |
| `zibzo.ist` | index style (letter headings) |
| `img/` | screenshots used in the text |
| `icons/` | the icon of each button, as in the help page |
| `screenshots/` | the scripts that took the screenshots |

Useful macros: `\btn{Icon_file}{Name}` (a button with its icon, indexed), `\keys{Ctrl+Z}`, `\ui{Label}`,
`\term{word}` (italic and indexed), `\shot[width]{image}{caption}{label}`, and the boxes
`\begin{tip}...\end{tip}`, `\begin{note}...\end{note}`. Add `\index{...}` anywhere for the index.

## Retaking the screenshots

The scripts drive the real app with Playwright (Chromium), at 1440×900 and 2× pixel density:

```
cd colab/public && python3 -m http.server 8000   # in one terminal (the app, no server; use localhost, not [::])
cd colab && node server.mjs                      # only for the collab shot: ZBASE=http://localhost:3000/ node s3.cjs collab
cd colab/manual/screenshots && mkdir -p ../shots ../icons-new
node s1.cjs && node s2.cjs && node s3.cjs && node s-styles.cjs && node s-text.cjs && node s4.cjs   # write ../shots/*.png
python3 crop.py && python3 crop4.py              # cut them into ../img and ../../../docs/screenshots (README)
node help-local.cjs                              # icons and help-local.json; then: python3 gen-buttons.py
```

Each script takes an optional comma-separated list of scenes (`node s4.cjs lens,mystuff`). `s4.cjs` (start screen,
lens, My Stuff, object buttons, magnets, images, pen tips, tilings, help header, drag-out labels) needs three sample
files in `shots/`: `img-a.png`, `img-b.jpg` and `img-c.pdf` (any small images; the manual uses `img/example-flag.pdf`
as the PDF). `crop4.py` lists every image of `img/` with its crop box. The demo drawing
(the charged sphere) is built by `demo.cjs`. The images in `img/` were converted to JPEG where large, to keep
the PDF near 6 MB (it is stored offline by the app).
