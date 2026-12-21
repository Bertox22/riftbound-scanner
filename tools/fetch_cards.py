"""Descarga los datos y las imágenes de todas las cartas de Riftbound.

Fuentes (se combinan por id de carta, p. ej. "ven-095-166"):
  1. Galería oficial de Riot: es la que antes incluye los sets nuevos (Radiance...).
  2. API pública de Riftcodex: añade lo que falte en la galería (promos, cartas de OP...).
  3. Base de datos de riftbound.gg: versiones que no están en ninguna de las anteriores (sobre todo
     las Showcase firmadas "*"), además de erratas y precios en dólares.
  4. Guía de precios de Cardmarket: precios en euros (web/data/prices.json, ver prices.py).

Uso:
    python tools/fetch_cards.py            # todos los sets
    python tools/fetch_cards.py VEN RAD    # solo esos sets
    python tools/fetch_cards.py --strict   # actualización automática: si falla una fuente o
                                           # faltan cartas, no toca web/data/cards.json

Genera:
    cache/images/<id>.jpg      imagen reducida (para calcular los embeddings)
    web/thumbs/<id>.webp       miniatura para mostrar en la app
    web/data/cards.json        metadatos de las cartas
    web/data/prices.json       precios de Cardmarket y TCGplayer (cambian cada día)
    web/data/price-history.json  un punto por día de los precios en euros (ver price_history.py)

Vuelve a ejecutarlo cuando salga un set nuevo: solo descarga las imágenes que faltan.
"""
import html
import io
import json
import math
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import dotgg  # noqa: E402
from errata import apply_errata, fetch_errata  # noqa: E402
from prices import add_change, build_prices  # noqa: E402
from prices import write as write_prices  # noqa: E402
import price_history  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
GALLERY = "https://riftbound.leagueoflegends.com/en-us/card-gallery/"
API = "https://api.riftcodex.com"
CACHE = ROOT / "cache" / "images"
THUMBS = ROOT / "web" / "thumbs"
DATA = ROOT / "web" / "data"
THUMB_WIDTH = 240
CACHE_WIDTH = 600
UA = {"User-Agent": "Mozilla/5.0 (riftbound-scanner)"}
KNOWN_TYPES = {"Unit", "Spell", "Gear", "Legend", "Battlefield", "Rune"}

# Comprobación del dominio por el color de la banda del nombre (ver check_domains). Centroides RGB
# medidos sobre ~775 cartas de un solo dominio de OGN/SFD/UNL/VEN (99,9 % de acierto).
DOMAIN_COLORS = {
    "Fury": (190, 24, 31), "Calm": (75, 141, 49), "Mind": (18, 110, 162),
    "Body": (218, 110, 16), "Chaos": (106, 63, 143), "Order": (187, 160, 18),
}
# Sets cuyos datos oficiales traen dominios equivocados y se corrigen con la imagen.
IMAGE_DOMAIN_SETS = {"RAD"}


# Datos que faltan en las fuentes, sacados de la imagen de la carta. Solo se aplican si la fuente
# sigue sin traer ese campo, así que cuando Riot los complete mandan los suyos.
OVERRIDES = {
    "rad-006-167": {"domain": ["Fury"]},  # Scorched Earth
    "rad-009-167": {"domain": ["Fury"]},  # Antagonistic Apparatus
    "rad-022-167": {"domain": ["Fury"]},  # Whirling Twirligig
    "rad-041-167": {"domain": ["Calm"]},  # Hush
    "rad-104-167": {"domain": ["Chaos"]},  # Pitiless Stalker
    "rad-123-167": {"domain": ["Order"], "tags": ["Equipment"]},  # Protector's Shield
    "rad-134-167": {"domain": ["Order"]},  # Raucous Anthem
}


