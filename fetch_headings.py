import json
import time
import sys
from pathlib import Path
from utils.ai_client import call_gemini

if len(sys.argv) < 2:
    print("Usage: python fetch_headings.py <program>")
    sys.exit(1)
PROGRAM = sys.argv[1]

CURRICULUM_PATH = f"curricula/{PROGRAM}.json"
HEADINGS_PATH = f"data/{PROGRAM}/topic_headings.json"
STATE_PATH = f"state/{PROGRAM}/generation_state.json"

MAX_RUNTIME_SECONDS = 210 # 3.5 minutes hard stop

PROGRAM_LABELS = {
    "nursing": {"students": "nursing students"},
    "midwifery": {"students": "midwifery students"},
}
STUDENTS = PROGRAM_LABELS.get(PROGRAM, {}).get("students", f"{PROGRAM} students")

HEADINGS_SYSTEM_PROMPT = """You are a curriculum content designer for Algocare, an educational platform for {students} in Nigeria.

Given a topic, produce 5 to 10 section headings for an educational article on that topic, in whatever order best teaches THIS specific topic.

Do NOT default to a fixed template like "Definition / Causes / Types / Signs / Diagnosis / Management / Complications / Prevention" unless that genuinely fits. Choose headings the way an experienced lecturer would structure a lesson on this exact subject.

If a list of existing "coverage" points is provided, treat them as a required foundation: keep each one, do not drop any, and add or reorder additional headings around them.

Return ONLY valid JSON, with no markdown fences and no commentary, in exactly this schema:
{{
  "headings": [
    {{"order": 1, "title": "..."}},
    {{"order": 2, "title": "..."}}
  ]
}}""".format(students=STUDENTS)

def load_json(path, default):
    p = Path(path)
    if not p.exists(): return default
    with open(p, "r", encoding="utf-8") as f: return json.load(f)

def save_json(path, data):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)

def get_all_topics(curriculum):
    topics = []
    for c in curriculum.get("curriculum", []):
        for u in c.get("units", []):
            for t in u.get("topics", []):
                topics.append({
                    "topic_id": t.get("topic_id"),
                    "title": t.get("title"),
                    "path": t.get("path"),
                    "coverage": t.get("coverage", []),
                })
    return topics

def generate_headings_for_topic(topic):
    coverage = topic.get("coverage") or []
    path_str = " > ".join(topic.get("path", [])) if topic.get("path") else ""

    user_prompt_lines = [
        f"Topic title: {topic.get('title')}",
        f"Curriculum path: {path_str}",
    ]
    if coverage:
        user_prompt_lines.append("Existing coverage points (must all be kept):")
        for point in coverage: user_prompt_lines.append(f"- {point}")
    else:
        user_prompt_lines.append("No existing coverage points - generate the full list.")

    user_prompt = "\n".join(user_prompt_lines)
    result = call_gemini(HEADINGS_SYSTEM_PROMPT, user_prompt)

    headings = result.get("headings", [])
    if not (5 <= len(headings) <= 10):
        raise ValueError(f"Expected 5-10 headings, got {len(headings)}")

    topic_id = topic["topic_id"]
    formatted_headings = []
    for h in sorted(headings, key=lambda x: x["order"]):
        formatted_headings.append({
            "heading_id": f"{topic_id}_h{h['order']}",
            "order": h["order"],
            "title": h["title"],
        })
    return {"headings": formatted_headings, "source": "coverage_augmented" if coverage else "ai_generated"}

def main():
    start_time = time.time()
    processed_any = False
    
    while time.time() - start_time < MAX_RUNTIME_SECONDS:
        curriculum = load_json(CURRICULUM_PATH, {})
        headings_data = load_json(HEADINGS_PATH, {})
        state = load_json(STATE_PATH, {"headings_done": [], "articles_done": []})
        state.setdefault("headings_done", [])
        
        all_topics = get_all_topics(curriculum)
        
        # SAFETY: Check both the state file AND the actual headings JSON
        done_ids = set(state["headings_done"])
        done_ids.update(headings_data.keys()) 
        
        remaining = [t for t in all_topics if t["topic_id"] not in done_ids]

        if not remaining:
            print("✅ All topics already have headings!")
            break

        # Process exactly ONE topic per API call
        topic = remaining[0]
        topic_id = topic["topic_id"]
        
        try:
            print(f"Generating headings for: {topic_id} - {topic['title']}...")
            result = generate_headings_for_topic(topic)
            headings_data[topic_id] = result
            save_json(HEADINGS_PATH, headings_data)
            
            state["headings_done"].append(topic_id)
            save_json(STATE_PATH, state)
            
            processed_any = True
            print(f"✅ Successfully generated {len(result['headings'])} headings for {topic_id}.")
        except Exception as e:
            print(f"⚠️ Failed on {topic_id}: {e}. Skipping for this run.")
            time.sleep(2) # Small delay before retrying the next topic

    if processed_any:
        print("\n🏁 Time limit reached. Run complete.")
    else:
        print("\n⏱️ Time limit reached without processing any new topics.")

if __name__ == "__main__":
    main()
