import html
import json
import re
import unicodedata
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from time import struct_time
from urllib.parse import quote_plus

import feedparser
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry


ROOT = Path(__file__).resolve().parents[1]
CITIES_PATH = ROOT / "public" / "data" / "cities.json"
OUTPUT_PATH = ROOT / "public" / "data" / "news.json"

# ---------------------------------------------------------------------------
# Tuning knobs
# ---------------------------------------------------------------------------
MAX_WORKERS = 12          # parallel feed downloads
REQUEST_TIMEOUT = 20
MAX_AGE_DAYS = 30         # articles older than this are dropped
MAX_TOTAL = 4000          # hard cap on articles written to news.json
MAX_PER_CITY = 200        # cap per city so big cities don't crowd out small ones
MAX_NATIONAL = 1200       # cap for articles not tied to any city
SUMMARY_LIMIT = 400
GOOGLE_WINDOW = "7d"      # Google News freshness window for city queries
CITY_LANGS = ("fr", "ar")  # languages used for per-city Google News searches

# ---------------------------------------------------------------------------
# Direct RSS sources: (url, display name, language)
# Feeds that are down / blocked are skipped and reported at the end.
# ---------------------------------------------------------------------------
DIRECT_FEEDS = [
    ("https://www.hespress.com/feed", "Hespress", "ar"),
    ("https://fr.hespress.com/feed", "Hespress FR", "fr"),
    ("https://en.hespress.com/feed", "Hespress EN", "en"),
    ("https://aujourdhui.ma/feed", "Aujourd'hui le Maroc", "fr"),
    ("https://www.lavieeco.com/feed", "La Vie éco", "fr"),
    ("https://agadir24.info/feed", "Agadir24", "fr"),
    ("https://oujdacity.net/feed", "OujdaCity", "fr"),
    ("https://www.bladi.net/rss", "Bladi.net", "fr"),
    ("https://www.mapnews.ma/fr/rss.xml", "MAP", "fr"),
    ("https://www.maroc.ma/fr/rss.xml", "Maroc.ma", "fr"),
    ("https://telquel.ma/feed", "TelQuel", "fr"),
    ("https://www.lematin.ma/rss", "Le Matin", "fr"),
    ("https://maroc-hebdo.com/feed", "Maroc Hebdo", "fr"),
    ("https://fesnews.media/feed", "Fes News", "fr"),
    ("https://le12.ma/feed", "Le12", "fr"),
    ("https://www.lesiteinfo.com/feed", "Le Site Info", "fr"),
    ("https://www.le360.ma/rss", "Le360", "fr"),
    ("https://www.alyaoum24.com/feed", "Alyaoum24", "ar"),
    ("https://www.barlamane.com/feed", "Barlamane", "ar"),
    ("https://www.h24info.ma/feed", "H24info", "fr"),
    ("https://www.challenge.ma/feed", "Challenge", "fr"),
    ("https://www.leseco.ma/feed", "L'Economiste", "fr"),
    ("https://www.moroccoworldnews.com/feed", "Morocco World News", "en"),
    ("https://www.northafricapost.com/feed", "North Africa Post", "en"),
]

# Google News topic sections for Morocco: (section, topic hint)
GOOGLE_TOPIC_SECTIONS = [
    ("NATION", "general"),
    ("BUSINESS", "economy"),
    ("SPORTS", "sports"),
    ("HEALTH", "society"),
    ("ENTERTAINMENT", "culture"),
    ("TECHNOLOGY", "technology"),
    ("SCIENCE", "technology"),
    ("WORLD", "general"),
]
GOOGLE_TOPIC_LANGS = ("fr", "ar", "en")

# ---------------------------------------------------------------------------
# Text helpers
# ---------------------------------------------------------------------------
ARABIC_RE = re.compile(r"[\u0600-\u06ff]")
ARABIC_MAP = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ى": "ي", "ة": "ه", "ؤ": "و", "ئ": "ي"})


class TextExtractor(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)


def clean_html(value):
    parser = TextExtractor()
    parser.feed(value or "")
    return re.sub(r"\s+", " ", html.unescape(" ".join(parser.parts))).strip()


def normalize(text):
    """Lowercase, strip accents / Arabic diacritics, unify alef/yaa/taa-marbuta."""
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    text = text.replace("\u0640", "").translate(ARABIC_MAP)
    text = text.replace("’", "'").replace("‘", "'")
    return text.casefold()


def clip(text, limit):
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0]
    return cut.rstrip(" ,;:-") + "…"


def detect_lang(text, fallback):
    letters = [c for c in text if c.isalpha()]
    if letters and sum(1 for c in letters if ARABIC_RE.match(c)) / len(letters) > 0.3:
        return "ar"
    return fallback


