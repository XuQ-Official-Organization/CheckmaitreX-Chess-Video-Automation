"""Cross-run content and caption duplicate checks for the publishing gate."""
import json
import re
import unicodedata

_STOPWORDS = {
    "the", "a", "an", "and", "or", "of", "in", "on", "to", "for", "with", "is", "are",
    "how", "why", "what", "your", "you", "it", "that", "this", "from", "at", "by", "as",
    "be", "when", "not", "his", "her", "their", "was", "were", "but", "they", "he", "she",
    "we", "our", "them", "then", "than", "into", "over", "after", "before", "while",
}


def _normalize(value):
    value = unicodedata.normalize("NFKD", str(value or ""))
    value = "".join(ch for ch in value if not unicodedata.combining(ch))
    return " ".join(re.findall(r"[a-z0-9]+", value.lower()))


def _tokens(value):
    return {word for word in _normalize(value).split() if len(word) > 2 and word not in _STOPWORDS}


def _similarity(left, right):
    if not left or not right:
        return 0.0
    return len(left & right) / len(left | right)


def _overlap(left, right):
    if not left or not right:
        return 0.0
    return len(left & right) / min(len(left), len(right))


def _payload(row):
    raw = row.get("content_payload")
    if isinstance(raw, str):
        try:
            return json.loads(raw)
        except (TypeError, ValueError):
            return {}
    return raw if isinstance(raw, dict) else {}


def _snapshot(row):
    payload = _payload(row)
    return {
        "video_id": row.get("video_id") or row.get("videoId"),
        "status": row.get("status"),
        "title": row.get("video_title") or payload.get("title") or row.get("title") or "",
        "subtitle": row.get("video_subtitle") or payload.get("subtitle") or row.get("subtitle") or "",
        "caption": payload.get("caption") or row.get("caption") or "",
        "moves": payload.get("moves") or row.get("moves") or [],
        "segments": payload.get("segments") or row.get("segments") or [],
    }


def _narration(item):
    return " ".join(
        segment.get("text", "")
        for segment in item.get("segments", [])
        if isinstance(segment, dict)
    )


def _moves(item):
    return [_normalize(move) for move in item.get("moves", []) if _normalize(move)]


def _story_text(item):
    return " ".join((
        item.get("title", ""),
        item.get("subtitle", ""),
        item.get("caption", ""),
        _narration(item),
    ))


def find_duplicate_content(candidate, recent_posts):
    """Return a reason when a candidate repeats a previously posted story."""
    candidate_caption = _tokens(candidate.get("caption") or "")
    candidate_narration = _tokens(_narration(candidate))
    candidate_story = _tokens(_story_text(candidate))
    candidate_moves = _moves(candidate)
    candidate_id = candidate.get("videoId") or candidate.get("video_id")
    seen = set()

    for row in recent_posts or []:
        if not isinstance(row, dict) or row.get("status") != "posted":
            continue
        prior = _snapshot(row)
        if candidate_id and prior["video_id"] == candidate_id:
            continue
        key = prior["video_id"] or (prior["title"], prior["subtitle"])
        if key in seen:
            continue
        seen.add(key)

        caption_score = _similarity(candidate_caption, _tokens(prior["caption"]))
        if caption_score >= 0.82:
            return f"caption similarity {caption_score:.2f} with {prior['title']!r}"

        prior_narration = _tokens(_narration(prior))
        narration_score = _similarity(candidate_narration, prior_narration)
        narration_overlap = _overlap(candidate_narration, prior_narration)
        story_score = _similarity(candidate_story, _tokens(_story_text(prior)))
        prior_moves = _moves(prior)
        move_score = _similarity(set(candidate_moves), set(prior_moves))
        same_line = bool(candidate_moves) and candidate_moves == prior_moves

        if same_line and narration_overlap >= 0.58 and len(candidate_narration) >= 7:
            return f"same chess line and repeated narration ({narration_score:.2f}) with {prior['title']!r}"
        if narration_score >= 0.78 and (story_score >= 0.52 or move_score >= 0.50):
            return f"story/narration similarity ({story_score:.2f}/{narration_score:.2f}) with {prior['title']!r}"
        if story_score >= 0.76 and narration_score >= 0.68:
            return f"overall story similarity ({story_score:.2f}) and narration overlap with {prior['title']!r}"
        if move_score >= 0.85 and narration_score >= 0.70:
            return f"chess-line similarity {move_score:.2f} and narration similarity {narration_score:.2f} with {prior['title']!r}"

    return None
