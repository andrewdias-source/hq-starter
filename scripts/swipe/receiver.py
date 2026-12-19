#!/usr/bin/env python3
"""Local drop box for an optional saved-posts collector.

A browser session (for example Claude in Chrome) reads your Instagram Saved
page, then sends what it read to this page on 127.0.0.1 (in the part of the
address after '#', which never leaves the Mac). The page posts it here and we
write it to the swipe inbox; `swipe.py ingest` loads it. Nothing is sent
anywhere else. Stops by itself after an hour. The swipe file works without it.

    python3 scripts/swipe/receiver.py            # http://127.0.0.1:8765/
"""
import base64, json, os, sys, threading, time
from http.server import BaseHTTPRequestHandler, HTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
INBOX = os.path.join(ROOT, "app", "hq", "data", "swipe", "inbox")
PORT = int(os.environ.get("SWIPE_RECEIVER_PORT", "8765"))
PAGE = b"""<!doctype html><meta charset=utf-8><title>Swipe drop box</title>
<body style="font:16px system-ui;padding:40px"><p id=s>Waiting...</p><script>
(async () => {
  const h = location.hash.slice(1);
  if (!h) { s.textContent = 'Swipe drop box is running. Nothing to save.'; return; }
  const r = await fetch('/save', {method: 'POST', body: h});
  s.textContent = await r.text();
  history.replaceState(null, '', '/');
})();
</script>"""


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(PAGE)

    def do_POST(self):
        n = int(self.headers.get("Content-Length", "0"))
        if self.path != "/save" or n <= 0 or n > 8_000_000:
            self.send_response(400); self.end_headers(); return
        raw = self.rfile.read(n)
        try:
            data = json.loads(base64.b64decode(raw).decode("utf-8"))
        except Exception as e:  # not ours: refuse
            self.send_response(400); self.end_headers()
            self.wfile.write(("ERR not JSON: %s" % e).encode()); return
        os.makedirs(INBOX, exist_ok=True)
        name = "chrome-%s.json" % time.strftime("%Y%m%d-%H%M%S")
        with open(os.path.join(INBOX, name), "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
        self.send_response(200); self.end_headers()
        self.wfile.write(("SAVED %s (%d bytes)" % (name, n)).encode())


if __name__ == "__main__":
    srv = HTTPServer(("127.0.0.1", PORT), H)
    threading.Timer(3600, lambda: os._exit(0)).start()
    print("Swipe drop box on http://127.0.0.1:%d/ -> %s" % (PORT, INBOX), flush=True)
    srv.serve_forever()