# ---------------------------------------------------------------------------
# City matching (scored, accent-insensitive, Arabic-prefix aware)
# ---------------------------------------------------------------------------
def city_names(city):
    names = list(city.get("aliases") or [])
    for key in ("name", "name_ar", "name_fr", "name_en", "label"):
        value = city.get(key)
        if isinstance(value, str):
            names.append(value)
    seen, unique = set(), []
    for name in names:
        name = (name or "").strip()
        key = normalize(name)
        if key and key not in seen:
            seen.add(key)
            unique.append(name)
    return unique


def alias_pattern(alias):
    a = normalize(alias).strip()
    if len(a) < 2:
        return None
    if ARABIC_RE.search(a):
        # Allow attached prefixes: و/ف (and/so), ب/ك/ل (in/like/to), ال (the), لل (to the)
        if a.startswith("ال") and len(a) > 4:
            body = r"(?:[بكل]?ال|لل|[بكل])?" + re.escape(a[2:])
        else:
            body = r"[بكل]?" + re.escape(a)
        return re.compile(r"(?<![\u0600-\u06ff])[وف]?" + body + r"(?![\u0600-\u06ff])")
    return re.compile(r"(?<!\w)" + re.escape(a) + r"(?!\w)")


class CityMatcher:
    def __init__(self, cities):
        self.patterns = []
        for city in cities:
            city_id = city.get("id")
            if not city_id or city_id == "national":
                continue
            patterns = [p for p in (alias_pattern(n) for n in city_names(city)) if p]
            if patterns:
                self.patterns.append((city_id, patterns))

    def match(self, title, summary, hint=None):
        t, s = normalize(title), normalize(summary)
        best, best_score = None, 0
        for city_id, patterns in self.patterns:
            score = 0
            for p in patterns:
                score += 3 * len(p.findall(t)) + min(len(p.findall(s)), 3)
            if score > best_score:
                best, best_score = city_id, score
        return best or hint or "national"


# ---------------------------------------------------------------------------
# Topic detection (scored)
# ---------------------------------------------------------------------------
TOPIC_KEYWORDS = {
    "economy": ["economy", "economic", "économie", "économique", "finance", "emploi", "investissement", "inflation",
                "budget", "entreprise", "bourse", "exportation", "prix", "marché",
                "أسعار", "اقتصاد", "اقتصادي", "مالية", "استثمار", "شغل", "ميزانية", "تضخم", "شركة", "بورصة", "تصدير"],
    "sports": ["sport", "football", "match", "championnat", "coupe", "lions de l'atlas", "wydad", "raja", "tennis",
               "رياضة", "كرة القدم", "مباراة", "بطولة", "المنتخب", "كأس", "الوداد", "الرجاء", "اللاعب"],
    "society": ["society", "social", "health", "education", "société", "santé", "éducation", "école", "hôpital",
                "logement", "transport", "université",
                "مجتمع", "اجتماعي", "صحة", "تعليم", "مدرسة", "مستشفى", "جامعة", "سكن", "نقل"],
    "culture": ["culture", "festival", "cinéma", "art", "musique", "exposition", "livre", "théâtre",
                "ثقافة", "مهرجان", "سينما", "فن", "معرض", "موسيقى", "كتاب", "مسرح"],
    "weather": ["weather", "météo", "pluie", "temperature", "température", "neige", "canicule", "vague de froid", "orage",
                "طقس", "أمطار", "مطر", "حرارة", "رياح", "ثلوج", "موجة حر", "عاصفة", "نشرة إنذارية"],
    "politics": ["politique", "gouvernement", "parlement", "ministre", "élections", "élection", "roi", "partis", "politics",
                 "سياسة", "حكومة", "برلمان", "وزير", "انتخابات", "الملك", "حزب"],
    "justice": ["police", "arrestation", "tribunal", "justice", "crime", "accident", "incendie", "drogue",
                "أمن", "توقيف", "محكمة", "جريمة", "حادث", "حريق", "مخدرات", "اعتقال"],
    "technology": ["technologie", "numérique", "intelligence artificielle", "startup", "digital", "cyber", "technology",
                   "تكنولوجيا", "رقمي", "ذكاء اصطناعي", "ابتكار", "معلوميات"],
}

TOPIC_PATTERNS = {}
for _topic, _keywords in TOPIC_KEYWORDS.items():
    _compiled = []
    for _kw in _keywords:
        _n = normalize(_kw)
        if ARABIC_RE.search(_n):
            _compiled.append(re.compile(re.escape(_n)))
        else:
            _compiled.append(re.compile(r"(?<!\w)" + re.escape(_n) + r"(?!\w)"))
    TOPIC_PATTERNS[_topic] = _compiled


