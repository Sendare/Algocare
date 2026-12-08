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
    """Handles the case where call_gemini returns a dict or a string."""
    if isinstance(res, dict):
        return res
    if isinstance(res, str):
        match = re.search(r'\{.*\}', res, re.DOTALL)
        if match:
            return json.loads(match.group(0))
        return json.loads(res)
    return {}

def validate_and_clean(q):
    try:
        q["stem"] = str(q.get("stem", "")).strip()
        
        raw_opts = q.get("options", [])
        # Handle if AI returns options as a dict (e.g. {"A": "text", "B": "text"})
        if isinstance(raw_opts, dict):
            opts = [str(v).strip() for k, v in sorted(raw_opts.items())]
        elif isinstance(raw_opts, list):
            opts = []
            for o in raw_opts:
                if isinstance(o, dict):
                    vals = list(o.values())
                    opts.append(str(vals[0]).strip() if vals else "")
                else:
                    opts.append(str(o).strip())
        else:
            return False
            
        if len(opts) != 4: return False
        if len(set(x.lower() for x in opts)) < 4: return False
        
        # Strip leaked labels
        opts = [re.sub(r'^\s*[A-D][\.\):]\s*', '', o) for o in opts]
        q["options"] = opts

        if any(re.search(r'all of the above|none of the above|\ba and b\b', o, re.I) for o in opts): return False
        
        ai = int(q.get("answer_index", -1))
        if ai not in range(4): return False
        q["answer_index"] = ai
        
        # Length Cue
        lengths = [word_count(o) for o in opts]
        other_lengths = [l for idx, l in enumerate(lengths) if idx != ai]
        max_other = max(other_lengths) if other_lengths else 0
        if lengths[ai] > max_other + 2: return False
            
        sw = word_count(q["stem"])
        q_type = str(q.get("type", "")).lower()
        if q_type == "vignette" and not (15 <= sw <= 50): return False
        if q_type != "vignette" and sw > 25: return False
            
        return True
    except Exception as e:
        print(f"      ⚠️ Validation crash on Q{q.get('id')}: {e}")
        return False

def process_topic(topic, headings, n_q_target):
    sys_1 = f"""You are an expert NMCN examiner for Nigerian nursing students.
    Generate exactly {n_q_target} questions.
    MIX: Approx 45% recall, 20% priority, 10% EXCEPT, 25% vignette.
    
    OPTIONS RULE: 4 options, no letters inside the text. Return options as a simple ARRAY of strings.
    LENGTH RULE: The correct option MUST NOT be more than 2 words longer than the longest distractor.
    
    EXPLANATION RULE: Write the explanation in 2 to 4 sentences (25-70 words).
    1. State the correct answer and the core reason it is correct.
    2. Name the single most tempting wrong option and say precisely why it is wrong.
    3. Never mention "the article" or "the text".
    
    ARTICLE RULE: Write concise articles (150-250 words per heading) to save output tokens.
    
    Return ONLY valid JSON: {{"articles": [{{"heading": "...", "content_markdown": "..."}}], "questions": [{{"id": 1, "type": "recall|priority|except|vignette", "difficulty": "easy|moderate|hard", "stem": "...", "options": ["...","...","...","..."], "answer_index": 0, "explanation": "..."}}]}}"""
    
    user_1 = f"Topic: {topic['title']}\nHeadings: {headings}\nGenerate {n_q_target} questions and the articles."
    
    try:
        res_1_raw = call_gemini(sys_1, user_1)
        res_1 = get_dict_or_json(res_1_raw)
        
        articles = res_1.get("articles", [])
        raw_qs = res_1.get("questions", [])
        
        valid_qs = []
        for q in raw_qs:
            if validate_and_clean(q):
                valid_qs.append(q)
                
        if len(valid_qs) < 10: 
            raise Exception(f"Only {len(valid_qs)} valid questions generated (need at least 10)")
            
        print(f"    Generated {len(valid_qs)}/{n_q_target} valid questions.")
        
        # QA Audit
        sys_3a = "Answer these MCQs based ONLY on standard medical knowledge. Return JSON array: [{\"id\": 1, \"chosen_index\": 0}]"
        q_payload = [{"id": q["id"], "stem": q["stem"], "options": q["options"]} for q in valid_qs]
        res_3a_raw = call_gemini(sys_3a, json.dumps(q_payload))
        res_3a = get_dict_or_json(res_3a_raw)
        
        if isinstance(res_3a, dict) and "results" in res_3a:
            res_3a = res_3a["results"]
        elif not isinstance(res_3a, list):
            res_3a = []
            
        blind_results = {item.get("id"): item.get("chosen_index") for item in res_3a if isinstance(item, dict)}
        
        final_qs = []
        for q in valid_qs:
            if blind_results.get(q["id"]) != q["answer_index"]:
                print(f"      ⚠️ Q{q['id']} failed blind audit. Dropping.")
                continue
            
            correct_text = q["options"][q["answer_index"]]
            random.shuffle(q["options"])
            q["answer_index"] = q["options"].index(correct_text)
            final_qs.append(q)
            
        if len(final_qs) < 10:
            raise Exception(f"Only {len(final_qs)} questions passed the blind audit (need at least 10)")
            
        return articles, final_qs
        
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
        
        n_q_target = 20
        print(f"\nProcessing {tid} (Requesting {n_q_target} Qs)...")
        arts, qs = process_topic(topic, headings, n_q_target)
        
        if arts and len(qs) >= 10:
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
