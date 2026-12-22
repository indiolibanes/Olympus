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
    fixture_trashed = False
    organize_fixture = False
    moved = False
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
        if search == "Illusts":
            files = [folder("illusts", "Illusts")]
        elif search == "copia":
            assert params.get("within") == ["booru"]
            files = [image("externa", "outside")]
            if not fixture_trashed:
                files.insert(0, image("copia", "booru"))
        elif parent == "illusts":
            files = [folder("shaft", "Shaft", parent), folder("booru", "Danbooru", parent),
                     folder("other", "Pasta de trabalho", parent)]
        elif parent == "shaft":
            files = [folder("stills", "Illusts", parent), folder("motion", "Ugoira", parent)]
        elif parent == "stills" and not params.get("kind"):
            if organize_fixture and not moved:
                files = [{**image("still-work", parent), "name": "Arte 31_p0.png", "mimeType": "image/png"},
                         {**image("motion-work", parent), "name": "Arte 32_ugoira0.mp4", "image": False, "mimeType": "video/mp4"}]
            else:
                files = [image("original", parent)] if len([url for url in events if "search=Illusts" in url]) >= 4 else []
        elif parent == "booru":
            files = [image("copia", parent)]
        else:
            files = []
        route.fulfill(json={"files": files, "account": "fixture"})

    def trash_fixture(route):
        nonlocal fixture_trashed
        request = route.request
        assert request.method == "POST"
        assert request.post_data_json == {"fileId": "copia", "version": "1", "trashed": True, "account": "fixture"}
        fixture_trashed = True
        route.fulfill(json={**image("copia", "booru"), "trashed": True, "version": "2"})

    def organize(route):
        nonlocal moved
        body = route.request.post_data_json
        assert body["folder"] == "stills"
        actual = {item["id"]: (item["destinationParent"], item["destination"]) for item in body["items"]}
        assert actual == {"still-work": ("stills", "Artista (42)"), "motion-work": ("motion", "Artista (42)")}
        moved = True
        route.fulfill(json={"changes": [{"id": key, "destinationId": destination + "-artist", "state": "moved"}
                                        for key, (destination, _) in actual.items()]})

    page.route("**/api/rhea/status", lambda route: route.fulfill(json={'queueOwner': 'synthetic-actor'}))
    page.route("**/api/rhea/mobile-drive?*", mock_drive)
    page.route("**/api/rhea/mobile-drive-trash", trash_fixture)
    page.route("**/api/rhea/mobile-drive-pixiv?*", lambda route: route.fulfill(json={
        "authors": [{"work": "31", "artist": "42", "name": "Artista"}, {"work": "32", "artist": "42", "name": "Artista"}]}))
    page.route("**/api/rhea/mobile-drive-organize", organize)
    page.goto(base + "/olympus/iris/")
    controls = page.get_by_role("region", name="Pasta Illusts")
    expect(controls.get_by_role("status")).to_contain_text("Nenhuma ilustração nova.")
    checks = len(events)
    controls.get_by_role("button", name="Atualizar acervo").click()
    expect(controls.get_by_role("status")).to_contain_text("Nenhuma ilustração nova.")
    assert len(events) > checks

    hold_connection = True
    with page.expect_request("**/api/rhea/mobile-drive?*"):
        controls.get_by_role("button", name="Atualizar acervo").click()
    with page.expect_popup() as opened:
        controls.get_by_role("link", name="Verificar imagens duplicadas").click()
    opened.value.close()
    assert urlsplit(page.url).path == "/olympus/iris/"
    controls.get_by_role("button", name="Pausar leitura").click()
    expect(controls.get_by_role("status")).to_contain_text("Leitura pausada")
    hold_connection = False

    controls.get_by_role("link", name="Verificar imagens duplicadas").click()
    review = page.get_by_role("dialog", name="Duplicatas em Illusts")
    expect(review).to_be_visible()
    expect(review).to_contain_text("Cópia exata")
    assert "/olympus/iris/acervo" in page.url
    assert len([url for url in events if "search=Illusts" in url]) == 4
    review.get_by_role("button", name="Cancelar").click()
    expect(review).to_be_hidden()
    page.reload()
    expect(page.locator("#gd-app")).to_be_visible()
    expect(page.get_by_role("heading", name="Acervo de ilustrações")).to_be_visible()
    assert len([url for url in events if "search=Illusts" in url]) == 5
    expect(page.get_by_role("button", name="Abrir Pasta de trabalho")).to_have_count(0)
    rail = page.get_by_role("navigation", name="Coleções de ilustrações")
    rail.get_by_role("button", name="Danbooru").click()
    expect(page.get_by_role("button", name="copia.jpg", exact=True)).to_be_visible()
    page.get_by_role("button", name="Grade", exact=True).click()
    expect(page.locator("#gd-files")).to_have_attribute("data-layout", "grid")
    page.get_by_role("searchbox", name="Buscar na pasta atual").fill("copia")
    page.get_by_role("button", name="Buscar", exact=True).click()
    expect(page.get_by_role("button", name="copia.jpg", exact=True)).to_be_visible()
    expect(page.get_by_role("button", name="externa.jpg", exact=True)).to_have_count(0)
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    page.get_by_role("checkbox", name="Selecionar copia.jpg").check()
    page.get_by_role("button", name="Enviar à lixeira", exact=True).click()
    confirmation = page.get_by_role("dialog", name="Enviar “copia.jpg” à lixeira?")
    confirmation.get_by_role("button", name="Cancelar").click()
    assert writes == []
    page.get_by_role("button", name="Enviar à lixeira", exact=True).click()
    confirmation.get_by_role("button", name="Enviar à lixeira", exact=True).click()
    history = page.get_by_role("region", name="Histórico do acervo")
    history.get_by_role("button", name="Envio à lixeira").click()
    expect(history).to_contain_text("Illusts/Danbooru → Lixeira")
    if page.viewport_size["width"] == 390:
        organize_fixture = True
        rail.get_by_role("button", name="Shaft").click()
        page.get_by_role("button", name="Abrir Illusts", exact=True).click()
        if not page.locator("#gd-recog").evaluate("(node) => node.open"):
            page.locator("#gd-recog > summary").click()
        page.locator("#gd-artists").click()
        plan = page.get_by_role("dialog", name="Mover 2 mídias para pastas de artistas?")
        expect(plan).to_contain_text("Arte 31_p0.png → Illusts/Shaft/Illusts/Artista (42)")
        expect(plan).to_contain_text("Arte 32_ugoira0.mp4 → Illusts/Shaft/Ugoira/Artista (42)")
        assert not moved
        plan.get_by_role("button", name="Mover 2").click()
        expect(page.locator("#gd-recog-status")).to_contain_text("2")
        assert moved
    page.goto(base + "/olympus/gdrive/")
    expect(page.get_by_role("link", name="Gerenciar ilustrações na Íris")).to_be_visible()
    expect(page.get_by_text("Verificação e organização")).to_have_count(0)

    connected = False
    page.goto(base + "/olympus/gdrive/?acao=duplicatas#gd-illustration-duplicates")
    expect(page.get_by_role("heading", name="Conectar o Meu Drive")).to_be_visible()
    assert len([url for url in events if "search=Illusts" in url]) == (6 if moved else 5)
    expect(page.get_by_role("link", name="Autorizar acesso ao Drive completo")).to_have_attribute("href", "/api/rhea/mobile-drive-connect?from=iris")
    expected_writes = [base + "/api/rhea/mobile-drive-trash"]
    if moved:
        expected_writes.append(base + "/api/rhea/mobile-drive-organize")
    assert writes == expected_writes, writes
    assert errors == [], errors


with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietServer, directory=dist)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=environ.get("CHROMIUM_EXECUTABLE"))
        for width in (320, 390, 1200):
            page = browser.new_page(viewport={"width": width, "height": 900})
            check(page, base)
            page.close()
        browser.close()
    server.shutdown()
    print("Iris Shaft controls passed at 320, 390 and 1200 px.")
