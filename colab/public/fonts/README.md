# zibzo fonts

Fonts that come with the editor, so the screen, the PNG, the SVG, the PDF and the EPS show the same letter.
Built by `tools/build-fonts.py` from the TeX Live fonts and the URW base 35.

| Files | Font | Source | License |
|---|---|---|---|
| `palatino-*` | TeX Gyre Pagella (Palatino) | TeX Gyre, GUST e-foundry | GUST Font License |
| `bookman-*` | TeX Gyre Bonum (Bookman) | TeX Gyre | GUST Font License |
| `schoolbook-*` | TeX Gyre Schola (New Century Schoolbook) | TeX Gyre | GUST Font License |
| `avantgarde-*` | TeX Gyre Adventor (Avant Garde) | TeX Gyre | GUST Font License |
| `chancery-r` | TeX Gyre Chorus (Zapf Chancery) | TeX Gyre | GUST Font License |
| `lmodern-*` | Latin Modern Roman 10 | GUST e-foundry | GUST Font License |
| `outline-sans-*`, `outline-serif-*`, `outline-mono-*` | TeX Gyre Heros, Termes, Cursor (Helvetica, Times, Courier) | TeX Gyre | GUST Font License |
| `symbol.otf`, `greek.otf` | Standard Symbols PS (Symbol) | URW base 35 | AGPL-3 with font exception |
| `dingbats.otf` | D050000L (Zapf Dingbats) | URW base 35 | AGPL-3 with font exception |

Suffixes: `-r` regular, `-b` bold, `-i` italic, `-bi` bold italic.

- `.otf`: only the Latin letters (Latin-1 and the Windows-1252 extras), without kerning or ligatures,
  so the screen and the PDF give the same widths. The PDF carries the CFF from inside the file.
- `.pfa`: the same font as Type 1, with only those letters, to go inside the EPS.
- `outline-*.otf`: only for "Convert to shapes" (text becomes a shape): the letter outlines of
  Helvetica, Times and Courier, which on screen and in the PDF are the system / PDF standard fonts.
- `greek.otf`: the Symbol glyphs with their real Unicode (α, ∑, ≤), fallback for the other fonts.

The GUST Font License is LPPL 1.3c (text in `GUST-FONT-LICENSE.txt`); it asks, without requiring, that
modified versions have a different file name (here the files have names of their own; the fonts'
internal names are the originals, except `greek.otf`, renamed zibzoGreek). The URW fonts are AGPL-3 with the exception that allows
embedding them in PDF and PostScript documents: https://github.com/ArtifexSoftware/urw-base35-fonts
