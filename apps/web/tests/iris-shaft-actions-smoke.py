from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from os import environ
from pathlib import Path
from threading import Event, Thread
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


class QuietServer(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        if self.path.startswith("/api/rhea/mobile-drive?"):
            # Only the request being paused bypasses the fixture routes.
            Event().wait(timeout=5)
            self.close_connection = True
        else:
            super().do_GET()


dist = Path(__file__).resolve().parents[1] / "dist"
folder_type = "application/vnd.google-apps.folder"


def folder(id, name, parent="root"):
    return {"id": id, "name": name, "parent": parent, "mimeType": folder_type}


def image(id, parent):
    return {"id": id, "name": id + ".jpg", "parent": parent, "mimeType": "image/jpeg",
            "md5": "d41d8cd98f00b204e9800998ecf8427e", "size": 150,
            "image": True, "version": "1", "can": {"trash": True}}


def check(page, base):
    events = []
    writes = []
    errors = []
    connected = True
    hold_connection = False
    page.on("request", lambda request: writes.append(request.url)
            if "/api/" in request.url and request.method != "GET" else None)
    page.on("pageerror", lambda error: errors.append(str(error)))

    def mock_drive(route):
        request = route.request
        events.append(request.url)
        assert request.method == "GET", request.url
        params = parse_qs(urlsplit(request.url).query)
        search = params.get("search", [""])[0]
        parent = params.get("folder", [""])[0]
        if not params.get("list"):
            if hold_connection:
                route.continue_()
                return
            route.fulfill(json={"connected": connected, "configured": True, "account": "fixture",
                                "files": [], "folder": folder("root", "Meu Drive")})
            return
        if search == "Shaft":
            files = [folder("shaft", "Shaft")]
        elif search == "Illusts":
            files = [folder("illusts", "Illusts")]
        elif parent == "illusts":
            files = [folder("shaft", "Shaft", parent), folder("booru", "Danbooru", parent)]
        elif parent == "shaft" and any("search=Illusts" in url for url in events):
            files = [image("original", parent)]
        elif parent == "booru":
            files = [image("copia", parent)]
        else:
            files = []
        route.fulfill(json={"files": files})

    page.route("**/api/rhea/mobile-drive?*", mock_drive)
    page.goto(base + "/rhea/iris/")
    controls = page.get_by_role("region", name="Acervo Shaft")
    expect(controls.get_by_role("status")).to_contain_text("Nenhuma ilustração nova.")
    checks = len(events)
    controls.get_by_role("button", name="Atualizar acervo").click()
    expect(controls.get_by_role("status")).to_contain_text("Nenhuma ilustração nova.")
    assert len(events) > checks

    hold_connection = True
    with page.expect_request("**/api/rhea/mobile-drive?*"):
        controls.get_by_role("button", name="Atualizar acervo").click()
    controls.get_by_role("button", name="Pausar leitura").click()
    expect(controls.get_by_role("status")).to_contain_text("Leitura pausada")
    hold_connection = False

    controls.get_by_role("link", name="Verificar imagens duplicadas").click()
    review = page.get_by_role("dialog", name="Duplicatas em Illusts")
    expect(review).to_be_visible()
    expect(review).to_contain_text("Cópia exata")
    assert len([url for url in events if "search=Illusts" in url]) == 1
    review.get_by_role("button", name="Cancelar").click()
    expect(review).to_be_hidden()
    page.reload()
    expect(page.locator("#gd-app")).to_be_visible()
    assert len([url for url in events if "search=Illusts" in url]) == 1

    connected = False
    page.goto(base + "/rhea/gdrive/?acao=duplicatas#gd-illustration-duplicates")
    expect(page.get_by_role("heading", name="Conectar o Meu Drive")).to_be_visible()
    assert len([url for url in events if "search=Illusts" in url]) == 1
    assert writes == [], writes
    assert errors == [], errors


with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietServer, directory=dist)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=environ.get("CHROMIUM_EXECUTABLE"))
        for width in (390, 1200):
            page = browser.new_page(viewport={"width": width, "height": 900})
            check(page, base)
            page.close()
        browser.close()
    server.shutdown()
    print("Iris Shaft controls passed at 390 and 1200 px.")