# Colecciones especiales que solo trae riftbound.gg, con su propia numeración impresa ("KDA · 003/005").
# Se guardan como un set aparte: "kda-003-005". riftbound.gg las tuvo primero como promos de otros sets
# ("OGN-247-KDA-P", de ahí "numbers") y desde el 21/11/2026 con su número ("KDA-003-P"): valen las dos
# formas. Una carta nueva de la colección sin número conocido toma el siguiente libre (y se avisa).
PROMO_COLLECTIONS = {
    "KDA": {
        "name": "K/DA Couture Collection",
        "suffix": "-KDA-P",
        "total": 5,
        "numbers": {
            "OGN-255-KDA-P": 1,  # Ahri - Nine-Tailed Fox
            "RAD-153-KDA-P": 2,  # Evelynn - Agony's Embrace
            "OGN-247-KDA-P": 3,  # Kai'Sa - Daughter of the Void
            "VEN-139-KDA-P": 4,  # Akali - Rogue Assassin
            "RAD-164-KDA-P": 5,  # Packed Amphitheater
        },
    },
}


def get(url, attempts=3):
    """Descarga una URL. Si tarda demasiado o el servidor falla (5xx, 429), lo vuelve a intentar: una
    petición lenta de madrugada (p. ej. Riftcodex el 21/12/2026) no debe parar toda la actualización.
    Un 404 u otro error 4xx no se repite: no va a cambiar."""
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as resp:
                return resp.read()
        except urllib.error.HTTPError as exc:
            if attempt == attempts or (400 <= exc.code < 500 and exc.code != 429):
                raise
        except (OSError, TimeoutError):  # tiempo agotado, conexión cortada… (URLError es un OSError)
            if attempt == attempts:
                raise
        time.sleep(10 * attempt)
    return None


def get_json(url):
    return json.loads(get(url))


def strip_html(text):
    text = re.sub(r"<li[^>]*>", "\n• ", text or "")  # opciones de "Choose one —"
    text = re.sub(r"<br\s*/?>|</p>\s*<p>", "\n", text)
    return html.unescape(re.sub(r"<[^>]+>", "", text)).strip()


def value(field):
    return (field or {}).get("value", {}).get("id")


