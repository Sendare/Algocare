import json
import time
import sys
import re
import random
import traceback
from pathlib import Path
from utils.ai_client import call_gemini

PROGRAM = sys.argv[1] if len(sys.argv) > 1 else "nursing"
CURRICULUM_PATH = f"curricula/{PROGRAM}.json"
HEADINGS_PATH = f"data/{PROGRAM}/topic_headings.json"
ARTICLES_DIR = Path(f"data/{PROGRAM}/articles")
QUESTIONS_DIR = Path(f"data/{PROGRAM}/questions")
STATE_PATH = f"state/{PROGRAM}/generation_state.json"
MAX_RUNTIME_SECONDS = 210

def load_json(path, default):
    p = Path(path)
    return json.loads(p.read_text()) if p.exists() else default

def save_json(path, data):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")

def word_count(s): 
    if not isinstance(s, str): return 0
    return len(re.findall(r"[A-Za-z0-9'’%/.\-]+", s))

def get_dict_or_json(res):
    if isinstance(res, dict): return res
    if isinstance(res, str):
        match = re.search(r'\{.*\}', res, re.DOTALL)
        if match: return json.loads(match.group(0))
        return json.loads(res)
    return {}

def validate_and_clean(q):
    try:
        q["stem"] = str(q.get("stem", "")).strip()
        raw_opts = q.get("options", [])
        
        if isinstance(raw_opts, dict):
            opts = [str(v).strip() for k, v in sorted(raw_opts.items())]
        elif isinstance(raw_opts, list):
            opts = [str(o.get("text") if isinstance(o, dict) else o).strip() for o in raw_opts]
        else:
            return False
            
        if len(opts) != 4: return False
        opts = [re.sub(r'^\s*[A-D][\.\):]\s*', '', o) for o in opts]
        if len(set(x.lower() for x in opts)) < 4: return False
        
        q["options"] = opts
        if any(re.search(r'all of the above|none of the above', o, re.I) for o in opts): return False
        
        ai = int(q.get("answer_index", -1))
        if ai not in range(4): return False
        q["answer_index"] = ai
        
        # Relaxed length check (+3 words allowed)
        lengths = [word_count(o) for o in opts]
        other_lengths = [l for idx, l in enumerate(lengths) if idx != ai]
        max_other = max(other_lengths) if other_lengths else 0
        if lengths[ai] > max_other + 3: return False
            
        sw = word_count(q["stem"])
        if sw > 30: return False
            
        return True
    except Exception:
        return False

def process_topic(topic, headings):
    sys_1 = """You are an expert NMCN examiner for Nigerian nursing students.
    Generate exactly 10 high-quality multiple-choice questions and the corresponding study articles.
    
    OPTIONS RULE: Return 4 options as a simple array of strings. No letters (A, B, C) inside the text.
    LENGTH RULE: Keep option lengths similar. The correct answer should not be noticeably longer than the others.
    EXPLANATION RULE: Explain why the correct answer is right, and why the best distractor is wrong (2-3 sentences).
    ARTICLE RULE: Write concise articles (150-200 words per heading).
    
    Return ONLY valid JSON: {"articles": [{"heading": "...", "content_markdown": "..."}], "questions": [{"id": 1, "stem": "...", "options": ["...","...","...","..."], "answer_index": 0, "explanation": "..."}]}"""
    
    user_1 = f"Topic: {topic['title']}\nHeadings: {headings}\nGenerate 10 questions and the articles."
    
    try:
        res_1_raw = call_gemini(sys_1, user_1)
        res_1 = get_dict_or_json(res_1_raw)
        
        articles = res_1.get("articles", [])
        raw_qs = res_1.get("questions", [])
        
        valid_qs = []
        for q in raw_qs:
            if validate_and_clean(q):
                # Shuffle options
                correct_text = q["options"][q["answer_index"]]
                random.shuffle(q["options"])
                q["answer_index"] = q["options"].index(correct_text)
                valid_qs.append(q)
                
        if len(valid_qs) < 5: 
            raise Exception(f"Only {len(valid_qs)} valid questions generated (need at least 5)")
            
        print(f"    Generated {len(valid_qs)}/10 valid questions.")
        return articles, valid_qs
        
    except Exception as e:
        print(f"\n❌ FULL ERROR TRACE for {topic['topic_id']}:")
        traceback.print_exc()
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
    if not remaining: 
        print("✅ All done!"); return
    
    print(f"Remaining: {len(remaining)} topics.")
    
    while time.time() - start < MAX_RUNTIME_SECONDS and remaining:
        topic = remaining.pop(0)
        tid = topic["topic_id"]
        headings = headings_data[tid]["headings"]
        
        print(f"\nProcessing {tid}...")
        arts, qs = process_topic(topic, headings)
        
        if arts and len(qs) >= 5:
            save_json(ARTICLES_DIR / f"{tid}.json", {"topic_id": tid, "headings": headings, "articles": arts})
            save_json(QUESTIONS_DIR / f"{tid}.json", qs)
            state["articles_done"].append(tid)
            save_json(STATE_PATH, state)
            print(f"✅ Saved {tid} with {len(qs)} questions.")
        else:
            print(f"❌ Failed to generate adequate content for {tid}.")
            time.sleep(2)

if __name__ == "__main__":
    main()
