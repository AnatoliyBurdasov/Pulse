"""Local, deterministic personal practice plan. Does not read or write the database."""
from copy import deepcopy
from fractions import Fraction
import unicodedata
import math


def label(value):
    return " ".join(unicodedata.normalize("NFKC", value or "").split())


def key(value):
    return label(value).lower()


def signature(q):
    # Reordering choices must not turn an old question into a new one.
    # Matching questions often share a generic instruction; distinguish their left-hand tasks.
    return (key(q["prompt"]), tuple(sorted(key(x) for x in q.get("left", []))))


def valid_grade(value, points):
    return type(value) in (int, float) and math.isfinite(value) and 0 <= value <= points


def build_plan(work, student, bank, count=10, topic_limit=3, fresh=True):
    """Prioritize low weighted scores, then spread questions across selected topics.
    Bank entries must be teacher-reviewed and in the same nonempty subject AND group.
    No ungraded answer or untagged question is diagnosed as a learning error.
    """
    groups = {}
    missing_topics = pending = 0
    source_signatures = {signature(q) for q in work["questions"]}
    for i, q in enumerate(work["questions"]):
        points = q["points"]
        grade = student["grades"][i] if i < len(student["grades"]) else None
        if not valid_grade(grade, points):
            pending += 1
            continue
        topic = key(q.get("topic", ""))
        if not topic:
            if grade < points:
                missing_topics += 1
            continue
        g = groups.setdefault(topic, dict(key=topic, name=label(q["topic"]), checked=0,
                                         earned=Fraction(0), possible=0, mistakes=[]))
        g["checked"] += 1
        g["earned"] += Fraction(str(grade))
        g["possible"] += points
        if grade < points:
            g["mistakes"].append((Fraction(str(grade)) / points, i, q))
    weak = [g for g in groups.values() if g["mistakes"]]
    weak.sort(key=lambda g: (g["earned"]/g["possible"], -len(g["mistakes"]), g["key"]))
    selected = weak[:topic_limit] if topic_limit else weak
    selected_keys = {g["key"] for g in selected}
    queues = {g["key"]: [] for g in selected}
    seen = set(source_signatures)
    # The bank is ordered by most recently updated work (with stable tie breaking).
    # Match the precise learning objective if one exists, then difficulty; never assume
    # that synonyms between topic names or differently named groups mean the same thing.
    subject, group = key(work.get("subject", "")), key(work.get("group", ""))
    if fresh and subject and group:
        for other in bank:
            if (other["id"] == work["id"] or other.get("demo")
                or key(other.get("subject", "")) != subject or key(other.get("group", "")) != group):
                continue
            for i, q in enumerate(other["questions"]):
                t = key(q.get("topic", ""))
                sig = signature(q)
                if t not in selected_keys or sig in seen or q.get("review", {}).get("state") != "reviewed":
                    continue
                seen.add(sig)
                queues[t].append(dict(question=q, origin="new", workId=other["id"],
                                      workTitle=other["title"], number=i+1))
    for g in selected:
        t = g["key"]
        focuses = {key(q.get("review", {}).get("focus", "")) for _,_,q in g["mistakes"]} - {""}
        difficulties = {q.get("difficulty") for _,_,q in g["mistakes"]}
        queues[t].sort(key=lambda p: (key(p["question"].get("review", {}).get("focus", "")) not in focuses,
                                      p["question"].get("difficulty") not in difficulties))
        for _,i,q in sorted(g["mistakes"], key=lambda p: (p[0],p[1])):
            queues[t].append(dict(question=q, origin="repeat", workId=work["id"],
                                  workTitle=work["title"], number=i+1))
    # Round robin starts at weakest theme; duplicate prompts are never selected twice.
    items, used = [], set()
    positions = {g["key"]: 0 for g in selected}
    while len(items) < count:
        advanced = False
        for g in selected:
            t = g["key"]
            while positions[t] < len(queues[t]):
                candidate = queues[t][positions[t]]
                positions[t] += 1
                sig = signature(candidate["question"])
                if sig in used:
                    continue
                used.add(sig)
                item = deepcopy(candidate)
                item["topicKey"] = t
                items.append(item)
                advanced = True
                break
            if len(items) >= count:
                break
        if not advanced:
            break
    topics = [
        dict(name=g["name"], key=g["key"], percent=float(g["earned"]/g["possible"]*100),
             checked=g["checked"], errors=len(g["mistakes"]),
             total=sum(key(q.get("topic","")) == g["key"] for q in work["questions"]),
             new=sum(p["topicKey"]==g["key"] and p["origin"]=="new" for p in items),
             repeat=sum(p["topicKey"]==g["key"] and p["origin"]=="repeat" for p in items))
        for g in selected
    ]
    return dict(items=items, topics=topics, requested=count, count=len(items),
                new=sum(p["origin"]=="new" for p in items),
                repeat=sum(p["origin"]=="repeat" for p in items),
                ignoredUngraded=pending, ignoredUntagged=missing_topics,
                otherErrorTopics=len(weak)-len(selected), bankEligible=bool(subject and group))
