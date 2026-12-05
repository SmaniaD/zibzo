<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/icons/zibzo-logo-white.svg">
    <img src="public/icons/zibzo-logo.svg" alt="zibzo" width="240">
  </picture>
</p>

# zibzo — vector drawing editor

© 2026 Daniel Smania · [MIT License](../LICENSE) · bundled components: [third-party notices](../THIRD-PARTY-NOTICES.md)

A vector drawing editor for figures: shapes, arrows, LaTeX formulas, styled text and
images, exported to SVG, PDF, EPS, TikZ, LaTeX, PNG and JPG.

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
  <img src="../docs/screenshots/overview.jpg" alt="zibzo with a drawing: a charged sphere with gradient fill, field lines, a hatched plate and a LaTeX formula" width="800">
</p>

<table>
  <tr>
    <td width="33%"><img src="../docs/screenshots/selection.jpg" alt="Selected circle with gradient handles, the Info panel and the Styles panel"></td>
    <td width="33%"><img src="../docs/screenshots/pen-tips.jpg" alt="Pen tips: round, fountain pen, brush, marker, pencil and highlighter"></td>
    <td width="33%"><img src="../docs/screenshots/images.jpg" alt="Images pasted into a drawing, one rotated with a dashed frame, and a PDF page"></td>
  </tr>
  <tr>
    <td align="center"><sub>Styles, gradients, exact position fields</sub></td>
    <td align="center"><sub>Pen tips</sub></td>
    <td align="center"><sub>Images and PDF pages</sub></td>
  </tr>
</table>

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
- **Exports**: zibzo file, SVG (levels as Inkscape layers), vector PDF, EPS, TikZ, standalone
  LaTeX, LaTeX + PSfrag, PNG and JPG (1× and 3×, transparent PNG).
- **Drawing tools**: pen with **pen tips** (round, fountain pen, pressure brush, marker,
  pencil, highlighter), lines, arrows (straight, curved, thick), rectangles, ellipses,
  polygons, Bézier curves with point editing, text in 11 font families, LaTeX formulas.
- **Styles**: solid or gradient fills, patterns, outlined and filled text, line types with
  adjustable dashes, copy style, saved style buttons.
- **Images**: paste or drop PNG, JPG or the first page of a PDF; they go into every export.
- **Organizing**: levels, groups, lock, unite / intersect / subtract, align and distribute,
  smart guides, snap to grid, exact position and size fields.