def topic_for(title, summary, hint=None):
    t, s = normalize(title), normalize(summary)
    best, best_score = None, 0
    for topic, patterns in TOPIC_PATTERNS.items():
        score = sum(2 * len(p.findall(t)) + min(len(p.findall(s)), 2) for p in patterns)
        if score > best_score:
            best, best_score = topic, score
    if best:
        return best
    return hint if hint and hint != "general" else "general"


# ---------------------------------------------------------------------------
# Feed list construction
# ---------------------------------------------------------------------------
def google_url(path_and_query, lang):
    sep = "&" if "?" in path_and_query else "?"
    return f"https://news.google.com/rss/{path_and_query}{sep}hl={lang}&gl=MA&ceid=MA:{lang}"


def city_queries(city):
    names = city_names(city)
    latin = [n for n in names if not ARABIC_RE.search(n)][:2]
    arabic = [n for n in names if ARABIC_RE.search(n)][:2]
    queries = {}
    if latin:
        joined = " OR ".join(f'"{n}"' for n in latin)
        queries["fr"] = f"({joined}) Maroc when:{GOOGLE_WINDOW}" if len(latin) > 1 else f"{joined} Maroc when:{GOOGLE_WINDOW}"
    if arabic:
        joined = " OR ".join(f'"{n}"' for n in arabic)
        queries["ar"] = f"({joined}) when:{GOOGLE_WINDOW}" if len(arabic) > 1 else f"{joined} when:{GOOGLE_WINDOW}"
    return queries


def build_feed_specs(cities):
    specs = []
    for url, source, lang in DIRECT_FEEDS:
        specs.append({"url": url, "source": source, "lang": lang, "city_hint": None, "topic_hint": None, "google": False})

    for section, topic in GOOGLE_TOPIC_SECTIONS:
        for lang in GOOGLE_TOPIC_LANGS:
            specs.append({
                "url": google_url(f"headlines/section/topic/{section}", lang),
                "source": "Google News", "lang": lang,
                "city_hint": None, "topic_hint": topic, "google": True,
            })

    for city in cities:
        city_id = city.get("id")
        if not city_id or city_id == "national":
            continue
        queries = city_queries(city)
        for lang in CITY_LANGS:
            query = queries.get(lang)
            if not query:
                continue
            specs.append({
                "url": google_url(f"search?q={quote_plus(query)}", lang),
                "source": "Google News", "lang": lang,
                "city_hint": city_id, "topic_hint": None, "google": True,
            })
    return specs


# ---------------------------------------------------------------------------
# Fetching
# ---------------------------------------------------------------------------
def make_session():
    session = requests.Session()
    retry = Retry(total=2, backoff_factor=0.8, status_forcelist=(429, 500, 502, 503, 504), allowed_methods=("GET",))
    adapter = HTTPAdapter(max_retries=retry, pool_connections=MAX_WORKERS, pool_maxsize=MAX_WORKERS * 2)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    session.headers.update({
        "User-Agent": "Mozilla/5.0 (compatible; AchnoWaq3-NewsBot/2.0; +https://github.com/)",
        "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
    })
    return session


def fetch_feed(session, spec):
    try:
        response = session.get(spec["url"], timeout=REQUEST_TIMEOUT)
        response.raise_for_status()
        parsed = feedparser.parse(response.content)
        return spec, parsed.entries, None
    except requests.RequestException as error:
        return spec, [], str(error)


def published_at(entry):
    parsed = entry.get("published_parsed") or entry.get("updated_parsed")
    value = None
    if isinstance(parsed, struct_time):
        value = datetime(*parsed[:6], tzinfo=timezone.utc)
    else:
        raw = entry.get("published") or entry.get("updated")
        if raw:
            try:
                value = parsedate_to_datetime(raw)
                value = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
            except (TypeError, ValueError, OverflowError):
                value = None
    now = datetime.now(timezone.utc)
    if value is None or value > now:
        return now
    return value


def image_for(entry):
    for key in ("media_thumbnail", "media_content"):
        for item in entry.get(key) or []:
            url = item.get("url", "")
            if url.startswith("http"):
                return url
    for enc in entry.get("enclosures") or []:
        if str(enc.get("type", "")).startswith("image") and str(enc.get("href", "")).startswith("http"):
            return enc["href"]
    raw = entry.get("summary", "") + " ".join(c.get("value", "") for c in entry.get("content") or [])
    match = re.search(r'<img[^>]+src=["\'](https?://[^"\']+)', raw)
    return match.group(1) if match else None