def from_gallery():
    page = get(GALLERY).decode("utf-8")
    data = json.loads(re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', page, re.S).group(1))
    blades = data["props"]["pageProps"]["page"]["blades"]
    items = next(b["cards"]["items"] for b in blades if "cards" in b)
    cards = []
    for c in items:
        types = [t["label"] for t in c["cardType"].get("type", [])]
        # El texto alternativo de la imagen ("Riftbound Spell: ...") es más fiable que cardType: en
        # Radiance llegó con tipos cambiados entre cartas, o vacíos.
        m = re.match(r"Riftbound (\w+):", c["cardImage"].get("accessibilityText", ""))
        alt_type = m.group(1) if m and m.group(1) != "None" else None
        tags = (c.get("tags") or {}).get("tags", [])
        if alt_type and alt_type in KNOWN_TYPES:
            if types and types[0] != alt_type:
                tags = []  # si el tipo venía cambiado, las etiquetas tampoco son de esta carta
            types = [alt_type]
        elif not types:
            types = ["Other"]
        supertype = (c["cardType"].get("superType") or [{}])[0].get("label")
        name = c["name"]
        if c.get("subtitle") and c["subtitle"] not in name:
            name = f"{name} - {c['subtitle']}"
        cards.append({
            "id": c["id"],
            "name": name,
            "set": c["set"]["value"]["id"],
            "setName": c["set"]["value"]["label"],
            "number": c["collectorNumber"],
            "code": c["publicCode"],
            "type": types[0],
            "supertype": supertype,
            "rarity": c["rarity"]["value"]["label"],
            "domain": [d["label"] for d in c["domain"]["values"]],
            "energy": value(c.get("energy")),
            "might": value(c.get("might")),
            "power": value(c.get("power")),
            "tags": tags,
            "text": strip_html((c.get("text") or {}).get("richText", {}).get("body")),
            # Equipos: lo que ganan la unidad equipada (effect) y su bonificación de Might.
            # (solo en equipos: alguna otra carta trae basura en este campo, p. ej. un "1")
            "effect": (strip_html((c.get("effect") or {}).get("richText", {}).get("body")) or None) if types[0] == "Gear" else None,
            "mightBonus": value(c.get("mightBonus")),
            "image": c["cardImage"]["url"],
            "orientation": c["orientation"],
        })
    return cards


def from_riftcodex(set_ids=None):
    sets = get_json(f"{API}/sets?size=100")["items"]
    cards = []
    for s in sets:
        if set_ids and s["set_id"] not in set_ids:
            continue
        page = 1
        while True:
            data = get_json(f"{API}/cards?set_id={s['set_id']}&size=100&page={page}")
            for c in data["items"]:
                if not c["media"].get("image_url"):
                    continue
                cl, at = c["classification"], c["attributes"]
                cards.append({
                    "id": c["riftbound_id"],
                    "name": c["name"],
                    "set": c["set"]["set_id"],
                    "setName": c["set"]["label"],
                    "number": c["collector_number"],
                    "code": None,
                    "type": cl["type"],
                    "supertype": cl["supertype"],
                    "rarity": cl["rarity"],
                    "domain": cl["domain"] or [],
                    "energy": at["energy"],
                    "might": at["might"],
                    "power": at["power"],
                    "tags": c.get("tags") or [],
                    "text": c["text"]["plain"] or "",
                    "image": c["media"]["image_url"],
                    "orientation": c.get("orientation") or "portrait",
                })
            if page >= data["pages"]:
                break
            page += 1
    return cards


def file_id(card_id):
    # Los ids pueden llevar "*" (p. ej. "unl-229*-219"), que no es válido en nombres de archivo.
    return card_id.replace("*", "s")


def download(card, retry=True):
    src = CACHE / f"{file_id(card['id'])}.jpg"
    if not src.exists():
        for attempt in range(3):
            try:
                img = Image.open(io.BytesIO(get(card["image"]))).convert("RGB")
                h = round(img.height * CACHE_WIDTH / img.width) if img.width < img.height else CACHE_WIDTH
                w = CACHE_WIDTH if img.width < img.height else round(img.width * CACHE_WIDTH / img.height)
                tmp = src.with_suffix(".tmp")  # se escribe aparte: cortar a mitad no deja un .jpg roto
                img.resize((w, h), Image.LANCZOS).save(tmp, "JPEG", quality=92)
                tmp.replace(src)
                break
            except Exception as exc:  # noqa: BLE001
                if attempt == 2:
                    print(f"  ERROR {card['id']}: {exc}")
                    return
                time.sleep(2)
    thumb = THUMBS / f"{file_id(card['id'])}.webp"
    if not thumb.exists():
        try:
            img = Image.open(src).convert("RGB")
        except OSError as exc:
            # Imagen de la caché a medias (de antes de escribirla aparte): se borra y se descarga otra vez.
            src.unlink(missing_ok=True)
            if retry:
                return download(card, retry=False)
            print(f"  ERROR {card['id']}: {exc}")
            return
        scale = THUMB_WIDTH / min(img.size)
        img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS).save(thumb, "WEBP", quality=80)


