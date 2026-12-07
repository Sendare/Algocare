import json
import time
import sys
import re
from pathlib import Path
from utils.ai_client import call_gemini

if len(sys.argv) < 2:
    print("Usage: python fetch_topics.py <program>")
    sys.exit(1)
PROGRAM = sys.argv[1]
CURRICULUM_PATH = f"curricula/{PROGRAM}.json"
MAX_RUNTIME_SECONDS = 210 # 3.5 minutes hard stop

SYSTEM_PROMPT = """You are an expert curriculum designer for the Nursing and Midwifery Council of Nigeria (NMCN).
You are building the syllabus for a Nigerian nursing/midwifery program.
I am giving you a GROUP of related courses (e.g., Course I, Course II, Course III). 
You must generate the "units" and "topics" for ALL of them in a single response, distributing the topics logically between the parts.

CRITICAL RULES:
1. NO OVERLAPS: If you are generating "Anatomy I" and "Anatomy II", put upper limb/thorax in Part I and lower limb/abdomen in Part II. Do NOT duplicate topics. The AI must understand the curriculum boundary between parts.
2. Context: This is for Nigerian students. Use standard NMCN terminology and local context.
3. Structure: For EACH course in the group, return 3 to 5 units. Each unit should have 3 to 8 topics.
4. Format: Return ONLY valid JSON. Do not include markdown fences or commentary.

Return exactly this schema:
{
  "COURSE_CODE_1": {
    "units": [
      { "unit_name": "Unit 1 Name", "topics": ["Topic 1", "Topic 2"] }
    ]
  },
  "COURSE_CODE_2": {
    "units": [
      { "unit_name": "Unit 1 Name", "topics": ["Topic 1", "Topic 2"] }
    ]
  }
}"""

def load_json(path, default):
    p = Path(path)
    if not p.exists(): return default
    with open(p, "r", encoding="utf-8") as f: return json.load(f)

def save_json(path, data):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)

def get_base_name(name):
    # Strips roman numerals (I, II, III, IV, V) and whitespace from the end
    return re.sub(r'\s+(I|II|III|IV|V|1|2|3|4|5)$', '', name).strip()

def main():
    start_time = time.time()
    curriculum = load_json(CURRICULUM_PATH, {"curriculum": []})
    
    # Find all empty courses
    empty_courses = [c for c in curriculum["curriculum"] if not c.get("units")]
    if not empty_courses:
        print("✅ All courses already have topics!")
        return

    # Group by base name
    groups = {}
    for c in empty_courses:
        base = get_base_name(c["course_name"])
        if base not in groups:
            groups[base] = []
        groups[base].append(c)

    # Get the first group to process
    target_group_name = list(groups.keys())[0]
    target_group = groups[target_group_name]
    
    print(f"Processing group: {target_group_name} ({len(target_group)} courses)...")
    for c in target_group:
        print(f"  - {c['course_id']}: {c['course_name']}")
    
    # Build user prompt
    user_prompt_lines = ["Generate topics for the following courses:"]
    for c in target_group:
        user_prompt_lines.append(f"- {c['course_id']}: {c['course_name']}")
    user_prompt = "\n".join(user_prompt_lines)
    
    try:
        result = call_gemini(SYSTEM_PROMPT, user_prompt)
        
        # Process each course in the group based on the AI response
        for c in target_group:
            course_id = c["course_id"]
            ai_data = result.get(course_id)
            
            if not ai_data or not ai_data.get("units"):
                print(f"⚠️ AI did not return data for {course_id}")
                continue
                
            formatted_units = []
            for u_idx, u in enumerate(ai_data["units"], start=1):
                unit_name = u.get("unit_name", f"Unit {u_idx}")
                formatted_topics = []
                for t_idx, t_name in enumerate(u.get("topics", []), start=1):
                    topic_id = f"{course_id}_U{u_idx}_T{t_idx}"
                    formatted_topics.append({
                        "topic_id": topic_id,
                        "title": t_name,
                        "order": t_idx,
                        "path": [c["course_name"], unit_name],
                        "coverage": []
                    })
                formatted_units.append({
                    "unit_name": unit_name,
                    "topics": formatted_topics
                })
                
            # Update the curriculum in place
            for i, original in enumerate(curriculum["curriculum"]):
                if original["course_id"] == course_id:
                    curriculum["curriculum"][i]["units"] = formatted_units
                    break
                    
            total_topics = sum(len(u["topics"]) for u in formatted_units)
            print(f"✅ Generated {len(formatted_units)} units and {total_topics} topics for {course_id}.")
            
        save_json(CURRICULUM_PATH, curriculum)
        print("✅ Saved all updates.")
        
    except Exception as e:
        print(f"⚠️ Failed to process group: {e}")

if __name__ == "__main__":
    main()
