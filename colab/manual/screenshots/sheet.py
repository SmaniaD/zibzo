import sys
from PIL import Image, ImageDraw
files = sys.argv[2:]; out = sys.argv[1]
ims = [Image.open(f).convert('RGB') for f in files]
H = 600
ims = [im.resize((max(1,int(im.width*H/im.height)), H)) for im in ims]
W = sum(i.width for i in ims) + 10*len(ims)
sheet = Image.new('RGB', (W, H+30), 'white'); x = 0; d = ImageDraw.Draw(sheet)
for f, im in zip(files, ims):
    sheet.paste(im, (x, 30)); d.text((x+4, 8), f, fill='black'); x += im.width + 10
sheet.save(out)
