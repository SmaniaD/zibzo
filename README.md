<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="colab/public/icons/zibzo-logo-white.svg">
    <img src="colab/public/icons/zibzo-logo.svg" alt="zibzo" width="240">
  </picture>
</p>

<p align="center">
  A vector drawing editor for figures: shapes, arrows, LaTeX formulas, styled text,
  images, tilings, lenses and masks, exported to SVG, PDF, EPS, TikZ, LaTeX, PNG and JPG.
</p>

<p align="center">
  <a href="https://smaniad.github.io/zibzo/"><b>▶&nbsp; Open zibzo in your browser: smaniad.github.io/zibzo</b></a><br>
  <sub>Nothing to install, no account, no server. Works offline after the first visit.</sub>
</p>

<p align="center">
  📖 User manual (PDF):
  <a href="https://smaniad.github.io/zibzo/zibzo-manual.pdf"><b>English</b></a> ·
  <a href="https://smaniad.github.io/zibzo/zibzo-manual-pt.pdf"><b>português</b></a>
</p>

<p align="center">
  <img src="docs/screenshots/overview.jpg" alt="zibzo with a drawing: a charged sphere with gradient fill, field lines, a hatched plate and a LaTeX formula" width="800">
</p>

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/selection.jpg" alt="Selected circle with gradient handles, the Info panel and the Styles panel"></td>
    <td width="33%"><img src="docs/screenshots/pen-tips.jpg" alt="Pen tips: round, fountain pen, brush, marker, pencil and highlighter"></td>
    <td width="33%"><img src="docs/screenshots/images.jpg" alt="Images pasted into a drawing, one rotated with a dashed frame, and a PDF page"></td>
  </tr>
  <tr>
    <td align="center"><sub>Styles, gradients, exact position fields</sub></td>
    <td align="center"><sub>Pen tips</sub></td>
    <td align="center"><sub>Images and PDF pages</sub></td>
  </tr>
  <tr>
    <td width="33%"><img src="docs/screenshots/lens.jpg" alt="A lens bending a hatched rectangle, a dotted ellipse and a text through a violet grid"></td>
    <td width="33%"><img src="docs/screenshots/tilings.jpg" alt="Shapes filled with a tiling: a bird motif repeated by a wallpaper group, with light and shade"></td>
    <td width="33%"><img src="docs/screenshots/textures.jpg" alt="The fifteen textures: stippling, halftone, hand-drawn, engraving, weave, wood, marble and others"></td>
  </tr>
  <tr>
    <td align="center"><sub>Lenses bend anything</sub></td>
    <td align="center"><sub>Tilings with the 17 wallpaper groups</sub></td>
    <td align="center"><sub>Textures</sub></td>
  </tr>
</table>

<p align="center"><b>Examples made with zibzo</b></p>

<table>
  <tr>
    <td width="20%"><img src="docs/examples/dots.jpg" alt="Colored dots on a dark grid, with a round window of stars and crosses"></td>
    <td width="20%"><img src="docs/examples/space.jpg" alt="A small blue spaceship near a big orange planet with stripes"></td>
    <td width="20%"><img src="docs/examples/star.jpg" alt="An eight-pointed star with a giraffe-like orange texture"></td>
    <td width="20%"><img src="docs/examples/vases.jpg" alt="Five tall patterned vases on a flower-patterned box, blue background"></td>
    <td width="20%"><img src="docs/examples/symbols.jpg" alt="LaTeX symbols with patterns and outlines: an integral, a square root, a big N, over a checkered gradient"></td>
  </tr>
  <tr>
    <td align="center"><sub>Dots</sub></td>
    <td align="center"><sub>Space</sub></td>
    <td align="center"><sub>Star</sub></td>
    <td align="center"><sub>Vases</sub></td>
    <td align="center"><sub>Symbols</sub></td>
  </tr>
</table>

<p align="center">
  © 2026 Daniel Smania · <a href="LICENSE">MIT License</a> · <a href="THIRD-PARTY-NOTICES.md">third-party notices</a>
</p>

## The standalone app (no server)

The easiest way to use zibzo is the static site, <https://smaniad.github.io/zibzo/>. It
runs entirely in the browser (Chrome, Edge, Firefox, Safari; Mac, Windows, Linux, iPad,
Android):

- **Installable** as an app: the install icon in Chrome / Edge, *Add to Dock* in Safari,
  *Add to Home Screen* on iPad / iPhone.
- **Works offline**: code, fonts and MathJax are kept by the browser; new versions arrive on
  the next visit with internet.
- **Drawing library** inside the browser (*Drawings* button): previews, new, open, rename,
  duplicate, trash for 30 days, open `.zibzo` files, back up everything as a `.zip`.
