#!/usr/bin/env python3
"""
App-Icons und Splash-Bild fuer die Android-App (Capacitor) erzeugen.

Ergebnis in assets/:
    icon-only.png        1024x1024  opak, klassisches Icon
    icon-foreground.png  1024x1024  transparent, Motiv fuer Adaptive Icons (sichere Zone 66 %)
    icon-background.png  1024x1024  opak, Hintergrund fuer Adaptive Icons
    splash.png           2732x2732  Startbild
    splash-dark.png      2732x2732  identisch (die App ist dunkel)

Danach:  npx capacitor-assets generate --android
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets"
SS = 2  # Ueberabtastung gegen Treppenkanten

FONT_CANDIDATES = [
    r"C:\Windows\Fonts\segoeuib.ttf",
    r"C:\Windows\Fonts\arialbd.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]


def font(size: int) -> ImageFont.FreeTypeFont:
    for path in FONT_CANDIDATES:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def background(size: int) -> Image.Image:
    """Dunkler Verlauf mit zwei weichen Leuchtflaechen wie in der App."""
    grad = ImageOps.colorize(
        Image.radial_gradient("L").resize((size, size), Image.LANCZOS),
        black="#22222b", white="#0a0a0d",
    ).convert("RGBA")
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(glow)
    d.ellipse([-size * 0.25, size * 0.35, size * 0.55, size * 1.2], fill=(122, 92, 255, 120))
    d.ellipse([size * 0.45, -size * 0.2, size * 1.25, size * 0.55], fill=(255, 122, 160, 90))
    glow = glow.filter(ImageFilter.GaussianBlur(size * 0.12))
    return Image.alpha_composite(grad, glow)


def vinyl(size: int) -> Image.Image:
    """Schallplatte auf transparentem Grund, zentriert."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    c = size / 2
    R = size * 0.30  # fuer Adaptive Icons: Motiv bleibt in der sicheren Zone (66 %)

    d.ellipse([c - R, c - R, c + R, c + R], fill=(12, 12, 16, 255), outline=(46, 46, 58, 255), width=max(2, int(size * 0.004)))

    # Rillen: feine helle Ringe mit leichtem Verlauf nach innen
    steps = 30
    for i in range(steps):
        t = i / (steps - 1)
        r = R * (0.42 + 0.55 * t)
        a = int(5 + 10 * t)
        d.ellipse([c - r, c - r, c + r, c + r], outline=(255, 255, 255, a), width=max(1, int(size * 0.0015)))

    # Glanzbogen oben links (zwei schmale Streifen, wie Licht auf einer Platte)
    hr = R * 0.84
    d.arc([c - hr, c - hr, c + hr, c + hr], start=198, end=244, fill=(255, 255, 255, 95), width=max(2, int(R * 0.035)))
    hr2 = R * 0.70
    d.arc([c - hr2, c - hr2, c + hr2, c + hr2], start=206, end=232, fill=(255, 255, 255, 55), width=max(2, int(R * 0.022)))

    # Label mit Farbverlauf
    lr = R * 0.36
    lab = Image.new("RGBA", (int(lr * 2) + 4, int(lr * 2) + 4), (0, 0, 0, 0))
    w, h = lab.size
    gd = ImageDraw.Draw(lab)
    for x in range(w):
        t = x / max(1, w - 1)
        gd.line([(x, 0), (x, h)], fill=(int(122 + (211 - 122) * t), int(92 + (92 - 92) * t), int(255 + (0 * t)), 255))
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, w - 1, h - 1], fill=255)
    img.paste(lab, (int(c - w / 2), int(c - h / 2)), mask)

    # feiner Rand um das Label (kein Mittelloch – das verdeckt den Schriftzug)
    d.ellipse([c - lr, c - lr, c + lr, c + lr], outline=(255, 255, 255, 90), width=max(2, int(size * 0.0025)))
    d.ellipse([c - lr * 0.86, c - lr * 0.86, c + lr * 0.86, c + lr * 0.86], outline=(255, 255, 255, 45), width=max(1, int(size * 0.0012)))

    # Schriftzug
    f = font(int(lr * 0.92))
    text = "LP"
    box = d.textbbox((0, 0), text, font=f)
    tw, th = box[2] - box[0], box[3] - box[1]
    d.text((c - tw / 2 - box[0], c - th / 2 - box[1]), text, font=f, fill=(255, 255, 255, 255))
    return img


def main() -> None:
    OUT.mkdir(exist_ok=True)
    S = 1024 * SS

    bg = background(S)
    disc = vinyl(S)

    icon = Image.alpha_composite(bg, disc).convert("RGB").resize((1024, 1024), Image.LANCZOS)
    icon.save(OUT / "icon-only.png", optimize=True)
    bg.resize((1024, 1024), Image.LANCZOS).convert("RGB").save(OUT / "icon-background.png", optimize=True)
    disc.resize((1024, 1024), Image.LANCZOS).save(OUT / "icon-foreground.png", optimize=True)

    sp_size = 2732
    splash_bg = background(sp_size).convert("RGB")
    small = vinyl(int(sp_size * 0.62))
    spl = Image.alpha_composite(splash_bg.convert("RGBA"), Image.new("RGBA", (sp_size, sp_size), (0, 0, 0, 0)))
    off = (sp_size - small.width) // 2
    spl.alpha_composite(small, (off, off))
    spl.convert("RGB").save(OUT / "splash.png", optimize=True)
    spl.convert("RGB").save(OUT / "splash-dark.png", optimize=True)

    print("Assets geschrieben:", sorted(p.name for p in OUT.glob("*.png")))


if __name__ == "__main__":
    main()