- **Touch and pen** friendly (two-finger zoom, pen eraser), movable palettes that dock as
  edge tabs, themes, a help page and a user manual
  ([English](https://smaniad.github.io/zibzo/zibzo-manual.pdf), [português](https://smaniad.github.io/zibzo/zibzo-manual-pt.pdf)).

What it does not do: real-time collaboration between devices or people. For that, run the
server below. Details of the standalone mode are in
[zibzo without a server](#zibzo-without-a-server-the-app).

## The collaborative version (with the server)

`node server.mjs` on a computer: everyone on the network edits the same drawing at the same
time. It uses the same files as the app.

The whole interface is SVG, in the style of the prototype (`../moving-2022-02-28.html`):
strips of 50×50 buttons with the orange→yellow gradient, blue when active, and caps
at the ends to drag, collapse and flip them.

### Run the server

You only need Node 18 or newer. There is no `npm install`.

```
cd colab
node --watch server.mjs
```

`--watch` makes the server restart by itself when the project files change (the
drawing is saved first, and open pages reconnect). Plain `node server.mjs` also works,
but after updating the files you must stop it with Ctrl+C and start it again: a server
still running old code rejects what it does not know yet. When that happens the editor
says so — the dot next to the room name turns orange and the text reads
"restart the server".

- on this computer: <http://localhost:3000>
- on a tablet (same wi-fi): the `http://192.168.x.x:3000` address the server prints at startup
- another port: `PORT=8080 node --watch server.mjs`

Each drawing is a **room**: `http://localhost:3000/?room=class-1`. Everyone who opens
the same address edits the same drawing. To test alone, open two windows.

The server accepts anyone on the local network, with no password — it is a test version.

## zibzo without a server (the app)

Open <https://smaniad.github.io/zibzo/> (or serve `public/` with any static server on
`https` or `localhost`). Nothing to install, but it can be installed:

- **Chrome / Edge (Mac, Windows, Android):** the install icon in the address bar, or
  *Drawings* (the four-squares button) → *Install zibzo as an app*.
- **Safari on Mac:** File → *Add to Dock*. **iPad / iPhone:** Share → *Add to Home Screen*.

After the first visit everything (code, fonts, MathJax) is kept by the browser, so it opens
and works offline. When a new version is published, the next visit with internet picks it up.

- **Drawings** button: the drawings on this device, with a preview. *New drawing*, *Open*,
  *New tab*, *Rename*, *Duplicate*, *Download* (`.zibzo`), *Delete* (to a trash kept for 30
  days), *Open files as new drawings* (`.zibzo` and old `.mexendo`), *Back up all* (a `.zip`
  of `.zibzo` files).
- Each drawing is a room, `?room=<name>`, saved in the browser (IndexedDB) on every change.
- **Several tabs** (or app windows) of the same drawing edit it together, as with the server:
  one tab is the leader and keeps the drawing; if it closes, another takes over at once.
  This needs `https` or `localhost` (Web Locks); elsewhere each tab is on its own and the
  editor says so.
- **GitHub and Dropbox** work the same as with the server (they are called from the browser).
  The settings are per site, so paste the token / App key once on the new address, and add
  `https://smaniad.github.io/zibzo/` to the Dropbox app's redirect URIs. Auto-save runs in
  one tab only; if it closes, another tab takes over.
- **Keep copies elsewhere.** The browser may erase site data when it runs short of space,
  and Safari erases data of sites that were not installed after 7 days without a visit. The
  editor asks the browser to keep the drawings and tells you in *Drawings* whether it agreed.
  Installing the app, saving to the cloud, or *Back up all* keeps you safe.
- Not available without the server: collaboration with other devices or people, and the
  `/api/room/...` addresses (the download button still exports everything).

`?mode=local` forces this mode on the server's address too (useful for testing);
`?mode=server` forces the other one.

### Publishing

`.github/workflows/pages.yml` publishes `colab/public` to GitHub Pages on every push to
`main` that touches it. Once: Settings → Pages → *Source: GitHub Actions*. The site address
is `https://<user>.github.io/<repository>/`, so the repository is named `zibzo`. Before
publishing, the workflow runs `node colab/tools/build-sw.mjs`, which writes the file list
and version into `public/sw.js` (the offline copy).

## Where the drawing lives (with the server)

- `data/<room>.json` — written by the server on every change (atomic file replace)
- `http://localhost:3000/api/room/<room>.svg` — the drawing as plain SVG (each level becomes a `<g>`, which Inkscape reads as a layer)
- `http://localhost:3000/api/room/<room>.pdf` and `.eps` — the same drawing as vector PDF and as encapsulated PostScript
- `http://localhost:3000/api/room/<room>.tikz` and `.tex` — as a TikZ picture and as a standalone LaTeX file
- `http://localhost:3000/api/room/<room>.json` — the document
- the download button on the actions strip — saves the drawing on the device, in the format you pick (see below)

Without `?room=`, the editor shows the start screen ("What are we drawing today?",
`editor/home.js`): create a drawing (an empty name gives `draw` + 6 random digits, e.g.
`draw483920`), continue a recent one, or open one from this device, GitHub / Dropbox or a
file. "Close this drawing" (Open menu) comes back to it. No room is opened behind it.
`main`, the old default room (once called `principal`), still opens with `?room=main`, and
old `?sala=` / `?foco=` links keep working.

## Using it

| | |
|---|---|
| **Tools** | select/move, pan, pen, eraser, line, arrow, rectangle, circle/ellipse, polyline/polygon, Bézier curve, text, LaTeX formula |
| **Shapes** | drag on the drawing; or drag the shape's **button** out of the strip and drop it on the drawing (as in the prototype). Shift = square / circle / 15° angles |
| **Arrows** | the arrow button (key A). While the arrow tool is active, or a line or arrow is selected, the **Info** panel appears with its options: which ends have a head (end, start, both, none); the head shape (open, filled triangle, diamond, dot, bar); the body — thin, or **thick**: a closed outline whose stroke, color, fill and fill type come from the Styles panel, with a body-width slider; the **head size** — a slider from 40% to 300% that sets how big the head is relative to the stroke (in a thick arrow, relative to the body), without changing the line itself; and the path — straight, curved or circular (an arc through the two ends). With one line or arrow selected, drag the round handle in the middle to bend it by hand; near the straight line it snaps back to straight. A plain line also opens the panel, so it can get heads later. **Frame:** a selected line or arrow also gets the usual frame, lying along it: the round handle on the stalk rotates it (Shift = 15° steps); the side handles along it stretch its length; the side handles across it widen a thick body or deepen a curve; a corner does both (Shift = same proportion). The two blue dots are the ends, which still drag freely |
| **Snap to grid** | the button with a dot on a grid crossing, next to the grid button. Each tap switches: off → small squares (8) → large squares (80) → off; the button is blue while it is on. With it on, vertices only stop on grid crossings: the corners of a new rectangle or ellipse box, both ends of a line or arrow, Bézier anchor points, the side you pull when resizing, and an end you drag. Moving snaps the first vertex (the start of a line, or the top-left corner of the selection); the arrow keys move one square at a time. Shift on a line keeps the 15° angle instead of the grid. A rotated object, the arrow frame and the pen are not snapped. The choice is yours alone and is stored in this browser; hiding the grid does not turn it off |
| **Selection** | tap an object's stroke; drag on empty space to select by area. Square handles resize, the round handle rotates. Double-tap a text to edit it |
| **Polyline / polygon** | the zigzag button (key Y). Each tap adds a corner; dragging while placing only adjusts where the corner goes. Tap the last point again (or Enter) to finish an open polyline; tap the first point to close it into a polygon, which can be filled. Shift keeps the stretch at a multiple of 15°. Backspace removes the last point, Esc cancels |
| **Bézier curve** | the curve button with two small squares (key B). Each tap adds a corner point; tap-and-drag adds a smooth point, pulling its handles. Finishing, closing and cancelling work as in the polyline; a closed curve can be filled |
| **While placing points** | the **Info** panel shows Finish, Close shape, Undo point and Cancel, so none of this needs a keyboard |
| **Editing points** | works on polylines, polygons, Bézier curves and **pen strokes**. Select the shape and tap *Edit points* in the Info panel, or double-tap it with the arrow tool. Drag a point to move it; drag a round handle to bend the curve (the opposite handle follows; Alt frees it). The Info panel then has: **Add point** (in the middle of the stretch after the highlighted point; or double-tap the line exactly where you want it), **Remove point** (the highlighted one; also Delete, or the small red circle with a minus sign that appears beside the highlighted point), **Corner ↔ smooth** (or double-tap the point), **Close / Open shape**, and **Done** (or Esc, or a tap outside). A polyline is a curve whose points are all corners, so any corner can be made smooth later. **Pen strokes:** a stroke has hundreds of points, so the first time you edit it, it is turned into a curve with a few points that follows it within about 1.5 px on screen; that is one undo step, and from then on it is an ordinary curve |
| **Position and size** | with something selected, the **Info** panel starts with number fields: **X** and **Y** (the top-left corner of the straight box around the selection, in px; Y grows downward), **∠** the angle in degrees, and **W** / **H** width and height (of the object's own box before rotating; several objects or a group: the frame around them). A line or arrow shows **L**, its length, instead. **Lv** is the level of the selection (1 = the front; a dash if it is spread over several): type another number to move the selection to that level. Tap a field and type a number or a small sum (`120+15`, `1,5*40`); Enter applies, Tab goes to the next field, Esc cancels. Each change is one undo step and everyone in the room sees it. Width and height follow the same rules as the handles: text, the closed padlock on the frame and a selection with something rotated change both together; the top-left corner stays put. On a loose selection of several objects the frame is always straight, so the angle typed rotates all of them by that much |
| **Align and distribute** | with two or more objects selected (a group counts as one), the Info panel shows six buttons: align left edges, centers, right edges, top edges, middles, bottom edges, all against the box around the selection. With three or more, two more buttons space them evenly, horizontally or vertically: the first and last stay and the ones in between get the same gap |
| **Lock an object** | the closed padlock button (Ctrl+Shift+L) locks the selection: the object stays in the drawing and in the exports and can still be selected with a tap, but nothing about it can change (move, resize, rotate, style, delete, eraser). Its frame has no handles and an orange closed padlock in the corner; the Info panel shows an orange "Locked" bar with its position and size, read only. Dragging on it draws a selection box instead of moving it; Ctrl+A and selecting by area skip it; a copy comes out unlocked. To unlock, tap the padlock (on the frame, in the Info panel, or the palette button); with nothing selected the button unlocks everything. You can also drag the padlock button onto an object: a free one is locked (with its group), a locked one is unlocked. Locking is saved with the drawing, so everyone in the room sees it (to lock a whole level, use the padlock in the Levels panel) |
| **Help** | the **?** button (or the `?` key) opens a page with every button (icon, name and what it does), the keyboard shortcuts and the touch and pen gestures. A link at its top opens the **user manual**, `public/zibzo-manual.pdf` (a LaTeX document: source and instructions in `manual/`). **Button names:** the checkbox at the top of the help, or "Show button names" in the theme menu, writes a short name under each icon (useful on a tablet, where hovering shows nothing); the choice is stored in this browser. The first time zibzo opens in a browser, a message points to the help |
| **Groups** | select two or more objects and tap group (Ctrl+G); ungroup is Ctrl+Shift+G. Tapping any object of a group selects all of it, and the group moves, resizes, duplicates and deletes as one (the eraser takes the whole group too). Grouping a group with other objects gives a single group. In the exported SVG each group is a `<g>` |
| **Unite, intersect, subtract** | select two or more shapes (rectangles, also with rounded corners, ellipses, closed curves and thick arrows, rotated or not) and tap one of the three buttons with two overlapping squares: **unite** (Shift+U) merges them, **intersect** (Shift+I) keeps only where they all overlap, **subtract** (Shift+S) cuts the shapes in front out of the one at the back. The result is one closed Bézier curve, with the stroke and fill of the back shape, in the stacking place of the front one; it can have holes and separate pieces. **The shapes used are kept inside it** (hidden): moving, rotating, resizing, flipping, copying or deleting the result takes them along. **Edit shapes** in the Info panel (or a double-tap on the result) opens them in another tab, drawn as blue outlines over the faint result, with the **Shapes** panel: the shapes from front to back, each with an eye (leave it out of the result for now) and its operation on the shapes below it (the bottom one is the base); up / down change the order, the bin removes one, *Highlight selected shape* fades the others. Move, resize, rotate or edit the points of a shape there and the result is redone at once, for everyone. Combined shapes can be combined again (with basic shapes or with each other); the Shapes panel then shows the whole construction tree: the triangle opens a combined shape to show the shapes inside it, and tapping any row, at any depth, opens that level for editing in the same tab (the row of the level being edited has an orange edge; *Result* goes back to the top). A double-tap on a combined shape on the canvas opens its level too. Between each shape and the ones below it in the same level, a blue symbol (∪ unite, − subtract, ∩ intersect, ⊕ exclude) shows the operation — each shape acts on the result of everything below it, so the tree is binary and is drawn that way: with shapes A, B, C in a level, the result is A op (B op C), and each symbol is a node with exactly two branches (its shape above, and the next node or the base below); tap the symbol to open a small chooser with the four operations and pick one. New shapes drawn in the tab go to the top of the open level. **Drag a shape by its dotted handle onto another shape** to pair them in a new branch, in the place of the one below (then tap the symbol between them to choose the operation); dropped on *Result*, it goes to the top of the outer level. The **Result** panel beside it shows the whole result in miniature while you edit; drag its bottom-right corner to make it bigger or smaller (the size is remembered in this browser). The Shapes panel resizes the same way: drag its right edge to make it wider, its bottom edge to show more rows of the tree at once, or the corner for both. The shapes stay lined up against the right edge with a fixed width, and all the rest of the width goes to the tree, one band per depth: the wider the panel, the longer the branches and the bigger the operation symbols. A rectangle or ellipse stretched at a slant (the result rotated, then stretched) becomes a curve. **Separate** gives the shapes back as ordinary objects; **Make plain curve** keeps only the result. Each operation is one undo step. Text, formulas, pen strokes and open curves are not combined. The geometry is done by Paper.js, loaded only the first time someone uses these buttons |
| **Open in another tab** | select an object (or a group) and tap the arrow-out-of-a-square button: a browser tab opens showing only it, in the same room — what you change there shows up at once in the whole drawing and for everyone else. Everything drawn in that tab joins the object's group (the group is created the first time) and stays next to it in the stack. In there, the group's members are edited one by one; "bring to front" and "send to back" act inside the group; the download button exports only what is open. The blue notice at the bottom goes back to the whole drawing. The address is `?room=name&focus=<id>` |
| **Images** | paste one (Ctrl+V: a screenshot, an image copied elsewhere, or a PNG/JPG/PDF file copied in the file manager), drop image files on the drawing, or tap the **Image** button (picture icon) to choose files. A PDF gives its first page, drawn at ~300 dpi by pdf.js (`public/vendor/pdfjs`, loaded only when needed) with a transparent background, at the size of the page. All in the browser, with or without the server. An image is an object: move, resize (the proportions padlock starts closed), rotate, flip, levels, lock, duplicate, copy and paste (also into another drawing), Info fields. The Styles panel gives it a **frame** (stroke color, thickness, line type; Opacity has the tabs *Image* and *Frame*); Copy style carries it. The Info panel shows the stored size and has *Original proportions* and *Save image file*. Storage: `doc.images` keeps each image once (id = hash of its content; op `img`), at most 2400 px and ~4.5 MB (photos as JPEG); images no object uses are dropped when the drawing is loaded again. Exports: SVG/PNG/JPG embed it; PDF and EPS too (JPEG as is, PNG as Flate pixels; in EPS a PNG's transparency becomes a cut-out at 50%); TikZ and LaTeX download as a .zip with the image files and `\includegraphics` |
| **Formulas** | the Σ button (key M): tap the drawing and type LaTeX; the formula appears below the box as you type, and errors show in red. Tap outside (or Ctrl+Enter) to confirm, Esc to cancel. Double-tap a formula to edit its code. Its color is the stroke color; its size is the thickness slider or the handles |
| **Styles** | the look of what you draw, in sections: **Colors**, one color grid whose tabs choose which color it changes (*Stroke*, *Background* or, with a gradient, *Start* ⇄ *End*, and *Pattern*); **Thickness**, with tabs *Stroke* and *Pattern* (prop `hw`, pattern line width in px; 0/absent = automatic from the spacing); **Fill**, with the background (solid color, linear or radial gradient), the pattern on top and its spacing slider; **Line type**; and **Opacity**, one slider with tabs *Stroke*, *Fill* (background) and *Pattern* (props `so`, `fa`, `pa`, 0 to 1, multiplying the old whole-object `op`; a drawing with only `op` looks as before, and touching a tab moves `op` into the three). With something selected, changes apply to the selection. For text, the thickness slider is the font size. **Collapsible sections:** tap a section title to collapse or expand it; a collapsed section keeps its title and a short summary of the current value (color swatches, gradient and pattern, thickness with a sample line, line type, opacity), so the panel gets shorter. Which sections are collapsed is remembered in this browser. **Patterns** (rectangle, ellipse, closed curve, thick arrow): hatch leaning either way, horizontal, vertical, cross hatch, grid, checkerboard, dots or zigzag, in their own color, spacing 3 to 60 px; the pattern moves and rotates with the object. **Line types:** solid; dashed normal, long, short and spaced; dotted normal and spaced; dash-dot; dash-dot-dot; long-short dashes |
| **Levels** | every object is on a level: **1 is the front; the larger the number, the further back**, and the drawing is painted in that order. The panel lists the levels; the active level (blue) is where you draw, and it follows what you select. Eye = hide, padlock = lock. Below: new level (created at the back); up / down arrow = move the selection one level forward / back (PageUp / PageDown) — past the last one, the next level is created; with nothing selected, the whole active level swaps with its neighbour; move the selection to the active level; delete the level. Inside one level the order is still the one set by "front" and "back" |
| **Highlight a level** | the "Highlight this level" button in the Levels panel: the active level stays normal and the others are dimmed (more transparent and greyer) and do not respond to taps, the eraser or selection. The slider that appears sets how much they dim, from fully visible with all their colors (0%, just locked) to completely invisible (100%). Tapping another level moves the highlight to it. It only affects your screen: it does not change the drawing or lock anything for other people, and turning it off puts everything back |
| **Palettes** | drag by a cap to move; tap the cap with the arrow to collapse, the one with two arrows to flip (vertical ↔ horizontal). **Hold a button** (half a second) and drag to take it to another palette or reorder it; dropped on empty space it becomes a new palette. A palette left without buttons disappears. **Hold a cap** for the menu: new palette, delete this palette (its buttons go to another one), restore the originals. The arrangement is stored in this browser and comes back the same next time |
| **Background** | the button with a half-filled sheet, next to the grid button, opens the background colors of the drawing: transparent (shown as a checkerboard), eight colors, and the rainbow tile for any other color. The background belongs to the drawing, not to you: everyone in the room sees it change, it is one undo step (picking a color in the system color picker is a single step too), it is saved with the drawing and it goes into every export (see below). On a dark or middle background the grid switches to lighter or darker lines so it stays visible. A drawing where no background was ever chosen keeps the old white paper and exports exactly as before |
| **Themes** | the half-filled circle button opens the list of interface themes: Dark (the default), Professional (white and grey buttons, navy when active), Pastel and Ocean. **A theme never changes the drawing:** the paper, the grid and the colors of the objects look exactly the same in all of them; only the buttons, panels, labels and the color of the selection frame change. The choice is stored in this browser and other people keep theirs. A theme is one block of CSS variables at the top of `public/index.html`, so adding another is a matter of copying a block and adding its name to `THEMES` in `public/editor/theme.js` |
| **Tablet** | two fingers: zoom and pan. Once a pen touches the screen, the finger only pans (the hand button turns that off/on). The pen's eraser end erases |
| **Keyboard** | V H P E L A R O Y B T M = tools · Ctrl+Z / Ctrl+Shift+Z · Ctrl+C/V/D/A · Ctrl+G / Ctrl+Shift+G · Ctrl+Shift+L lock · `?` help · Shift+H / Shift+V flip · Shift+U / Shift+I / Shift+S unite, intersect, subtract · Delete · arrows nudge · `[` `]` order · PageUp / PageDown level · `+` `-` `0` zoom · Ctrl+wheel = zoom · space = pan |
| **People** | bottom left: the room and who is online. Tap the room name to copy the link; tap your own dot to change your name |

## Export formats

**Background.** When a background color was chosen, every format gets it as a rectangle
the size of the page, behind everything (in the SVG it is `<rect id="background">`, outside
the levels). With **transparent**, nothing is painted behind the drawing: SVG, PDF, EPS,
TikZ and PNG come out transparent; JPG has no transparency, so it comes out white. With no
choice ever made (older drawings), the formats behave as they always did: SVG, PDF, EPS and
TikZ without a background, PNG and JPG on white.

The download button opens a list: the zibzo file, SVG, PDF, EPS, TikZ, LaTeX, PNG, PNG 3×, JPG, JPG 3×, and PNG 3× with a transparent background. Every format
has the same box as the SVG (the drawing plus a 20 px margin), so they overlay exactly.

- **zibzo file** (`.zibzo`; old `.mexendo` files still open) — the drawing itself, complete and editable: every object,
  level, group and formula, as JSON (`{ format, version, room, saved, doc }`). It is the
  format for keeping a copy or sending a drawing to someone else who uses zibzo. To open
  one, use the **open file** button (the arrow pointing up, next to the download button) or
  drag the file onto the drawing. Opening *adds* the file's drawing to the current one — in
  an empty room that gives exactly the drawing of the file. Everything gets new identifiers,
  so opening the same file twice gives two copies; groups stay groups; level N of the file
  goes to level N here, and missing levels are created at the back. The file is checked
  like anything that reaches the server: objects that are not valid are left out. The
  `.json` from `/api/room/<room>.json` opens the same way.
- **PDF** — vector, written directly from the drawing (`public/export.js`, no library).
  The page is exactly the size of the drawing: 1 px of the SVG = 0.75 pt, the same physical
  size. Shapes, arrows, dashes, hatch fills (real tiling patterns), rotation, opacity (a
  transparency group per object, like the SVG) and LaTeX formulas (outlines) are the same
  as in the SVG. Text is real text (selectable, searchable) in the standard Helvetica.
- **EPS** — encapsulated PostScript, level 2, with the same shapes and the same bounding
  box. PostScript has no transparency: an object with opacity comes out in its color mixed
  with the background color (white if none was chosen), so it no longer shows the objects
  underneath.
- **TikZ** (`.tikz`) — the drawing as a `tikzpicture`, to `\input` in a LaTeX document
  that loads `tikz` (and `amsmath`/`amssymb` if there are formulas). **LaTeX** (`.tex`) — the
  same picture inside a complete `standalone` document that compiles by itself (tested with
  pdflatex and xelatex) into a PDF of exactly the size of the drawing. Big or complicated
  drawings (tilings with light and shade, many shapes) must be compiled with **lualatex**:
  pdflatex and xelatex run out of memory ("TeX capacity exceeded"). In both, the point
  is that **formulas go as their LaTeX code and text as text**, so they are typeset by
  LaTeX in the fonts of the document, instead of being outlines. Shapes, arrows, dashes,
  rotation and opacity (a transparency group) are the same as in the SVG; hatch fills are
  drawn line by line inside the shape, so nothing beyond plain TikZ is needed. Coordinates
  are the px of the drawing (`x=0.75bp, y=-0.75bp`). Notes: a formula is set by real LaTeX,
  so its width can differ a little from the screen (which uses MathJax), and a macro from a
  MathJax extension needs the matching package in your preamble; fonts must be scalable to
  any size (the standalone file loads `lmodern`, and `helvet` so plain text looks as on
  screen). Also at `/api/room/<room>.tikz` and `.tex`.
- **LaTeX + PSfrag** (`.zip` with a `.tex` and an `.eps`) — the drawing as EPS in which each
  line of text and each formula is a short tag (`tx1`, `eq2`, ...), real PostScript text, plus
  a `standalone` document with one `\psfrag{tag}[Bl][Bl]{...}` per tag (color, size and the
  LaTeX code of the formula or the escaped text) and the `\includegraphics` of the EPS. The
  reference point is the start of the baseline, as on screen; rotation is inherited from the
  tag, so it needs no argument. Edit the `\psfrag` lines to tune font, size or position.
  PSfrag needs `latex && dvips && ps2pdf` (not pdflatex; the page comes out with the size of
  the drawing; avoid `dvips -E`). Gradients (PostScript level 3) go through dvips fine.
- **PNG / JPG** — the SVG itself painted by the browser at 1 or 3 points per px, on the
  background of the drawing (white if none was chosen; a transparent background gives a
  transparent PNG and a white JPG). The last item of the list always gives a PNG with a
  transparent background, whatever the background of the drawing, for placing the drawing
  over something else (image viewers with a black background show such a file as if it
  were dark). Sizes are
  reduced automatically if the drawing is too big for the browser. PNG and JPG exist only on
  the button, not in the server address.

Limits of PDF and EPS text: only Latin characters (accents included) — anything else comes
out as "?" — and the font is the viewer's Helvetica, so letter shapes can differ slightly
from the screen. A LaTeX formula has neither limit. Hidden levels are left out.

## Saving figures to GitHub

The cloud button keeps your figures in a GitHub repository of yours, straight from the
browser. Each save is a commit, so every figure has its history there.

1. Create a repository for the figures (it can be private and it can be empty).
2. On GitHub: Settings, Developer settings, Personal access tokens, **Fine-grained tokens**.
   Create one restricted to *only that repository*, with the repository permission
   **Contents: Read and write**. Give it an expiry date.
3. Tap the cloud button and fill in the repository (`user/name`), the folder inside it
   (default `figures`), the branch (empty = the default one) and the token. *Test* checks them.

What the menu of the button does once that is set:

- **Save to GitHub now** — writes `<folder>/<room>.zibzo` (the editable drawing, one
  object per line so that git diffs are readable) and, if the option is on, an SVG copy next
  to it. Nothing is committed when the drawing has not changed.
- **Auto-save every 5 min** — the same, by itself, every five minutes, only when the
  drawing has changed. The button is blue while this is on.
- **Versions of this figure** — the last ten commits of the figure; tapping one opens that
  version in another tab, in a room of its own, without touching the current drawing.
- **Open a figure from GitHub** — lists the figures in the folder and opens the chosen one in
  the room with its name (if that room is empty).

The small dot on the cloud button shows where the figure stands: **green** = what is on
screen is saved on GitHub; **red** = there are changes not saved yet; orange = saving now;
grey = not checked yet (no connection, for example). It turns red as soon as anyone changes
the drawing, and green (with a short pulse) when a save goes through. When the room is
opened, the editor asks GitHub once whether the figure there is the same.

Things to know:

- The token is stored only in this browser (local storage) and is sent only to GitHub. It
  is not sent to the zibzo server and is not written into any exported file. Anyone who
  can use this browser profile can use it — hence the single-repository token with an
  expiry date. *Disconnect* in the settings removes it.
- If the figure on GitHub was changed somewhere else since this browser last saved it (another
  person, another device, or a different figure with the same name), *Save now* asks before
  replacing it, and auto-save does not replace it by itself. The history keeps both anyway.
  When several people edit the same room, it is simplest if only one of them saves to GitHub.
- It stays far below GitHub's limits: a save is at most four requests and two commits.
- In a public repository the figures are visible to everyone.

## Saving figures to Dropbox

The same cloud button can keep the figures in your Dropbox instead. Its settings window has
two choices at the top, **GitHub** and **Dropbox**; the one you save settings for is the one
in use in this browser. The menu, the auto-save and the dot work the same way.

Set it up once:

1. At <https://www.dropbox.com/developers/apps>, *Create app*: **Scoped access**, **App folder**,
   any name. In the *Permissions* tab tick `files.content.write` and `files.content.read` and
   press *Submit*. In *Settings*, add the redirect URI `http://localhost:3000/` (the address of
   the editor, with no `?room=`) and copy the **App key**.
2. In the editor: cloud button, *Dropbox*, paste the App key, choose a folder if you want one.
3. **Connect to Dropbox** takes you to Dropbox and back. It only exists on `https` or
   `localhost`, because Dropbox accepts nothing else as a return address. Anywhere else (a
   tablet at `http://192.168.x.x:3000`), or if the redirect URI is not registered, use
   **Connect with a code**: Dropbox shows a code, you paste it and press *Save settings*.

To spare everyone from typing the App key, write it in `DROPBOX_APP_KEY` at the top of
`public/dropbox.js` (it is not a secret). While the app is in *Development* only your account
can connect; *Enable additional users* in the app's settings lets others in.

What is different from GitHub:

- The figures go to `Apps/<name of the app>/<folder>` in the Dropbox of whoever connects. The
  app cannot see anything else there.
- *Versions of this figure* lists the file's revisions, by date and size: Dropbox has no commit
  message. It keeps revisions for 30 days or more, depending on the plan, not forever.
- There is no token to paste and none that expires: the connection renews itself. It is stored
  only in this browser (local storage) and used only with Dropbox. *Disconnect* removes it and
  tells Dropbox to cancel it.
- The check before replacing a figure that changed elsewhere is the same.

## How collaboration works

The drawing is a document with levels and objects (`public/shared.js`). Every change
is a small operation — create, change properties, delete, and the level operations.

1. Whoever edits applies the change on their own screen at once and sends it to the server.
2. The server validates it, applies operations in arrival order, saves, and relays them to the others.
3. Last write wins **per property**: one person can move an object while another
   changes its color, and both changes stay.
4. While one of your changes has not been confirmed, whatever arrives for the same
   property is ignored (yours arrives later and wins). That is what makes everyone
   end up the same.
5. If the connection drops you keep drawing; when it comes back, what was pending is resent.
6. The cursor and the draft of what each person is drawing are sent separately and are not saved.

Undo is per person: it undoes your actions, not other people's.

## How LaTeX works

MathJax 3 (the one the prototype used) is copied into `public/vendor/mathjax`, so it
works offline. It is only loaded in the browser of whoever uses the Σ tool.

A formula goes into the document in two forms: the LaTeX code (to edit later) and the
finished drawing, as SVG outlines. So people who only look do not need MathJax, and the
SVG exported by the server already contains the formulas. Because that drawing comes
from a browser, the server checks every element and attribute against an allow-list
before accepting it.

Extra packages (`\cancel`, `\color`, `mhchem`, `physics`, `braket`...) load by themselves the first time they are used.

## Files

```
server.mjs          server: files, WebSocket, rooms, saving, export (collaborative mode)
public/index.html   the page: one <svg> and the prototype's gradients
public/shared.js    drawing model, validation, operations, object -> SVG (used by server and browser)
public/export.js    vector PDF, EPS, TikZ and LaTeX from the same drawing description (used by server and browser)
public/ui.js        strips, panels, buttons, icons — all SVG
public/app.js       the editor's startup: imports the parts in editor/ and calls their init()
public/editor/      the editor, in parts (ES modules): state.js (S, room, mode, view, tools), render.js (drawing on screen), ops.js (changes,
                    undo, live combined shapes), net.js (server or other tabs), selection.js,
                    actions.js (gestures), pointers.js, keyboard.js, commands.js, chips.js (toasts);
                    tools: pen.js, bezier.js, connectors-ui.js, textbox.js, snap.js, shape-options.js;
                    panels: palettes.js, info-panel.js, styles-panel.js, levels-panel.js,
                    shapes-panel.js, style-buttons.js, object-buttons.js, cursor.js, keep-away.js;
                    and files.js, clipboard.js, cloud.js, library-ui.js, lock-help.js, theme.js
public/room.js      a room: the protocol and the operations (used by the server and by localhub.js)
public/localhub.js  the mode without a server: tabs in sync through a leader tab (Web Locks + BroadcastChannel)
public/library.js   the drawings on this device (IndexedDB)
public/mode.js      says "no server"; server.mjs answers this address with "server"
public/sw.js        offline copy of the app (service worker), only without the server
public/manifest.webmanifest, public/icons/   the installable app
tools/build-sw.mjs  writes the file list and version into sw.js (run by the Pages workflow)
public/fit.js       pen stroke -> curve with few points (curve fitting), for point editing
public/github.js    saving figures to a GitHub repository (REST API, from the browser)
public/dropbox.js   saving figures to Dropbox (HTTP API and OAuth with PKCE, from the browser)
public/tex.js       LaTeX -> SVG tree, with MathJax
public/boolean.js   unite / intersect / subtract shapes, with Paper.js
public/images.js    pasted and dropped images: PNG, JPG, first page of a PDF (pdf.js), resized and encoded for the drawing
public/zibzo-manual.pdf  the user manual (made from manual/zibzo-manual.tex with `make` in manual/)
public/vendor/      MathJax 3.2.2 (Apache 2.0 license, LICENSE file included),
                    Paper.js 0.12.18 core (MIT license, vendor/paper/LICENSE.txt)
                    and opentype.js (MIT license, vendor/opentype/LICENSE.txt),
                    pdf.js 4.10.38 legacy build (Apache 2.0, vendor/pdfjs/LICENSE)
                    and fflate 0.8.2 (MIT, vendor/fflate/LICENSE; PNG pixels for PDF/EPS)
public/icons/       app icons and the zibzo logo (zibzo-logo.svg, -white.svg)
test/unit/          tests without a browser (node --test): drawing model, geometry, connectors,
                    pen curve fitting, and every export compared with saved copies in snapshots/
test/smoke/         the real app in a headless Chromium (Playwright): draw, type, formula, select,
                    undo, group, help, all 12 Export menu items, reload, zero console errors
test/visual/        visual export tests: sample drawings (scenes.mjs, and real ones in drawings/) exported to SVG, PDF, EPS, TikZ,
                    PSfrag and PNG, also the PDF and the EPS placed in LaTeX documents (pdflatex, and
                    latex + dvips + ps2pdf), turned into pictures and compared with reference/ pixel by
                    pixel; every PDF is also drawn by pdf.js, PDFium (Chrome), MuPDF and Ghostscript and
                    compared with poppler's picture (readers must agree)
```

The interface is in English; the comments in the code are still in Portuguese.

## Tests

Needs Node 22 or newer. Once, in `colab/`: `npm install` and `npx playwright install chromium`.

```
npm test             # without a browser, under a second
npm run test:smoke   # the app in a headless Chromium, about 15 seconds
npm run test:update  # after a change that alters an export on purpose: saves the new copies
                     # in test/unit/snapshots/ (check the diff before committing)
```

Visual export tests (about two minutes; TikZ is compiled with lualatex) also need poppler-utils, Ghostscript and TeX Live
(on Ubuntu: `apt install poppler-utils ghostscript texlive-latex-extra texlive-pictures
texlive-pstricks texlive-fonts-recommended lmodern texlive-luatex texlive-font-utils mupdf-tools`) and, for the PDFium pictures, `pip install pypdfium2`.
Formats whose programs are missing are skipped.
The reference pictures depend on the machine's fonts and programs; the ones in git are made on the
GitHub runner: a push whose last commit message has `[update refs]` (or Actions > Tests > Run workflow with
"update references") remakes and commits them, then runs the tests.

```
npm run test:visual          # every sample drawing in every format, compared with test/visual/reference/
npm run test:visual:update   # after a change that alters the pictures on purpose: saves the new references
                             # (look at test/visual/out/report.html before committing them)
```

A picture fails when more than 0.1% of its pixels differ (`VISUAL_TOLERANCE=0.5` to loosen);
test/visual/out/report.html shows reference, current and the differences in red.

GitHub runs all of them on every push (`.github/workflows/tests.yml`); when the visual test fails,
the report is attached to the run as the `visual-report` artifact.

## License

zibzo is © 2026 Daniel Smania and released under the [MIT License](../LICENSE). The bundled
MathJax, Paper.js, opentype.js and fonts keep their own licenses (Apache 2.0, MIT, GUST Font
License, AGPL with font exception); see [THIRD-PARTY-NOTICES.md](../THIRD-PARTY-NOTICES.md).

## Not there yet (in the prototype, or the natural next step)

- **rotating a whole group** (or several selected objects). Today only one object rotates at a time; a group with something rotated inside only resizes proportionally. To do it: each member rotates around the centre of the frame (new centre + angle added to its `rot`), and the group must store its own angle so the frame stays tilted — today a group is just the `group` field of each object, with no record of its own
- groups inside groups
- login, projects, friends and permissions (what used to be Firebase)
- pen pressure
- video call between collaborators
