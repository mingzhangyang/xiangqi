"""After npm run offline, check the actual module workers in Chromium."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

root = Path("dist").resolve()
server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=root))
Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as api:
    browser = api.chromium.launch(executable_path="/usr/bin/chromium")
    for offline in (False, True):
        url = "http://127.0.0.1/Yijing.html" if offline else f"http://127.0.0.1:{server.server_port}/"
        for mode in ("default", "ts", "wasm", "nnue", "deep"):
            page = browser.new_page()
            page.set_default_timeout(10000)
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            if offline:
                # Serve only the self-contained document from memory. Block all network access.
                page.context.set_offline(True)
                page.route("**/*", lambda route: route.fulfill(path=root / "Yijing.html")
                           if route.request.is_navigation_request() else route.abort())
            page.add_init_script("""
              window.Worker = class extends Worker {
                constructor(...args) {
                  super(...args)
                  window.workerArgs = args
                  this.addEventListener('message', e => window.workerResult = e.data)
                }
              }
            """)
            page.goto(url + ("" if mode == "default" else "?engine=" + mode))
            page.get_by_role("button", name="提示", exact=True).click()
            page.locator(".forecast").wait_for()
            result = page.evaluate("window.workerResult")
            expected = "wasm" if mode == "default" else mode
            assert result["backend"] == expected and len(result["line"]) == 3, result
            # Fresh worker, a non-book mate position on the normal AI path.
            reply = page.evaluate("""(mode) => new Promise((resolve, reject) => {
              const w = new Worker(...window.workerArgs)
              const b = Array(90).fill(0)
              b[4] = -1; b[17] = 5; b[84] = 1
              w.onmessage = e => { w.terminate(); resolve(e.data) }
              w.onerror = reject
              w.postMessage({engine:mode,b,side:1,level:2,previous:[]})
            })""", expected)
            assert reply == {"backend":expected, "move":{"from":17, "to":14}}, reply
            assert not errors, errors
            print("offline" if offline else "web", mode, result)
            page.close()
    browser.close()
server.shutdown()
