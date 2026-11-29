"""Mazos meta: los mazos que han quedado arriba en torneos recientes, de riftbound.gg (api.dotgg.gg).

Genera web/data/meta.json:
    {"updated": "2026-11-29", "days": 30, "source": "riftbound.gg",
     "events": [{"name", "date": "2026-11-28", "players": 191, "slug", "country"}],
     "decks": [{"id": "<slug en riftbound.gg>", "event": <índice en events>, "place": 1,
                "player": "...", "legend": "<id>", "champion": "<id>", "main": {"<id>": n},
                "runes": {"<id>": n}, "battlefields": ["<id>"], "sideboard": {"<id>": n}}]}
Los ids son los de web/data/cards.json; las listas ya van repartidas como los mazos de la app
(Leyenda, Campeón elegido, principal, runas, campos y sideboard).

Qué entra: torneos de construido de los últimos DAYS días y, de cada uno, los primeros puestos con
la lista publicada (top 8 con 32 jugadores o más, top 4 con 16 o más, el ganador si hay menos).
Las listas de un mazo no cambian: las que ya estaban en meta.json no se vuelven a pedir.

Si falla la fuente no toca meta.json (la app sigue con lo anterior).

Uso:
    python tools/meta_decks.py
"""
import datetime
import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from dotgg import UA, key_of  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "data" / "meta.json"
API = "https://api.dotgg.gg/cgfw/"
DAYS = 30
MAX_PAGES = 8  # 30 torneos por página; un mes son unas 3-4
PAUSE = 1.0  # entre peticiones: la API corta (429) si se le pide más deprisa


def get(endpoint, **params):
    url = API + endpoint + "?" + urllib.parse.urlencode({"game": "riftbound", **params})
    req = urllib.request.Request(url, headers=UA)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.loads(resp.read().decode("utf-8", errors="replace"))
        except Exception as exc:  # noqa: BLE001
            if attempt == 3:
                raise
            # 429 (demasiadas peticiones): esperar bastante más antes de seguir.
            time.sleep((20 if getattr(exc, "code", None) == 429 else 3) * (attempt + 1))
    return None


def top_places(players):
    """Cuántos puestos de un torneo cuentan como «meta»."""
    return 8 if players >= 32 else 4 if players >= 16 else 1


def recent_events(since):
    events, seen = [], set()
    for page in range(1, MAX_PAGES + 1):
        batch = get("gettournaments", page=page) if page > 1 else get("gettournaments")
        if not batch:
            break
        for t in batch:
            if t["slug"] in seen:
                continue
            seen.add(t["slug"])
            if int(t["date"]) >= since and t.get("format") == "Constructed" and (t.get("stats") or {}).get("decks_count"):
                events.append(t)
        if int(batch[-1]["date"]) < since:
            break
        time.sleep(PAUSE)
    return events


def card_index(cards):
    """id de riftbound.gg ("OGN-045", "RAD-R02") -> nuestra carta."""
    idx = {}
    for c in cards:
        if c.get("dotgg"):
            idx.setdefault(key_of(c["dotgg"]), c)
    for c in cards:
        idx.setdefault("-".join(c["id"].split("-")[:2]), c)
    return idx


def champ_tag(legend):
    return legend.get("champion") or (legend.get("tags") or [None])[0]


def of_champion(card, legend):
    tag = champ_tag(legend)
    return card.get("champion") == tag or tag in (card.get("tags") or [])


