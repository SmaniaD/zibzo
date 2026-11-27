from PIL import Image, ImageChops
import sys
base = Image.open('../shots/menu-base.png').convert('RGB')
for n in ['menu-theme','menu-bg','menu-export','menu-palette']:
    im = Image.open(f'../shots/{n}.png').convert('RGB')
    d = ImageChops.difference(base, im).convert('L').point(lambda v: 255 if v > 30 else 0)
    bb = d.getbbox(); print(n, bb)
    pad = 24
    bb = (max(0,bb[0]-pad), max(0,bb[1]-pad), min(im.width,bb[2]+pad), min(im.height,bb[3]+pad))
    im.crop(bb).save(f'../shots/{n}-crop.png')
