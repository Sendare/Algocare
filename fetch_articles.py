import json
import time
import sys
import re
import random
from pathlib import Path
from utils.ai_client import call_gemini

PROGRAM = sys.argv[1] if len(sys.argv) > 1 else "nursing"
CURRICULUM_PATH = f"curricula/{PROGRAM}.json"
HEADINGS_PATH = f"data/{PROGRAM}/topic_headings.json"
ARTICLES_DIR = Path(f"data/{PROGRAM}/articles")
QUESTIONS_DIR = Path(f"data/{PROGRAM}/questions")
STATE_PATH = f"state/{PROGRAM}/generation_state.json"
MAX_RUNTIME_SECONDS = 210

BLUEPRINTS = {5: (3,1,0,1), 6: (3,1,1,1), 7: (3,2,1,1), 8: (4,2,1,1), 9: (4,2,1,2), 10: (5,2,1,2), 11: (5,3,1,2), 12: (6,3,1,2)}

def get_bp(n):
    r, p, e, v = BLUEPRINTS[n]
    h = round(n * 0.15); m = round(n * 0.35); easy = n - h - m
    return f"Total: {n} | Recall: {r} | Priority: {p} | EXCEPT: {e} | Vignette: {v} | Easy: {easy} | Mod: {m} | Hard: {h}"

def load_json(path, default):
    p = Path(path)
    return json.loads(p.read_text()) if p.exists() else default

def save_json(path, data):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")

def word_count(s): return len(re.findall(r"[A-Za-z0-9'’%/.\-]+", s))

def validate_qs(qs, n_target):
    if len(qs) != n_target: return False
    for q in qs:
        opts = q.get("options", [])
        if len(opts) != 4: return False
        if len(set(x.lower() for x in opts)) < 4: return False
        if any(re.search(r'all of the above|none of the above|\ba and b\b', o, re.I) for o in opts): return False
        if any(re.match(r'^\s*[A-D][\.\):]\s', o) for o in opts): return False
        ai = q.get("answer_index")
        if ai not in range(4): return False
        lengths = [word_count(o) for o in opts]
        if lengths[ai] == max(lengths) and lengths.count(max(lengths)) == 1: return False
        sw = word_count(q["stem"])
        if q.get("type") == "vignette" and not (20 <= sw <= 45): return False
        if q.get("type") != "vignette" and sw > 22: return False
    return True

def process_topic(topic, headings, n_q):
    sys_1 = f"""You are an expert NMCN examiner for Nigerian nursing students.
    Follow this exact blueprint: {get_bp(n_q)}
    OPTIONS RULE: 4 options, no letters inside the text.
    LENGTH RULE: The correct option MUST NOT be the longest. At least one distractor must be as long or longer.
    
    EXPLANATION RULE: Write the explanation in 2 to 4 sentences (25-70 words).
    1. State the correct answer and the core reason it is correct.
    2. Name the single most tempting wrong option and say precisely why it is wrong.
    3. Never mention "the article" or "the text".
    
    Return valid JSON: {{"articles": [{{"heading": "...", "content_markdown": "..."}}], "questions": [{{"id": 1, "type": "...", "difficulty": "...", "stem": "...", "options": ["...","...","...","..."], "answer_index": 0, "explanation": "..."}}]}}"""
    user_1 = f"Topic: {topic['title']}\nHeadings: {headings}\nGenerate {n_q} questions and the articles."
    
    try:
        res_1 = call_gemini(sys_1, user_1)
        articles = res_1.get("articles", [])
        qs = res_1.get("questions", [])
        
        if not validate_qs(qs, n_q):
            raise Exception("Validation failed on initial generation")
            
        sys_2 = "Simplify the language of these questions. Keep answer_index and option lengths exactly the same. Return valid JSON."
        res_2 = call_gemini(sys_2, json.dumps(qs))
        qs = res_2.get("questions", qs)
        
        # QA Audit (Blind + Key Check)
        sys_3a = "Answer these MCQs based ONLY on standard medical knowledge. Return JSON: [{\"id\": 1, \"chosen_index\": 0}]"
        res_3a = call_gemini(sys_3a, json.dumps([{"id": q["id"], "stem": q["stem"], "options": q["options"]} for q in qs]))
        blind_results = {item["id"]: item["chosen_index"] for item in res_3a}
        
        final_qs = []
        for q in qs:
            if blind_results.get(q["id"]) != q["answer_index"]:
                print(f"  ⚠️ Q{q['id']} failed blind audit (AI chose {blind_results.get(q['id'])}, key is {q['answer_index']}). Dropping.")
                continue
            
            # Shuffle options
            correct_text = q["options"][q["answer_index"]]
            random.shuffle(q["options"])
            q["answer_index"] = q["options"].index(correct_text)
            final_qs.append(q)
            
        return articles, final_qs
    except Exception as e:
        print(f"  ⚠️ Error: {e}")
        return [], []

def main():
    start = time.time()
    curriculum = load_json(CURRICULUM_PATH, {})
    headings_data = load_json(HEADINGS_PATH, {})
    state = load_json(STATE_PATH, {"headings_done": [], "articles_done": []})
    state.setdefault("articles_done", [])
    
    all_topics = []
    for c in curriculum.get("curriculum", []):
        for u in c.get("units", []):
            for t in u.get("topics", []):
                all_topics.append(t)
                
    remaining = [t for t in all_topics if t["topic_id"] not in set(state["articles_done"]) and t["topic_id"] in headings_data]
    if not remaining: print("✅ All done!"); return
    
    while time.time() - start < MAX_RUNTIME_SECONDS and remaining:
        topic = remaining.pop(0)
        tid = topic["topic_id"]
        headings = headings_data[tid]["headings"]
        n_q = min(12, max(5, len(headings) * 2))
        
        print(f"\nProcessing {tid} ({n_q} Qs)...")
        arts, qs = process_topic(topic, headings, n_q)
        
        if arts and qs:
            save_json(ARTICLES_DIR / f"{tid}.json", {"topic_id": tid, "headings": headings, "articles": arts})
            save_json(QUESTIONS_DIR / f"{tid}.json", qs)
            state["articles_done"].append(tid)
            save_json(STATE_PATH, state)
            print(f"✅ Saved {tid}")
        else:
            time.sleep(2)

if __name__ == "__main__":
    main()
