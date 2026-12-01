from PIL import Image, ImageDraw, ImageFont
import os

os.makedirs("res/drawable-xhdpi", exist_ok=True)
os.makedirs("res/drawable-xxxhdpi", exist_ok=True)

def load_font(size):
    for p in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
    ):
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

# 1. Official Android TV Leanback Banner (320 x 180)
bw, bh = 320, 180
banner = Image.new("RGBA", (bw, bh), (8, 8, 14, 255))
d = ImageDraw.Draw(banner)
for y in range(bh):
    r = int(10 + (y / bh) * 32)
    g = int(8 + (y / bh) * 4)
    b = int(18 + (y / bh) * 14)
    d.line([(0, y), (bw, y)], fill=(r, g, b, 255))

# Glowing crimson accent strip & Play badge
d.rectangle([0, 0, bw, 5], fill=(229, 9, 20, 255))
d.rounded_rectangle([24, 50, 96, 122], radius=18, fill=(229, 9, 20, 255))
d.polygon([(50, 68), (50, 104), (80, 86)], fill=(255, 255, 255, 255))

f_title = load_font(27)
f_tv = load_font(15)
f_sub = load_font(12)
d.text((110, 56), "VNPUNCHFLIX", font=f_title, fill=(255, 255, 255, 255))
d.rounded_rectangle([110, 92, 198, 114], radius=6, fill=(14, 165, 233, 255))
d.text((118, 95), "SMART TV", font=f_tv, fill=(255, 255, 255, 255))
d.text((206, 96), "4K FULL HD", font=f_sub, fill=(228, 228, 231, 255))
d.text((24, 142), "Phim Bo · Phim Le · Anime · Watch Party", font=f_sub, fill=(161, 161, 170, 255))
banner.save("res/drawable-xhdpi/tv_banner.png")

# 2. Universal App Launcher Icon (192 x 192)
iw, ih = 192, 192
icon = Image.new("RGBA", (iw, ih), (0, 0, 0, 0))
di = ImageDraw.Draw(icon)
di.rounded_rectangle([8, 8, iw - 8, ih - 8], radius=42, fill=(14, 14, 24, 255), outline=(229, 9, 20, 255), width=6)
di.rounded_rectangle([38, 34, iw - 38, 128], radius=24, fill=(229, 9, 20, 255))
di.polygon([(80, 56), (80, 106), (124, 81)], fill=(255, 255, 255, 255))
di.text((34, 140), "VNPF TV", font=load_font(26), fill=(255, 255, 255, 255))
icon.save("res/drawable-xxxhdpi/ic_launcher.png")

print("Generated tv_banner.png (320x180) and ic_launcher.png (192x192)")
