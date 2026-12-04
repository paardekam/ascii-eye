"""Test-only: serveer de repo-root ALLEEN onder /ascii-eye/ (zoals de router).

Productie draait op https://max.paardekam.nl/ascii-eye/ via een rewrite. Een
absoluut pad als /web-static/app.js werkt daar niet. Deze server bootst dat na:

    /ascii-eye        -> 301 naar /ascii-eye/
    /ascii-eye/<pad>  -> <repo-root>/<pad>   (index.html voor mappen)
    al het andere     -> 404

Run:  python3 tests/serve_subpath.py [poort]      (default 8001)
Open: http://127.0.0.1:8001/ascii-eye/
Alleen stdlib, bindt op 127.0.0.1.
"""
import functools
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PREFIX = "/ascii-eye"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class SubpathHandler(SimpleHTTPRequestHandler):
    def _route(self):
        """Geeft True als de request verder mag, anders is er al geantwoord."""
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        if path == PREFIX:
            self.send_response(301)
            self.send_header("Location", PREFIX + "/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return False
        if not path.startswith(PREFIX + "/"):
            self.send_error(404, "Alleen /ascii-eye/ bestaat op deze server")
            return False
        # strip het prefix; de rest serveert SimpleHTTPRequestHandler uit ROOT
        self.path = self.path[len(PREFIX):]
        return True

    def do_GET(self):
        if self._route():
            super().do_GET()

    def do_HEAD(self):
        if self._route():
            super().do_HEAD()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8001
    handler = functools.partial(SubpathHandler, directory=ROOT)
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    print(f"serving {ROOT} at http://127.0.0.1:{port}{PREFIX}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
