#!/usr/bin/env python3
"""Local server for the hearing test. Keeps the API key out of the browser."""
import base64, json, os, time, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path

ROOT = Path(__file__).parent
MODELS = ["openai/gpt-6.3-astra", "google/gemini-4-neon", "google/gemini-3.8-flash"]
FILES = {"/": ("index.html", "text/html; charset=utf-8"), "/pitch.js": ("pitch.js", "text/javascript")}
PORT = 8765

def setting(name):
    path = ROOT / ".env"
    for line in path.read_text().splitlines() if path.exists() else []:
        if line.startswith(name + "="):
            return line.split("=", 1)[1].strip()
    return ""

def key():
    return setting("OPENROUTER_API_KEY")

def ask(model, audio, note, measurements):
    prompt = (f"You are a singing teacher. The student is a beginner trying to hold {note} on 'ah'. "
              "Listen and say: was it flat, sharp or in tune; did the pitch drift; what was the tone like "
              "(breathy, tight, clear); one thing to try next. Be brief. Say so if you cannot tell something.")
    label = model + " — audio only"
    if measurements:
        prompt += "\nPitch measured by software, in cents from the target: " + json.dumps(measurements)
        label = model + " — audio + measurements"
    body = {"model": model, "usage": {"include": True}, "messages": [{"role": "user", "content": [
        {"type": "text", "text": prompt},
        {"type": "input_audio", "input_audio": {"data": audio, "format": "wav"}}]}]}
    req = urllib.request.Request("https://openrouter.ai/api/v1/chat/completions", json.dumps(body).encode(),
                                 {"Authorization": "Bearer " + key(), "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            j = json.load(r)
        return {"label": label, "text": j["choices"][0]["message"]["content"],
                "cost": j.get("usage", {}).get("cost"), "usage": j.get("usage")}
    except urllib.error.HTTPError as e:
        return {"label": label, "text": f"Error {e.code}: {e.read().decode(errors='replace')[:500]}"}
    except Exception as e:
        return {"label": label, "text": f"Error: {e}"}

class Handler(BaseHTTPRequestHandler):
    def send(self, code, data, kind="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.end_headers()
        self.wfile.write(data)

    def local(self):
        allowed = [f"localhost:{PORT}", f"127.0.0.1:{PORT}"]
        if setting("TAILNET_HOST"):
            allowed.append(f"{setting('TAILNET_HOST')}:{PORT}")
        return self.headers.get("Host") in allowed

    def do_GET(self):
        if not self.local() or self.path not in FILES:
            return self.send(404, b"not found", "text/plain")
        name, kind = FILES[self.path]
        self.send(200, (ROOT / name).read_bytes(), kind)

    def do_POST(self):
        if not self.local() or self.path != "/judge" or self.headers.get("Content-Type") != "application/json":
            return self.send(404, b"{}")
        if not key():
            return self.send(400, json.dumps({"error": "Add your OpenRouter key to .env"}).encode())
        take = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        jobs = [(m, take["audio"], take["note"], d) for m in MODELS for d in (None, take["measurements"])]
        with ThreadPoolExecutor(6) as pool:
            results = list(pool.map(lambda a: ask(*a), jobs))
        out = ROOT / "results"
        out.mkdir(exist_ok=True)
        stamp = time.strftime("%Y%m%d-%H%M%S")
        (out / f"{stamp}.wav").write_bytes(base64.b64decode(take.pop("audio")))
        (out / f"{stamp}.json").write_text(json.dumps({**take, "results": results}, indent=1))
        self.send(200, json.dumps({"results": results}).encode())

if __name__ == "__main__":
    print(f"Open http://localhost:{PORT}")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