def build_article(entry, spec, matcher, cutoff):
    link = (entry.get("link") or "").strip()
    title = clean_html(entry.get("title", ""))
    if not link or not title:
        return None

    published = published_at(entry)
    if published < cutoff:
        return None

    source = spec["source"]
    if spec["google"]:
        # Google News titles look like "Headline - Publisher"
        publisher = (entry.get("source") or {}).get("title")
        if publisher:
            source = publisher.strip()
            suffix = f" - {publisher.strip()}"
            if title.endswith(suffix):
                title = title[: -len(suffix)].strip()

    summary = clean_html(entry.get("summary", ""))
    # Google News summaries are usually just the title repeated.
    if spec["google"] and (not summary or normalize(summary).startswith(normalize(title)[:40])):
        summary = ""
    summary = clip(summary, SUMMARY_LIMIT)

    article = {
        "title": title,
        "link": link,
        "summary": summary,
        "published_at": published.isoformat().replace("+00:00", "Z"),
        "source": source,
        "city_id": matcher.match(title, summary, spec["city_hint"]),
        "topic": topic_for(title, summary, spec["topic_hint"]),
        "lang": detect_lang(title, spec["lang"]),
    }
    image = image_for(entry)
    if image:
        article["image"] = image
    return article


# ---------------------------------------------------------------------------
# Archive handling
# ---------------------------------------------------------------------------
def load_existing(cutoff):
    if not OUTPUT_PATH.exists():
        return []
    try:
        data = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return []
    kept = []
    for article in data.get("articles", []):
        try:
            when = datetime.fromisoformat(article["published_at"].replace("Z", "+00:00"))
        except (KeyError, ValueError):
            continue
        if when >= cutoff:
            kept.append(article)
    return kept


def select_articles(articles):
    articles.sort(key=lambda a: a["published_at"], reverse=True)
    counts, selected = Counter(), []
    for article in articles:
        cap = MAX_NATIONAL if article["city_id"] == "national" else MAX_PER_CITY
        if counts[article["city_id"]] >= cap:
            continue
        counts[article["city_id"]] += 1
        selected.append(article)
        if len(selected) >= MAX_TOTAL:
            break
    return selected


def main():
    cities = json.loads(CITIES_PATH.read_text(encoding="utf-8"))
    matcher = CityMatcher(cities)
    cutoff = datetime.now(timezone.utc) - timedelta(days=MAX_AGE_DAYS)

    # Start from the previous archive so history accumulates between runs.
    articles_by_link = {}
    for article in load_existing(cutoff):
        if article.get("city_id") == "national":
            # Re-run the (improved) matcher on items that previously found no city.
            article["city_id"] = matcher.match(article["title"], article.get("summary", ""))
        articles_by_link[article["link"]] = article

    specs = build_feed_specs(cities)
    session = make_session()
    failed, ok_feeds, fetched_entries = [], 0, 0

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        futures = [pool.submit(fetch_feed, session, spec) for spec in specs]
        for future in as_completed(futures):
            spec, entries, error = future.result()
            if error:
                failed.append((spec["url"], error))
                continue
            ok_feeds += 1
            for entry in entries:
                article = build_article(entry, spec, matcher, cutoff)
                if article:
                    fetched_entries += 1
                    articles_by_link[article["link"]] = article

    # Drop same-title duplicates coming from the same publisher.
    seen, deduped = set(), []
    for article in articles_by_link.values():
        key = (normalize(article["title"]), normalize(article["source"]))
        if key in seen:
            continue
        seen.add(key)
        deduped.append(article)

    articles = select_articles(deduped)
    payload = {
        "updated_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "articles": articles,
    }
    OUTPUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    by_city = Counter(a["city_id"] for a in articles)
    print(f"Feeds ok: {ok_feeds}/{len(specs)} | fresh entries: {fetched_entries} | wrote {len(articles)} articles")
    print(f"Cities with news: {len([c for c in by_city if c != 'national'])} | national: {by_city.get('national', 0)}")
    print("Top cities:", ", ".join(f"{c}={n}" for c, n in by_city.most_common(10)))
    empty = [c["id"] for c in cities if c.get("id") and c["id"] != "national" and by_city.get(c["id"], 0) == 0]
    if empty:
        print(f"Cities with no articles ({len(empty)}): {', '.join(empty)}")
    for url, error in failed[:20]:
        print(f"  FAILED {url}: {error}")
    if len(failed) > 20:
        print(f"  ... and {len(failed) - 20} more failures")


if __name__ == "__main__":
    main() 