def banner_domain(card):
    """Dominio según el color de la banda del nombre, o None si no es concluyente."""
    img = Image.open(CACHE / f"{file_id(card['id'])}.jpg").convert("RGB")
    w, h = img.size
    if w > h:
        return None
    region = img.crop((int(w * 0.05), int(h * 0.585), int(w * 0.60), int(h * 0.615)))
    raw = region.tobytes()
    px = [p for p in zip(raw[0::3], raw[1::3], raw[2::3]) if 25 < max(p) < 235]  # sin texto blanco ni borde negro
    if not px:
        return None
    median = tuple(sorted(ch)[len(ch) // 2] for ch in zip(*px))
    domain, dist = min(((d, math.dist(median, rgb)) for d, rgb in DOMAIN_COLORS.items()), key=lambda t: t[1])
    return domain if dist <= 60 else None


def check_domains(cards):
    """Corrige con la imagen el dominio de las cartas normales (de un color) de IMAGE_DOMAIN_SETS."""
    fixed = {}
    for c in cards:
        if c["set"] not in IMAGE_DOMAIN_SETS or c["type"] not in ("Unit", "Spell", "Gear"):
            continue
        if c.get("supertype") in ("Champion", "Signature"):  # estas venían bien y algunas son bicolor
            continue
        d = banner_domain(c)
        if d:
            fixed[(c["set"], c["name"])] = d
            if c["domain"] != [d]:
                print(f"  dominio por imagen: {c['id']} {c['name']}: {c['domain']} -> {d}")
                c["domain"], c["tags"] = [d], []
    # Variantes (arte alternativo, showcase) cuyo marco no permite leer el color: igual que la normal.
    for c in cards:
        d = fixed.get((c["set"], c["name"]))
        if d and c["domain"] != [d] and c.get("supertype") not in ("Champion", "Signature"):
            c["domain"], c["tags"] = [d], []


def add_champions(cards):
    """Campo "champion" en Leyendas, Campeones y cartas de firma, y nombres más reconocibles:
    "Akali - Rogue Assassin" para las Leyendas y "Death Mark (Zed)" para las de firma."""
    champions = {c["name"].split(" - ")[0] for c in cards if c["type"] == "Unit" and c.get("supertype") == "Champion"}
    for c in cards:
        if c["type"] != "Legend" and c.get("supertype") not in ("Champion", "Signature"):
            continue
        champ = next((t for t in c["tags"] if t in champions), None)
        if not champ:
            continue
        c["champion"] = champ
        if c["type"] == "Legend" and not c["name"].lower().startswith(champ.lower()):
            c["name"] = f"{champ} - {c['name']}"
        elif c["type"] != "Legend" and c.get("supertype") == "Signature":
            name = c["name"].removesuffix(f" - {champ}").removesuffix(" (Signature)")
            c["name"] = name if name.endswith(f"({champ})") else f"{name} ({champ})"


def from_dotgg(merged):
    """Versiones de riftbound.gg que no tienen las otras fuentes, solo de sets que ya conocemos."""
    known_sets = {c["set"] for c in merged.values()}
    have = {"-".join(i.split("-")[:2]) for i in merged}
    totals = {}  # "VEN" -> "166": el total de colección que usan los ids de ese set
    for i in merged:
        parts = i.split("-")
        if len(parts) == 3:
            totals.setdefault(parts[0].upper(), {}).setdefault(parts[2], 0)
            totals[parts[0].upper()][parts[2]] += 1
    cards = []
    for c in dotgg.get_cards():
        key = dotgg.key_of(c["id"])
        set_id = key.split("-")[0].upper()
        if dotgg.is_variant(key) or key in have or set_id not in known_sets:
            continue
        total = max(totals.get(set_id, {}).items(), key=lambda kv: kv[1], default=(None, 0))[0]
        types = [t for t in (c.get("type") or []) if t in KNOWN_TYPES] or ["Other"]
        energy = dotgg.number(c.get("cost"))
        num = re.match(r"\d+", key.split("-")[1])
        cards.append({
            "id": f"{key}-{total}" if total else key,
            "name": c["name"],
            "set": set_id,
            "setName": c.get("set_name") or set_id,
            "number": int(num.group()) if num else 0,
            "code": None,
            "type": types[0],
            "supertype": c.get("supertype") or None,
            "rarity": c.get("rarity") or "",
            "domain": c.get("color") or [],
            "energy": energy,
            "might": dotgg.number(c.get("might")),
            "power": dotgg.number(c.get("power")) if energy is not None else None,
            "tags": c.get("tags") or [],
            "text": dotgg.clean(c.get("effect")),
            "mightBonus": dotgg.number(c.get("mightBonus")) if types[0] == "Gear" else None,
            "image": c["image"],
            "orientation": "landscape" if types[0] == "Battlefield" else "portrait",
        })
    return cards


def dotgg_card(c, card_id, set_id, set_name, number, total):
    """Carta de riftbound.gg con nuestro formato. "dotgg" guarda su id para enlazar los precios."""
    types = [t for t in (c.get("type") or []) if t in KNOWN_TYPES] or ["Other"]
    energy = dotgg.number(c.get("cost"))
    return {
        "id": card_id,
        "name": c.get("name_normal") or c["name"],
        "set": set_id,
        "setName": set_name,
        "number": number,
        "code": f"{set_id}-{number:03d}/{total:03d}",
        "type": types[0],
        "supertype": c.get("supertype") or None,
        "rarity": c.get("rarity") or "",
        "domain": [d for d in (c.get("color") or []) if d in DOMAIN_COLORS],
        "energy": energy,
        "might": dotgg.number(c.get("might")),
        "power": dotgg.number(c.get("power")) if energy is not None else None,
        "tags": c.get("tags") or [],
        "text": dotgg.clean(c.get("effect")),
        "mightBonus": dotgg.number(c.get("mightBonus")) if types[0] == "Gear" else None,
        "image": c["image"],
        "orientation": "landscape" if types[0] == "Battlefield" else "portrait",
        "dotgg": c["id"],
    }


def from_promo_collections():
    """Cartas de PROMO_COLLECTIONS (p. ej. la K/DA Couture Collection), sacadas de riftbound.gg."""
    cards = []
    for set_id, col in PROMO_COLLECTIONS.items():
        own = re.compile(rf"{set_id}-(\d+)-P", re.I)  # "KDA-003-P"
        by_number, unknown = {}, []
        for c in sorted(dotgg.get_cards(), key=lambda c: c["id"]):
            cid = c["id"].upper()
            m = own.fullmatch(cid)
            if m:
                by_number[int(m.group(1))] = c  # la forma propia gana a la antigua
            elif cid.endswith(col["suffix"]):
                if cid in col["numbers"]:
                    by_number.setdefault(col["numbers"][cid], c)
                else:
                    unknown.append(c)
        for c in unknown:
            number = next(n for n in range(1, 1000) if n not in by_number and n not in col["numbers"].values())
            by_number[number] = c
            print(f"  {set_id}: carta nueva sin número conocido, {c['id']} {c['name']} -> {number:03d} (revisar PROMO_COLLECTIONS)")
        for number, c in sorted(by_number.items()):
            total = max(col["total"], number)
            cards.append(dotgg_card(c, f"{set_id.lower()}-{number:03d}-{total:03d}", set_id, col["name"], number, total))
    return cards


class SourceError(Exception):
    pass


def main():
    strict = "--strict" in sys.argv
    only = {s.upper() for s in sys.argv[1:] if not s.startswith("--")} or None
    for d in (CACHE, THUMBS, DATA):
        d.mkdir(parents=True, exist_ok=True)

    merged = {}
    for source, fetch in (("Riftcodex", lambda: from_riftcodex(only)), ("galería oficial", from_gallery)):
        try:
            found = [c for c in fetch() if not only or c["set"] in only]
        except Exception as exc:  # noqa: BLE001
            if strict:
                raise SourceError(f"No se pudo leer {source}: {exc}") from exc
            print(f"No se pudo leer {source}: {exc}")
            continue
        print(f"{source}: {len(found)} cartas")
        for c in found:  # la galería va después, así que sus datos tienen prioridad
            merged[c["id"]] = {**merged.get(c["id"], {}), **{k: v for k, v in c.items() if v is not None}}
    try:
        extra = [c for c in from_dotgg(merged) if not only or c["set"] in only]
        print(f"riftbound.gg: {len(extra)} versiones que no estaban")
        for c in extra:
            merged[c["id"]] = {k: v for k, v in c.items() if v is not None}
        promos = [c for c in from_promo_collections() if c["id"] not in merged and (not only or c["set"] in only)]
        print(f"riftbound.gg: {len(promos)} cartas de colecciones especiales ({', '.join(PROMO_COLLECTIONS)})")
        for c in promos:
            merged[c["id"]] = {k: v for k, v in c.items() if v is not None}
    except Exception as exc:  # noqa: BLE001
        if strict:
            raise SourceError(f"No se pudo leer riftbound.gg: {exc}") from exc
        print(f"No se pudo leer riftbound.gg: {exc}")

    cards = sorted(merged.values(), key=lambda c: (c["set"], c["number"], c["id"]))
    for c in cards:
        for key, fix in OVERRIDES.get(c["id"], {}).items():
            if not c.get(key):
                c[key] = fix
        c.setdefault("code", None)
        c.setdefault("supertype", None)
        c["thumb"] = f"thumbs/{file_id(c['id'])}.webp"

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(download, cards))

    cards = [c for c in cards if (CACHE / f"{file_id(c['id'])}.jpg").exists()]
    check_domains(cards)
    add_champions(cards)  # antes de las erratas: así los nombres de una misma carta coinciden
    try:
        errata = fetch_errata()
        missing = apply_errata(cards, errata)
        print(f"Erratas: {len(errata)} ({sum(1 for c in cards if c.get('errata'))} impresiones afectadas)")
        for e in missing:
            print(f"  errata sin carta asociada: {e['key']} {e['name']}")
    except Exception as exc:  # noqa: BLE001
        if strict:
            raise SourceError(f"No se pudieron leer las erratas: {exc}") from exc
        print(f"No se pudieron leer las erratas: {exc}")
    if only and (DATA / "cards.json").exists():
        # Solo se han pedido esos sets: las cartas de los demás se quedan como estaban.
        kept = [c for c in json.loads((DATA / "cards.json").read_text(encoding="utf-8")) if c["set"] not in only]
        cards = sorted(kept + cards, key=lambda c: (c["set"], c["number"], c["id"]))
    if strict and not only:
        # Una fuente que de repente devuelve menos cartas es casi seguro un fallo suyo, no cartas retiradas.
        old = json.loads((DATA / "cards.json").read_text(encoding="utf-8"))
        lost = {c["id"] for c in old} - {c["id"] for c in cards}
        if len(lost) > 5:
            raise SourceError(f"Faltan {len(lost)} cartas que antes estaban (p. ej. {sorted(lost)[:5]}); no se guarda nada.")
        # Un set entero que desaparece (p. ej. KDA el 21/11/2026, cuando riftbound.gg cambió sus ids).
        gone = {c["set"] for c in old} - {c["set"] for c in cards}
        if gone:
            raise SourceError(f"Han desaparecido sets enteros ({', '.join(sorted(gone))}); no se guarda nada.")
    try:
        prices = build_prices(cards)  # también añade a cada carta su enlace de Cardmarket
        print(f"Precios: {len(prices['prices'])} cartas (guía de Cardmarket del {prices['updated']})")
        try:
            hist = price_history.update(prices)
            add_change(prices, hist)  # el cambio en 7 días sale del historial
            print(f"Historial de precios: {len(hist['dates'])} días")
        except Exception as exc:  # noqa: BLE001 (sin historial la app sigue igual)
            print(f"No se pudo actualizar el historial de precios: {exc}")
        write_prices(prices)
    except Exception as exc:  # noqa: BLE001
        if strict:
            raise SourceError(f"No se pudieron leer los precios: {exc}") from exc
        print(f"No se pudieron leer los precios: {exc}")
    (DATA / "cards.json").write_text(json.dumps(cards, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    by_set = {}
    for c in cards:
        by_set[c["set"]] = by_set.get(c["set"], 0) + 1
    print(f"Guardadas {len(cards)} cartas: {by_set}")


if __name__ == "__main__":
    try:
        main()
    except SourceError as exc:
        print(f"ERROR: {exc}")
        sys.exit(1)
