import sys
from PIL import Image, ImageDraw
out = sys.argv[1]
S=512
im=Image.new("RGBA",(S,S),(0,0,0,0))
d=ImageDraw.Draw(im)
d.rounded_rectangle((10,10,S-10,S-10),radius=96,fill=(10,15,25,255),outline=(197,150,82,255),width=10)
# inner subtle border
d.rounded_rectangle((34,34,S-34,S-34),radius=72,outline=(105,84,52,255),width=3)
# shield
shield=[(256,92),(394,140),(394,270),(374,334),(332,388),(256,424),(180,388),(138,334),(118,270),(118,140)]
d.polygon(shield,fill=(22,31,47,255),outline=(224,180,106,255))
# inner ring
d.ellipse((184,194,328,338),fill=(10,15,24,255),outline=(210,163,92,255),width=6)
# rune F lines
gold=(244,216,154,255)
d.line((238,234,238,330),fill=gold,width=18)
d.line((238,238,288,238),fill=gold,width=18)
d.line((238,282,278,282),fill=gold,width=18)
# decorative points
for x,y in [(256,112),(146,168),(366,168),(256,400)]:
    d.ellipse((x-5,y-5,x+5,y+5),fill=(244,216,154,255))
im.save(out)