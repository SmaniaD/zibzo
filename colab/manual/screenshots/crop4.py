# Cuts the shots (../shots, taken at 2x) into the images of the manual (../img) and of the README
# (../../../docs/screenshots). Boxes are in CSS pixels of the 1440x900 window: (left, top, right, bottom).
# Run after s1-s4 (and crop.py, for the menus).
from PIL import Image
import os
S, I, D = '../shots/', '../img/', '../../../docs/screenshots/'

def out(im, path, width=None):
    if width and im.width > width:
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    if path.endswith('.jpg'):
        im.convert('RGB').save(path, quality=86, optimize=True)
    else:
        im.save(path, optimize=True)

def cut(src, dst, box=None, width=None, k=2):
    im = Image.open(S + src + '.png')
    if box:
        im = im.crop(tuple(round(v * k) for v in box))
    out(im, dst, width)

# whole window, scaled to 1800 px wide
for src, dst in [('overview', 'overview'), ('select-sphere', 'select-sphere'), ('labels', 'labels'), ('help', 'help'),
                 ('levels-highlight', 'levels-highlight'), ('bool-tab', 'bool-tab'), ('x-tiling-tab', 'tiling-tab'),
                 ('x-images', 'images')]:
    cut(src, I + dst + '.jpg', width=1800)
for t in ['dark', 'pro', 'pastel', 'ocean']:
    cut('theme-' + t, I + 'theme-' + t + '.jpg', width=1440, k=1)
# panels and small pieces, as they are
for n in ['info-geo-one', 'info-geo-align', 'info-arrow', 'info-text', 'info-rect', 'info-star', 'info-nodes', 'star-canvas',
          'nodes-canvas', 'levels-panel', 'formula-edit', 'text-lines', 'text-math', 'collab-chip', 'menu-bg-crop', 'menu-theme-crop', 'menu-palette-crop']:
    cut(n, I + n + '.png')
for n in ['styles-gradient', 'styles-pattern', 'styles-popover', 'styles-arrange', 'color-picker', 'bool-before', 'bool-result',
          'library-crop', 'menu-cloud', 'menu-export-crop']:
    cut(n, I + n + '.jpg')
cut('tiling-fill', I + 'tiling-fill.jpg', width=1800)
# crops of whole-window shots
cut('arrow-selected', I + 'arrow-crop.jpg', (380, 170, 980, 420))
cut('guides', I + 'guides-crop.jpg', (150, 190, 990, 420))
cut('collab', I + 'collab-crop.jpg', (380, 238, 1180, 760))
cut('copystyle', I + 'copystyle.jpg', (0, 0, 400, 140))
cut('fonts-canvas', I + 'fonts.jpg', (140, 215, 960, 680))
cut('x-start', I + 'start-screen.jpg', (360, 42, 1080, 660))
cut('x-lens', I + 'lens.jpg', (140, 115, 975, 675))
cut('x-lens-menu', I + 'lens-menu.png', (995, 68, 1267, 608))
cut('x-mystuff', I + 'mystuff.jpg', (130, 0, 380, 135))
cut('x-copyobject', I + 'copyobject.jpg', (130, 60, 880, 600))
cut('x-connect-drag', I + 'connect-drag.jpg', (140, 190, 980, 710))
cut('x-connect-follow', I + 'connect-follow.jpg', (140, 190, 990, 790))
cut('x-pen', I + 'pen-tips.jpg', (220, 190, 870, 630))
cut('x-pen', I + 'pen-panel.jpg', (1215, 195, 1433, 375))
cut('x-help', I + 'help-header.png', (290, 0, 1150, 195))
cut('x-tiling-chooser', I + 'tiling-chooser.jpg', (110, 0, 1330, 900), width=1800)
cut('x-dragout', I + 'dragout.jpg', (350, 180, 660, 430))
# README
os.makedirs(D, exist_ok=True)
cut('overview', D + 'overview.jpg', width=1400)
cut('select-sphere', D + 'selection.jpg', width=1200)
cut('x-pen', D + 'pen-tips.jpg', (220, 190, 870, 630), width=900)
cut('x-images', D + 'images.jpg', width=1200)
