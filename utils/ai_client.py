import json
import os
import time
import urllib.error
import urllib.request

# Models to rotate through on 503 errors
MODEL_NAMES = [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-1.5-flash",
    "gemini-1.5-flash-8b"
]

_API_KEYS = None
_CURRENT_KEY_INDEX = 0
_CURRENT_MODEL_INDEX = 0

def _load_api_keys():
    multi = os.environ.get("GEMINI_API_KEYS", "")
    keys = [k.strip() for k in multi.split(",") if k.strip()]
    if not keys:
        single = os.environ.get("GEMINI_API_KEY", "").strip()
        if single:
            keys = [single]
    if not keys:
        raise RuntimeError("No Gemini API key(s) found.")
    return keys

def _get_keys():
    global _API_KEYS
    if _API_KEYS is None:
        _API_KEYS = _load_api_keys()
    return _API_KEYS

def _request_once(system_prompt, user_prompt):
    global _CURRENT_KEY_INDEX, _CURRENT_MODEL_INDEX
    keys = _get_keys()

    payload = {
        "system_instruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"parts": [{"text": user_prompt}]}],
        "generationConfig": {"response_mime_type": "application/json"},
    }
    data = json.dumps(payload).encode("utf-8")

    attempts = 0
    max_attempts = len(keys) * len(MODEL_NAMES)
    last_error_text = None

    while attempts < max_attempts:
        key_index = _CURRENT_KEY_INDEX % len(keys)
        model_index = _CURRENT_MODEL_INDEX % len(MODEL_NAMES)
        
        api_key = keys[key_index]
        model_name = MODEL_NAMES[model_index]
        
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
        req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})

        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                resp_body = json.loads(resp.read().decode("utf-8"))
            _CURRENT_KEY_INDEX = key_index
            _CURRENT_MODEL_INDEX = model_index
            return resp_body["candidates"][0]["content"]["parts"][0]["text"].strip()
            
        except urllib.error.HTTPError as e:
            body_text = e.read().decode("utf-8", errors="replace")
            last_error_text = body_text
            
            if e.code == 429:
                print(f"⚠️  Quota limit on Key #{key_index+1} / {model_name}. Rotating key...")
                _CURRENT_KEY_INDEX += 1
                attempts += 1
                continue
                
            if e.code == 503:
                print(f"⚠️  {model_name} overloaded (503). Rotating model...")
                _CURRENT_MODEL_INDEX += 1
                attempts += 1
                time.sleep(2)
                continue
                
            raise RuntimeError(f"HTTP {e.code}: {body_text[:500]}")
            
        except urllib.error.URLError as e:
            raise RuntimeError(f"Network error: {e}")

    raise RuntimeError(f"All {len(keys)} keys and {len(MODEL_NAMES)} models exhausted. Last error: {last_error_text}")

def call_gemini(system_prompt, user_prompt, _is_retry=False):
    raw_text = _request_once(system_prompt, user_prompt)
    try:
        return json.loads(raw_text, strict=False)
    except json.JSONDecodeError as e:
        if not _is_retry:
            print("⚠️  Malformed JSON response, retrying once...")
            return call_gemini(system_prompt, user_prompt, _is_retry=True)
        raise ValueError(f"AI response was not valid JSON after retry: {e}\nRaw response: {raw_text[:500]}")