def convert(raw, idx):
    """Lista de riftbound.gg -> mazo de la app, o None si falta alguna carta o está incompleta."""
    boards = raw.get("boards") or [raw.get("deck") or {}]
    main_board = boards[0] or {}
    side_board = boards[1] if len(boards) > 1 and isinstance(boards[1], dict) else {}
    chosen = [k for k, v in (raw.get("deck_extra") or {}).items()
              if isinstance(v, dict) and any(t.get("name") == "Chosen Champion" for t in v.get("tags", []))]
    deck = {"legend": None, "champion": None, "main": {}, "runes": {}, "battlefields": [], "sideboard": {}}
    cards = {}
    for key, n in main_board.items():
        card = idx.get(key_of(key))
        if not card:
            return None
        cards[card["id"]] = card
        n = int(n)
        if card["type"] == "Legend":
            deck["legend"] = deck["legend"] or card["id"]
        elif card["type"] == "Rune":
            deck["runes"][card["id"]] = deck["runes"].get(card["id"], 0) + n
        elif card["type"] == "Battlefield":
            if card["id"] not in deck["battlefields"]:
                deck["battlefields"].append(card["id"])
        else:
            deck["main"][card["id"]] = deck["main"].get(card["id"], 0) + n
    for key, n in side_board.items():
        card = idx.get(key_of(key))
        if not card:
            return None
        if card["type"] in ("Unit", "Spell", "Gear"):
            deck["sideboard"][card["id"]] = deck["sideboard"].get(card["id"], 0) + int(n)
    legend = cards.get(deck["legend"])
    if not legend:
        return None
    # El Campeón elegido: el que marca la lista o, si no, una unidad Campeón de la Leyenda del mazo.
    pick = next((idx[key_of(k)]["id"] for k in chosen if key_of(k) in idx and idx[key_of(k)]["id"] in deck["main"]), None)
    if not pick:
        pick = next((i for i in deck["main"] if cards[i]["type"] == "Unit" and cards[i].get("supertype") == "Champion"
                     and of_champion(cards[i], legend)), None)
    if pick:
        deck["champion"] = pick
        deck["main"][pick] -= 1
        if not deck["main"][pick]:
            del deck["main"][pick]
    main_count = sum(deck["main"].values()) + (1 if deck["champion"] else 0)
    if main_count < 40 or sum(deck["runes"].values()) < 12:
        return None  # lista incompleta
    return deck


def main():
    cards = json.loads((ROOT / "web" / "data" / "cards.json").read_text(encoding="utf-8"))
    idx = card_index(cards)
    previous = {}
    if OUT.exists():
        try:
            previous = {d["id"]: d for d in json.loads(OUT.read_text(encoding="utf-8"))["decks"]}
        except (ValueError, KeyError):
            previous = {}

    now = datetime.datetime.now(datetime.timezone.utc)
    since = int((now - datetime.timedelta(days=DAYS)).timestamp())
    try:
        found = recent_events(since)
    except Exception as exc:  # noqa: BLE001
        print(f"No se pudieron leer los torneos: {exc}. meta.json no cambia.")
        return 1
    print(f"Torneos de construido con mazos en los últimos {DAYS} días: {len(found)}")

    events, decks, fetched, skipped = [], [], 0, 0
    for t in sorted(found, key=lambda t: -int(t["date"])):
        try:
            detail = get("gettournament", slug=t["slug"])
            time.sleep(PAUSE)
        except Exception as exc:  # noqa: BLE001
            print(f"  {t['name']}: no se pudo leer ({exc})")
            continue
        players = int(t.get("players_count") or 0)
        limit = top_places(players)
        standings = [s for s in detail.get("standings") or []
                     if s.get("slug") and str(s.get("standing_place") or "").isdigit()
                     and int(s["standing_place"]) <= limit and not s.get("partial_list")]
        event_decks = []
        for s in sorted(standings, key=lambda s: int(s["standing_place"])):
            slug = s["slug"]
            if slug in previous:
                deck = {k: previous[slug][k] for k in ("legend", "champion", "main", "runes", "battlefields", "sideboard")}
            else:
                try:
                    raw = get("getdeck", slug=slug)
                    fetched += 1
                    time.sleep(PAUSE)
                except Exception as exc:  # noqa: BLE001
                    print(f"  {slug}: no se pudo leer ({exc})")
                    continue
                deck = convert(raw or {}, idx)
            if not deck:
                skipped += 1
                continue
            event_decks.append({"id": slug, "event": len(events), "place": int(s["standing_place"]),
                                "player": (s.get("player_name") or "").strip()[:40], **deck})
        if event_decks:
            date = datetime.datetime.fromtimestamp(int(t["date"]), datetime.timezone.utc).date().isoformat()
            events.append({"name": t["name"].strip(), "date": date, "players": players, "slug": t["slug"],
                           "country": t.get("winner_country") or ""})
            decks += event_decks

    if not decks:
        print("Ningún mazo: meta.json no cambia.")
        return 1
    data = {"updated": now.date().isoformat(), "days": DAYS, "source": "riftbound.gg", "events": events, "decks": decks}
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Mazos meta: {len(decks)} de {len(events)} torneos ({fetched} listas nuevas, {skipped} descartadas)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
