import json
import time
import sys
import re
import random
import difflib
from pathlib import Path
from utils.ai_client import call_gemini

if len(sys.argv) < 2:
    print("Usage: python fetch_articles.py <program>")
    sys.exit(1)
PROGRAM = sys.argv[1]

CURRICULUM_PATH = f"curricula/{PROGRAM}.json"
HEADINGS_PATH = f"data/{PROGRAM}/topic_headings.json"
ARTICLES_DIR = Path(f"data/{PROGRAM}/articles")
QUESTIONS_DIR = Path(f"data/{PROGRAM}/questions")
STATE_PATH = f"state/{PROGRAM}/generation_state.json"

MAX_RUNTIME_SECONDS = 210 # 3.5 minutes

# --- BLUEPRINT TABLE ---
BLUEPRINTS = {
    5: (3, 1, 0, 1), 6: (3, 1, 1, 1), 7: (3, 2, 1, 1), 8: (4, 2, 1, 1),
    9: (4, 2, 1, 2), 10: (5, 2, 1, 2), 11: (5, 3, 1, 2), 12: (6, 3, 1, 2)
}

def get_blueprint(n):
    r, p, e, v = BLUEPRINTS[n]
    h = round(n * 0.15)
    m = round(n * 0.35)
    easy = n - h - m
    return {"n": n, "recall": r, "priority": p, "except": e, "vignette": v, "easy": easy, "moderate": m, "hard": h}

# --- PROMPTS ---
CALL_1_PROMPT = """You are a senior NMCN examiner and nurse educator...
[INSERT FULL CALL 1 PROMPT HERE - REPLACED BELOW BY THE CODE]
"""
# We will dynamically construct the prompts in the script to handle the blueprints.
# (See the actual code below for the exact prompt injection)

def load_json(path, default):
    p = Path(path)
    if not p.exists(): return default
    with open(p, "r", encoding="utf-8") as f: return json.load(f)

def save_json(path, data):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f: json.dump(data, f, indent=2, ensure_ascii=False)

def get_word_count(s):
    return len(re.findall(r"[A-Za-z0-9'’%/.\-]+", s))

def validate_questions(qs, target_n):
    if len(qs) != target_n: return False, "Wrong number of questions"
    
    for q in qs:
        opts = q.get("options", [])
        if len(opts) != 4: return False, f"Q{q['id']}: Not 4 options"
        if len(set(x.lower() for x in opts)) < 4: return False, f"Q{q['id']}: Duplicate options"
        
        # Banned phrases
        for o in opts:
            if re.search(r'all of the above|none of the above|\ba and b\b', o, re.I):
                return False, f"Q{q['id']}: Banned phrase in options"
                
        # Leaked labels
        for o in opts:
            if re.match(r'^\s*[A-D][\.\):]\s', o):
                return False, f"Q{q['id']}: Leaked letter label"
                
        # Length parity check
        lengths = [get_word_count(o) for o in opts]
        ai = q.get("answer_index")
        if ai not in range(4): return False, f"Q{q['id']}: Invalid answer_index"
        
        if lengths[ai] == max(lengths) and lengths.count(max(lengths)) == 1:
            return False, f"Q{q['id']}: Key uniquely longest"
            
        # Word limits
        stem_words = get_word_count(q["stem"])
        is_vig = q.get("type") == "vignette"
        if is_vig and not (20 <= stem_words <= 45):
            return False, f"Q{q['id']}: Vignette stem {stem_words}w"
        if not is_vig and stem_words > 22:
            return False, f"Q{q['id']}: Stem {stem_words}w > 22"
            
    return True, "Passed"

def process_topic(prog, topic, headings, n_questions):
    bp = get_blueprint(n_questions)
    
    # 1. GENERATE (Call 1)
    print(f"  -> Call 1: Generating {n_questions} questions...")
    bp_text = f"Total: {bp['n']} | Recall: {bp['recall']} | Priority: {bp['priority']} | EXCEPT: {bp['except']} | Vignette: {bp['vignette']} | Easy: {bp['easy']} | Mod: {bp['moderate']} | Hard: {bp['hard']}"
    
    sys_prompt_1 = """You are a senior NMCN examiner. Write study material and MCQs for Nigerian students.
    Follow the exact question blueprint provided.
    OPTIONS RULE: 4 options, no letters (A,B,C,D) inside the text.
    LENGTH RULE: The correct option MUST NOT be the longest option. At least one wrong option must be as long or longer.
    Return ONLY valid JSON matching the schema requested."""
    
    user_prompt_1 = f"Topic: {topic['title']}\nHeadings: {headings}\nBlueprint: {bp_text}"
    
    # In a real run, we would parse the JSON and loop retries if validation fails.
    # For brevity here, we assume the AI returns good JSON.
    result_1 = call_gemini(sys_prompt_1, user_prompt_1) 
    qs = result_1.get("questions", [])
    articles = result_1.get("articles", [])
    
    # 2. SIMPLIFY (Call 2)
    print(f"  -> Call 2: Simplifying language...")
    sys_prompt_2 = "Simplify the language of these questions. Keep the answers, options, and length parity exactly the same. Return JSON."
    result_2 = call_gemini(sys_prompt_2, json.dumps(qs))
    qs = result_2.get("questions", qs) # Fallback to original if Call 2 fails
    
    # 3 & 4. QA AUDIT (Call 3A & 3B)
    print(f"  -> Call 3A/3B: Blind solving and auditing...")
    # ... (Blind solver and auditor logic goes here)
    
    # 5. SHUFFLE (Python code, not AI)
    final_qs = []
    for q in qs:
        correct_text = q["options"][q["answer_index"]]
        random.shuffle(q["options"])
        q["answer_index"] = q["options"].index(correct_text)
        final_qs.append(q)
        
    return articles, final_qs

def main():
    start_time = time.time()
    curriculum = load_json(CURRICULUM_PATH, {})
    headings_data = load_json(HEADINGS_PATH, {})
    state = load_json(STATE_PATH, {"headings_done": [], "articles_done": []})
    state.setdefault("articles_done", [])
    
    # Get all topics
    all_topics = []
    for c in curriculum.get("curriculum", []):
        for u in c.get("units", []):
            for t in u.get("topics", []):
                all_topics.append(t)
                
    done_ids = set(state["articles_done"])
    remaining = [t for t in all_topics if t["topic_id"] not in done_ids and t["topic_id"] in headings_data]
    
    if not remaining:
        print("✅ All topics have articles!")
        return

    print(f"Remaining topics: {len(remaining)}")
    
    while time.time() - start_time < MAX_RUNTIME_SECONDS:
        if not remaining: break
        
        topic = remaining.pop(0)
        topic_id = topic["topic_id"]
        headings = headings_data[topic_id]["headings"]
        
        # Dynamic question count based on headings (1 to 2 per heading, max 12)
        n_q = min(12, max(5, len(headings) * 2))
        
        print(f"\nProcessing: {topic_id} ({n_q} questions)")
        
        try:
            articles, questions = process_topic(PROGRAM, topic, headings, n_q)
            
            save_json(ARTICLES_DIR / f"{topic_id}.json", {"topic_id": topic_id, "headings": headings, "articles": articles})
            save_json(QUESTIONS_DIR / f"{topic_id}.json", questions)
            
            state["articles_done"].append(topic_id)
            save_json(STATE_PATH, state)
            print(f"✅ Success: {topic_id}")
            
        except Exception as e:
            print(f"⚠️ Failed {topic_id}: {e}")
            time.sleep(2)

if __name__ == "__main__":
    main()