- **Several tabs** (or app windows) of the same drawing stay in sync; if the leading tab
  closes, another takes over.
- **Cloud saving** to **GitHub** and **Dropbox**, with auto-save, straight from the browser.
- **Exports**: zibzo file, SVG (levels as Inkscape layers), vector PDF (fonts embedded), EPS,
  TikZ, standalone LaTeX, LaTeX + PSfrag, PNG and JPG (1× and 3×, transparent PNG). The
  manual has a table of what each format can and cannot keep.
- **Drawing tools**: pen with **pen tips** (round, fountain pen, pressure brush, marker,
  pencil, highlighter), lines and arrows (straight, curved, thick) whose ends **link to
  shapes** with magnets, rectangles, ellipses, regular polygons and stars, polylines, Bézier
  curves with point editing and **Simplify** (fewer points, same curve).
- **Text and formulas**: text in 11 font families, bold and italic, alignment and wrapping,
  inline `$...$` LaTeX formulas inside a sentence, and LaTeX formulas on their own (MathJax).
  Texts and formulas take fills, gradients, patterns and outlines, and convert to shapes.
- **Styles**: solid or gradient fills (with *Reverse colors*), patterns with light and shade,
  **15 textures** (stippling, halftone, engraving, wood, marble, leather, bark...), pattern
  noise, separate opacity for stroke, fill and pattern, line types with adjustable dashes,
  background color of the drawing.
- **Tilings**: draw one piece and zibzo repeats it with any of the **17 wallpaper groups**
  (mirrors, turns, glides), live, as the pattern of any shape. *Tiling to shapes* and
  *Pattern to shapes* turn them into ordinary shapes.
- **Lenses**: bend any object, group or the whole drawing through a grid (arc, bulge, wave,
  perspective, or by hand) without changing it; **surface lenses** add noise, dew drops or
  pores. Lenses go into every export and can be baked into plain curves.
- **Masks**: show only what is inside a shape (or, inverted, cut a hole), with an optional
  soft edge and fade; nothing is cut, the objects stay editable underneath.
- **Your own buttons**: *Copy style* makes style buttons, *Copy object* makes object buttons
  that stamp copies, tilings get buttons too; new ones go to the *My Stuff* palette, and
  they are saved inside the drawing.
- **Images**: paste or drop PNG and JPG (the Image button also takes a PDF page or an SVG as
  a picture); they go into every export (and bend with a lens).
- **Vectorize**: trace an image into editable shapes (black and white, stacked colors, or
  center-line strokes for sketches), with brightness, contrast, blur and threshold filters and
  a live preview; zibzo's own tracer follows Potrace's method and runs in the browser.
- **Import from other programs**: SVG, PDF, Illustrator (.ai) and xfig (.fig) drawings come
  in as editable shapes, dropped, pasted or from Open: paths, colors, gradients, dashes, arrows,
  groups and xfig fill patterns; PDF texts stay editable text and LaTeX formulas come in as
  exact outlines.
- **Organizing**: levels, groups inside groups, lock, live unite / intersect / subtract with
  a construction tree, align and distribute, smart guides, snap to grid, exact position and
  size fields, open a group alone.
- **Clipboard and drag-out**: copy and paste with other programs (PNG out, plus SVG in
  Chrome and Edge; images, SVG and PDF drawings and text in; editable objects between drawings and
  computers); drag a selection out as PDF, EPS, PNG, TikZ, PSfrag and more, straight into
  another program.
- **Touch and pen** friendly (two-finger zoom, pen eraser), movable palettes that dock as
  edge tabs, themes, a help page and a user manual
  ([English](https://smaniad.github.io/zibzo/zibzo-manual.pdf), [português](https://smaniad.github.io/zibzo/zibzo-manual-pt.pdf)).

What it does not do: real-time collaboration between devices or people. For that, use the
server version below.

## The collaborative version (with the server)

The same files also run with a small Node server (Node 18+, no `npm install`): everyone on
the local network edits the same drawing at the same time.

```
cd colab
node --watch server.mjs
```

Then open <http://localhost:3000> (or the `http://192.168.x.x:3000` address the server
prints, on a tablet on the same wi-fi).

## More

- [colab/README.md](colab/README.md): full documentation (every tool, export formats,
  GitHub and Dropbox saving, how collaboration and LaTeX work, files).
- [colab/manual/](colab/manual/): LaTeX source of the user manual.
- The site is published by GitHub Actions (`.github/workflows/pages.yml`) from
  `colab/public` on every push to `main`.

## License

zibzo is released under the [MIT License](LICENSE), © 2026 Daniel Smania. Bundled
components keep their own licenses; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
