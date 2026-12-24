from functools import partial
from hashlib import md5, sha256
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from os import environ
from pathlib import Path
from threading import Event, Thread
from time import time
from zipfile import ZipFile
from urllib.parse import parse_qs, urlsplit
import json

from playwright.sync_api import expect, sync_playwright


recovery_case = environ.get("IRIS_RECOVERY_CASE", "conflicts")
close_original = Event()
close_drive_original = Event()
shaft_listing_started = Event()
release_shaft_listing = Event()


def mock_owner(route):
    route.fulfill(json={'queueOwner': 'synthetic-actor'})



class QuietServer(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/api/rhea/mobile-drive" and parse_qs(url.query).get("folder") == ["shaft-fixture"]:
            shaft_listing_started.set()
            release_shaft_listing.wait(timeout=10)
            self.close_connection = True
            return
        super().do_GET()

    def do_POST(self):
        # Only intercepted originals deliberately left in flight reach this server.
        release = close_drive_original if self.headers.get('X-Fixture-Hold') else close_original
        release.wait(timeout=25)
        self.close_connection = True


dist = Path(__file__).resolve().parents[1] / "dist"
server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietServer, directory=dist))
Thread(target=server.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{server.server_port}"


def items(start, end):
    return [
        {"name": f"illustration-{i}.png", "token": f"fixture-{i}", "historyKey": f"fixture-{i}",
         "page": f"https://danbooru.donmai.us/posts/{i}", "title": f"Illustration {i}", "postId": i,
         "postedAt": int(time() * 1000), "adult": False}
        for i in range(start, end)
    ]


pages = {
    "scroll": {None: (1, 21, 20), 20: (21, 41, None)},
    "bulk": {None: (1, 21, 20), 20: (21, 201, 200), 200: (201, 401, 400), 400: (401, 561, 560)},
}
calls = []
file_calls = []
watch_calls = []
bundle_calls = []
feed_export_ready = False
failed_feed_start = set()
drive_connected = True
recovery_calls = []
drive_recovery_calls = []
drive_recovery_available = False
drive_original_stalled = False
drive_probe_unavailable = False
ordered_transfers = []
drive_chunk_size = 256 * 1024
drive_service_unavailable = False
drive_repair_existing = None
drive_conflict_files = {}
drive_conflict_posts = set()
drive_conflict_chunks = []
drive_conflict_starts = []
drive_transient_start = False
recoverable = set()
large_calls = []
pause_at_151 = True
png = bytes.fromhex("89504e470d0a1a0a")
pixiv_page = "https://www.pixiv.net/artworks/153057446"
pixiv_lookup_calls = []
pixiv_bookmark_requests = []
pixiv_fixture = {
    "name": "153057446_p0.png", "token": "teine-pixiv", "platform": "pixiv", "page": pixiv_page,
    "pixiv": {"work": "153057446", "key": "pixiv-curation-fixture", "page": pixiv_page},
    "artists": [{"name": "ていね", "id": "120812414"}], "credit": "ていね", "title": "Shorekeeper",
    "width": 2480, "height": 3508, "tags": ["ショアキーパー"], "adult": False,
}


def mock_iris(route):
    global drive_original_stalled
    data = route.request.post_data_json
    if data["mode"] == "archive-check":
        route.fulfill(json={"ready": True})
        return
    if data["mode"] == "pixiv-candidates":
        token = data["token"]
        pixiv_lookup_calls.append(token)
        if token in ["teine-12731369", "teine-12732210"]:
            route.fulfill(json={"proof": "related_post", "candidates": [pixiv_fixture]})
        else:
            route.fulfill(status=404, json={"error": "Original indisponível no Pixiv"})
        return
    if data["mode"] == "file" and data["token"].startswith("teine-"):
        body = png + (b"fallback" if data["token"] == "teine-12683413" else b"same")
        route.fulfill(content_type="image/png", body=body)
        return
    if data["mode"] == "file" and data["token"].startswith("large-"):
        index = int(data["token"].split("-")[1])
        large_calls.append(index)
        if pause_at_151 and index == 151:
            route.continue_()  # Leave the original in flight in the loopback server until the tab closes.
            return
        route.fulfill(content_type="image/png", body=png + bytes([index]) * (512 * 1024))
        return
    if data["mode"] == "file" and data["token"].startswith("drive-recovery-"):
        token = data["token"]
        drive_recovery_calls.append(token)
        if token.endswith("-2") and drive_original_stalled:
            drive_original_stalled = False
            route.continue_(headers={**route.request.headers, "x-fixture-hold": "1"})
        elif token.endswith("-2") and not drive_recovery_available:
            route.fulfill(status=503, content_type="text/html", body="Temporary failure fixture")
        else:
            body = png + b"x" * drive_chunk_size if recovery_case == "paused-drive" and token.endswith("-2") else png
            route.fulfill(content_type="image/png", body=body)
        return
    if data["mode"] == "file" and data["token"].startswith("recovery-"):
        token = data["token"]
        recovery_calls.append(token)
        if token in recoverable:
            route.fulfill(content_type="image/png", body=png)
        else:
            route.fulfill(status=404, json={"error": "O original não está disponível."})
        return
    if data["mode"] == "file" and data["token"] in ["news-43", "news-44", "news-61", "news-62", "news-63"]:
        route.fulfill(content_type="image/png", body=png)
        return
    if data["mode"] == "file":
        file_calls.append(data["token"])
        route.fulfill(status=403, json={"error": "Desafio no servidor de mídia", "code": "danbooru_media_challenge"})
        return
    assert data["mode"] == "scan"
    if data.get("followPreview"):
        bundle_calls.append(data["url"])
        assert data["hideAdult"]
        tag = data["url"].split("tags=")[-1]
        tag = "bundle_ink" if tag.endswith("/artists/11") else tag
        if tag == "bundle_missing":
            route.fulfill(status=404, json={"error": "Artista indisponível."})
            return
        entries = {"bundle_follow": [], "bundle_ink": items(61, 63), "bundle_color": items(62, 64)}[tag]
        for entry in entries:
            if entry["postId"] == 63:
                entry["adult"] = True
            entry.pop("token")
        route.fulfill(json={"platform": "danbooru",
                            "items": [entry for entry in entries if not data["hideAdult"] or not entry["adult"]],
                            "follow": {"tag": tag, "url": f"https://danbooru.donmai.us/posts?tags={tag}",
                                       "latestId": max((entry["postId"] for entry in entries), default=0)}})
        return
    if data["url"].endswith(("/posts/43", "/posts/44", "/posts/61", "/posts/62", "/posts/63")):
        post = int(data["url"].split("/")[-1])
        entry = items(post, post + 1)[0]
        entry.update({"token": f"news-{post}", "platform": "danbooru", "credit": f"artist_{post}",
                      "artists": [{"name": f"artist_{post}"}]})
        route.fulfill(json={"platform": "danbooru", "items": [entry]})
        return
    if data["url"] == pixiv_page:
        route.fulfill(json={"platform": "pixiv", "label": "Pixiv · fixture", "items": [pixiv_fixture], "next": None})
        return
    query = data["url"].split("tags=")[-1]
    if query == "lyc0ris_radiat4":
        entries = []
        for index, src in [(12731369, "https://x.com/cl4zziq/status/2130731935895093655"),
                           (12732210, pixiv_page), (12683413, "https://x.com/cl4zziq/status/2128170372688478531")]:
            entry = items(index, index + 1)[0]
            entry.update({"token": f"teine-{index}", "name": f"danbooru-{index}.png",
                          "title": "Shorekeeper", "platform": "danbooru", "source": src})
            entry.update({"artists": [{"name": "fixture_artist"}], "credit": "fixture_artist"})
            entries.append(entry)
        route.fulfill(json={"platform": "danbooru", "label": "Danbooru · lyc0ris_radiat4", "items": entries, "next": None})
        return
    if query == "review":
        entry = items(201, 202)[0]
        entry.update({"token": "recovery-201", "ai": True, "sourceDeleted": True})
        included = data.get("includeDeleted") and not data.get("hideAi")
        unaffected = items(202, 203)
        route.fulfill(json={"platform": "danbooru", "label": "Danbooru · review", "next": None,
                            "items": unaffected + ([entry] if included else []),
                            "omissions": [] if included else [{"postId": 201, "page": entry["page"],
                                "reason": "ai_filter" if data.get("hideAi") else "deleted_available"}]})
        return
    if query == "large":
        large = items(1, 161)
        for item in large:
            item["token"] = item["historyKey"] = "large-" + str(item["postId"])
        route.fulfill(json={"platform": "danbooru", "label": "Danbooru · large", "next": None, "items": large})
        return
    if query == "drive_recovery":
        entries = items(1, 4)
        for item in entries:
            item.update({"name": f'{item["postId"]:032x}.png',
                         "token": "drive-recovery-" + str(item["postId"]),
                         "artists": [{"name": "fixture_artist"}], "platform": "danbooru"})
            if recovery_case == "legacy" and item["postId"] == 2:
                item["md5"] = md5(png).hexdigest()
        route.fulfill(json={"platform": "danbooru", "label": "Drive recovery fixture", "items": entries})
        return
    if query == "recovery":
        recovery = items(101, 104)
        for item in recovery:
            item["token"] = "recovery-" + str(item["postId"])
        route.fulfill(json={
            "platform": "danbooru", "label": "Danbooru · recovery", "next": None,
            "items": recovery,
            "omissions": [{"postId": 104, "page": "https://danbooru.donmai.us/posts/104",
                           "reason": "missing_original"}],
        })
        return
    if "after" in data:
        watch_calls.append(data["after"])
        new = items(41, 43) if data["after"] == 40 else []
        if new:
            new[1]["adult"] = True
        if feed_export_ready and data["after"] == 42:
            new = items(43, 45)
        route.fulfill(json={"items": new, "follow": {"tag": query, "url": data["url"],
                                                       "latestId": 44 if feed_export_ready else 42}})
        return
    before = data.get("before")
    calls.append((query, before))
    start, end, more = pages[query][before]
    route.fulfill(json={"platform": "danbooru", "label": f"Danbooru · {query}", "next": more,
                        "follow": {"tag": query, "url": data["url"], "latestId": 40 if query == "scroll" else 560},
                        "filtered": 2, "items": items(start, end)})


folders = {
    "root": [{"id": "illusts-folder", "name": "Illusts"}],
    "illusts-folder": [{"id": "danbooru-folder", "name": "Danbooru"}, {"id": "shaft-folder", "name": "Shaft"},
                       {"id": "legacy-pixiv", "name": "Pixiv"}],
    "shaft-folder": [{"id": "pixiv-folder", "name": "Illusts"}, {"id": "ugoira-folder", "name": "Ugoira"}],
    "danbooru-folder": [],
    "pixiv-folder": [{"id": "pixiv-artist-folder", "name": "Artista renomeado (120812414)"}],
}
drive_uploads = {}
drive_mappings = []


def mock_drive(route):
    request = route.request
    url = urlsplit(request.url)
    action = url.path.split("/")[-1]
    if action == "mobile-drive":
        if drive_service_unavailable:
            route.fulfill(status=503, body="Drive unavailable")
            return
        query = parse_qs(url.query)
        parent = query.get("folder", ["root"])[0]
        files = [{**folder, "parent": parent, "mimeType": "application/vnd.google-apps.folder"} for folder in folders.get(parent, [])]
        if drive_repair_existing and parent == drive_repair_existing["parent"] and query.get("kind") == ["image"]:
            files = [drive_repair_existing]
        if query.get("search"):
            files += [file for file in drive_conflict_files.values()
                      if file["parent"] == parent and query["search"] == [file["name"]]]
        route.fulfill(json={"connected": drive_connected, "account": "drive-account", "files": files, "next": ""})
    elif action == "mobile-drive-folder":
        body = request.post_data_json
        assert body["parent"] == "danbooru-folder"
        assert body["account"] == "drive-account"
        child = {"id": f"artist-folder-{len(folders)}", "name": body["name"]}
        folders[child["id"]] = []
        folders["danbooru-folder"].append(child)
        route.fulfill(json=child)
    elif action == "mobile-drive-image" and drive_conflict_files:
        assert parse_qs(url.query) == {"id": ["different-original"], "quality": ["analysis"]}
        other = png[:-1] + bytes([png[-1] ^ 1])
        route.fulfill(content_type="image/png", body=other)
    elif action == "mobile-drive-iris-targets":
        route.fulfill(json={"artists": drive_mappings})
    elif action == "mobile-drive-iris-target":
        folder_id = request.post_data_json["id"]
        if folder_id == "mapped-artist-folder":
            name, branch = "Destino renomeado", "Shaft/Illusts"
        else:
            parent, folder = next((parent, folder) for parent, items in folders.items()
                                  for folder in items if folder["id"] == folder_id)
            name = folder["name"]
            branch = {"pixiv-folder": "Shaft/Illusts", "danbooru-folder": "Danbooru"}[parent]
        route.fulfill(json={"id": folder_id, "name": name, "branch": branch, "path": "Illusts/" + branch + "/" + name})
    elif action == "mobile-drive-iris-reserve":
        body = request.post_data_json
        assert request.headers["x-rhea-account"] == "drive-account"
        assert body["parent"].startswith("artist-folder-") or body["parent"] in ["pixiv-artist-folder", "mapped-artist-folder"]
        assert body["mimeType"] == "image/png"
        token = f"asset-{len(drive_uploads)}"
        drive_uploads[token] = body
        route.fulfill(json={"reservation": token})
    elif action == "mobile-drive-iris-start":
        token = request.headers["x-rhea-reservation"]
        name = drive_uploads[token]["name"]
        if drive_conflict_files:
            drive_conflict_starts.append(token)
        if drive_conflict_files and name in drive_conflict_posts:
            route.fulfill(status=409, json={"error": "Já existe um item com o mesmo nome e tamanho.", "code": "name_conflict"})
        elif drive_transient_start and "[3].png" in name and drive_conflict_starts.count(token) == 1:
            route.fulfill(status=503, body="Temporarily unavailable")
        elif name == "illustration-44.png" and token not in failed_feed_start:
            failed_feed_start.add(token)
            route.fulfill(status=409, json={"error": "Falha de envio sintética."})
        else:
            route.fulfill(json={"ticket": token, "chunkSize": 262144})
    else:
        assert action == "mobile-drive-iris-chunk", action
        token = request.headers["x-rhea-upload"]
        item = drive_uploads[token]
        span = request.headers["content-range"]
        probe = span == f'bytes */{item["size"]}'
        if recovery_case == "paused-drive" and "-Illustration " in item["name"]:
            ordered_transfers.append((item["name"], span))
            if "[2].png" in item["name"]:
                if drive_probe_unavailable:
                    assert probe or len(request.post_data_buffer) == drive_chunk_size
                    route.fulfill(status=502, body="Drive unavailable")
                elif probe:
                    route.fulfill(json={"offset": drive_chunk_size})
                else:
                    assert request.post_data_buffer == b"x" * len(png)
                    route.fulfill(json={"file": {"id": token, "name": item["name"], "size": item["size"],
                                                 "parent": item["parent"]}})
                return
        if probe:
            assert token in drive_conflict_chunks
            assert not request.post_data_buffer
        elif drive_conflict_files:
            drive_conflict_chunks.append(token)
            if drive_transient_start and "[3].png" in item["name"]:
                # Drive committed the bytes, but the confirmation never reached the tab.
                route.fulfill(status=503, body="Lost confirmation")
                return
        if not probe:
            assert len(request.post_data_buffer) == item["size"]
        route.fulfill(json={"file": {"id": token, "name": item["name"], "size": item["size"], "parent": item["parent"]}})


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=environ.get("CHROMIUM_EXECUTABLE"))
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page.route("**/api/rhea/status", mock_owner)
    page.route("**/api/rhea/iris", mock_iris)
    page.route("**/api/rhea/mobile-drive*", mock_drive)
    page.goto(base + "/olympus/iris/")
    grid = page.locator("#iris-grid")
    expect(page.locator(".iris-filters input:checked")).to_have_count(1)
    expect(page.locator("#iris-include-deleted")).to_be_checked()
    expect(page.locator("#iris-learning")).to_have_count(0)
    assert page.locator(".operations-toggle").evaluate("(button) => getComputedStyle(button).position") != "fixed"
    page.locator("#iris-hide-adult").check()

    def search(query):
        page.locator("#iris-url").fill(f"https://danbooru.donmai.us/posts?tags={query}")
        page.locator("#iris-scan").click()
        expect(grid.locator("li")).to_have_count(20)
        expect(page.locator("#iris-status")).to_contain_text("2 imagens filtradas")

    search("scroll")
    expect(grid).to_be_hidden()
    expect(page.locator("#iris-gallery-title")).to_have_text("Mídias encontradas (20)")
    page.locator("#iris-gallery-title").click()
    expect(grid.get_by_role("textbox")).to_have_count(0)
    grid.locator("input[type=checkbox]").first.check()
    page.locator("#iris-next").scroll_into_view_if_needed()
    expect(grid.locator("li")).to_have_count(40)
    expect(grid.locator("input:checked")).to_have_count(1)
    expect(page.locator("#iris-next")).to_be_hidden()
    assert calls == [("scroll", None), ("scroll", 20)], calls
    page.locator("#iris-follow").click()
    expect(page.locator("#iris-following-status")).to_contain_text("Agora acompanhando scroll")
    page.locator("#iris-following-manage > summary").click()
    expect(page.locator(".iris-follow-initials")).to_have_text("SC")
    expect(page.get_by_role("button", name="Abrir busca de scroll")).to_be_visible()
    expect(page.get_by_role("button", name="Deixar de acompanhar scroll")).to_be_visible()
    expect(page.locator("#iris-following-seen")).to_be_disabled()
    page.locator("#iris-following-update").click()
    expect(page.locator("#iris-following-grid li")).to_have_count(1)
    expect(page.locator("#iris-following-grid")).to_contain_text("Illustration 41")
    assert watch_calls == [40], watch_calls
    expect(page.locator("#iris-following-grid")).to_be_hidden()
    page.locator("#iris-following-photos-title").click()
    page.locator("#iris-following-seen").click()
    expect(page.locator("#iris-following-grid li")).to_have_count(0)
    page.reload()
    page.locator("#iris-following-title").click()
    expect(page.locator("#iris-following-tags")).to_contain_text("scroll")
    expect(page.locator("#iris-following-grid")).to_contain_text("Illustration 42")
    assert watch_calls == [40, 42], watch_calls
    page.locator("#iris-hide-adult").check()
    expect(page.locator("#iris-following-grid li")).to_have_count(0)

    search("bulk")
    page.locator("#iris-select").click()
    expect(grid.locator("input:checked")).to_have_count(500)
    expect(page.locator("#iris-status")).to_contain_text("Limite de 500 imagens por ZIP atingido")
    expect(page.locator("#iris-next")).to_have_count(1)
    expect(page.locator("#iris-gallery")).not_to_have_attribute("open", "")
    assert calls[2:] == [("bulk", None), ("bulk", 20), ("bulk", 200), ("bulk", 400)], calls
    assert file_calls == [], file_calls
    page.locator("#iris-rights").check()
    page.locator("#iris-pack").click()
    expect(page.locator("#iris-pack-status")).to_contain_text("Nenhum ZIP foi criado")
    expect(page.locator("#iris-download")).to_be_hidden()
    assert file_calls == ["fixture-1"], file_calls
    page.locator("#iris-select").click()
    expect(grid.locator("input:checked")).to_have_count(0)
    page.locator("#iris-url").fill("https://danbooru.donmai.us/posts?tags=recovery")
    page.locator("#iris-scan").click()
    expect(grid.locator("li")).to_have_count(3)
    page.locator("#iris-omissions summary").click()
    expect(page.get_by_role("link", name="#104")).to_have_attribute(
        "href", "https://danbooru.donmai.us/posts/104")
    expect(page.locator("#iris-omissions-list")).to_contain_text("A fonte não disponibilizou o arquivo original")
    page.locator("#iris-select").click()
    page.locator("#iris-rights").check()
    recoverable.add("recovery-101")
    page.locator("#iris-pack").click()
    expect(page.locator("#iris-batch-list")).to_be_hidden()
    page.get_by_role("link", name="Ver resultado por arquivo").click()
    expect(page.locator("#iris-batch-list")).to_be_visible()
    expect(page.locator("#iris-batch-status")).to_contain_text("1 arquivo preparado · 2 arquivos faltantes")
    expect(page.locator("#iris-batch-list li").filter(has_text="illustration-102.png")).to_contain_text(
        "O original não está disponível.")
    assert recovery_calls == ["recovery-101", "recovery-102", "recovery-103"], recovery_calls

    page.locator("#iris-rights").uncheck()
    expect(page.locator("#iris-retry-missing")).to_be_disabled()
    expect(page.locator("#iris-download")).to_be_hidden()
    page.locator("#iris-rights").check()
    recoverable.add("recovery-102")
    page.locator("#iris-retry-missing").click()
    expect(page.locator("#iris-batch-status")).to_contain_text("2 arquivos preparados · 1 arquivo faltante")
    assert recovery_calls[-2:] == ["recovery-102", "recovery-103"], recovery_calls
    expect(page.locator("#iris-download")).to_be_visible()
    with page.expect_download() as download:
        page.locator("#iris-download-missing").click()
    assert download.value.suggested_filename.endswith("-faltantes.zip")
    with ZipFile(download.value.path()) as archive:
        manifest = json.loads(archive.read("origens.json"))
        assert [row["nome_original"] for row in manifest["arquivos"]] == ["illustration-102.png"]
        assert [row["nome"] for row in manifest["ignorados"]] == ["illustration-103.png"]
    expect(page.locator("#iris-batch-status")).to_contain_text("1 download solicitado")

    recoverable.add("recovery-103")
    with page.expect_download() as download:
        page.get_by_role("button", name="Baixar individualmente · illustration-103.png").click()
    assert download.value.suggested_filename == "illustration-103.png"
    assert download.value.path().read_bytes() == png
    assert recovery_calls[-1] == "recovery-103", recovery_calls
    expect(page.locator("#iris-retry-missing")).to_be_hidden()
    page.locator("#iris-retry-all").click()
    expect(page.locator("#iris-pack-status")).to_contain_text("ZIP pronto com 3 arquivos")
    assert recovery_calls[-3:] == ["recovery-101", "recovery-102", "recovery-103"], recovery_calls
    with page.expect_download() as download:
        page.locator("#iris-download").click()
    with ZipFile(download.value.path()) as archive:
        assert len(json.loads(archive.read("origens.json"))["arquivos"]) == 3
    expect(page.locator("#iris-batch-status")).to_contain_text("3 downloads solicitados")
    page.locator("#iris-url").fill("https://danbooru.donmai.us/posts?tags=review")
    page.locator("#iris-scan").click()
    expect(grid.locator("li")).to_have_count(2)
    page.locator("#iris-include-deleted").uncheck()
    expect(page.locator("#iris-omissions summary")).to_contain_text("1 publicação sem seleção")
    page.locator("#iris-include-deleted").check()
    expect(grid.locator("li")).to_have_count(2)
    expect(grid).to_contain_text("Ilustração marcada como IA na origem")
    page.locator("#iris-hide-ai").check()
    expect(grid.locator("li")).to_have_count(1)
    expect(page.locator("#iris-omissions summary")).to_contain_text("1 publicação sem seleção")
    page.locator("#iris-hide-ai").uncheck()
    expect(grid.locator("li")).to_have_count(2)
    page.locator("#iris-select-deleted").click()
    expect(grid.locator("input:checked")).to_have_count(1)
    page.locator("#iris-rights").check()
    recoverable.add("recovery-201")
    page.locator("#iris-pack").click()
    expect(page.locator("#iris-pack-status")).to_contain_text("ZIP pronto com 1 arquivo")
    with page.expect_download() as download:
        page.locator("#iris-download").click()
    with ZipFile(download.value.path()) as archive:
        entry = json.loads(archive.read("origens.json"))["arquivos"][0]
        assert entry["arquivo"].startswith("Para revisar/AI/")
        assert entry["excluida_na_origem"] is True
        assert entry["ia"] is True
        assert archive.read(entry["arquivo"]) == png

    page.context.route(pixiv_page, lambda route: route.fulfill(
        content_type="text/html; charset=utf-8", body="<title>Pixiv fixture — ていね</title>"))
    page.context.on("request", lambda request: pixiv_bookmark_requests.append(request.url)
                    if "pixiv.net" in request.url and request.method == "POST" else None)
    page.locator("#iris-url").fill("https://danbooru.donmai.us/posts?tags=lyc0ris_radiat4")
    page.locator("#iris-scan").click()
    expect(grid.locator("li")).to_have_count(3)
    expect(page.get_by_text("Nomes automáticos", exact=True)).to_have_count(0)
    expect(page.locator("#iris-prefer-pixiv")).not_to_be_checked()
    page.locator("#iris-prefer-pixiv").check()
    page.locator("#iris-select").click()
    page.locator("#iris-rights").check()
    page.locator("#iris-pack").click()
    expect(page.locator("#iris-pack-status")).to_contain_text("ZIP pronto com 2 arquivos", timeout=20_000)
    expect(page.locator("#iris-pixiv-curation")).to_be_hidden()
    with page.expect_download() as download:
        page.locator("#iris-download").click()
    with ZipFile(download.value.path()) as archive:
        manifest = json.loads(archive.read("origens.json"))
        originals = {entry["provedor_download"]: entry for entry in manifest["arquivos"]}
        preferred = originals["pixiv"]
        assert preferred["arquivo"].startswith("Pixiv/ていね (120812414)/")
        assert preferred["arquivo"].rsplit("/", 1)[1] == "153057446_p0.png"
        assert preferred["arquivo_pixiv"] == "153057446_p0.png"
        assert preferred["correspondencia_pixiv"] == "bytes_identicos"
        assert preferred["outras_origens"] == [pixiv_page, "https://danbooru.donmai.us/posts/12732210"]
        assert [preferred["largura"], preferred["altura"]] == [2480, 3508]
        assert archive.read(preferred["arquivo"]) == png + b"same"
        assert originals["danbooru"]["tentativa_pixiv"] == "pixiv_indisponivel"
        assert archive.read(originals["danbooru"]["arquivo"]) == png + b"fallback"
        assert archive.testzip() is None
    assert pixiv_lookup_calls == ["teine-12731369", "teine-12732210", "teine-12683413"]
    page.get_by_role("link", name="Ver resultado por arquivo").click()
    expect(page.locator("#iris-pixiv-curation-list > li")).to_have_count(1)
    expect(page.get_by_role("link", name="Abrir obra no Pixiv")).to_have_count(0)
    page.get_by_role("button", name="Confirmar curadoria").click()
    expect(page.get_by_role("button", name="Confirmei o coração privado")).to_be_disabled()
    with page.expect_popup() as work_page:
        page.get_by_role("link", name="Abrir obra no Pixiv").click()
    expect(work_page.value).to_have_title("Pixiv fixture — ていね")
    work_page.value.close()
    page.get_by_role("button", name="Confirmei o coração privado").click()
    expect(page.locator("#iris-pixiv-curation")).to_contain_text("Coração privado confirmado por você")
    assert not pixiv_bookmark_requests
    page.reload()
    page.locator("#iris-resume-zip").click()
    expect(page.locator("#iris-pixiv-curation")).to_contain_text("Coração privado confirmado por você")
    assert len(pixiv_lookup_calls) == 3, pixiv_lookup_calls

    drive_connected = False
    page.locator("#iris-save-drive").click()
    expect(page.locator("#iris-pack-status")).to_contain_text("Conecte o Meu Drive")
    expect(page.locator("#iris-pack-status")).to_have_attribute("data-state", "error")
    expect(page.locator("#iris-progress")).to_be_hidden()
    expect(page.locator("#iris-pack-cancel")).to_be_hidden()
    drive_connected = True
    upload_chunk = "**/api/rhea/mobile-drive-iris-chunk"
    held_chunks = []

    def hold_chunk(route):
        held_chunks.append(route)

    page.route(upload_chunk, hold_chunk)
    with page.expect_request(upload_chunk):
        page.locator("#iris-save-drive").click()
    progress = page.locator("#iris-progress")
    transfer_status = page.locator("#iris-pack-status")
    cancel_transfer = page.locator("#iris-pack-cancel")
    # Both files are on their way at once; each confirmation updates the count.
    for confirmed in range(2):
        for _ in range(100):
            if len(held_chunks) == 2 - confirmed:
                break
            page.wait_for_timeout(50)
        assert len(held_chunks) == 2 - confirmed, len(held_chunks)
        expect(transfer_status).to_contain_text(f"Arquivos salvos no Drive: {confirmed} · Enviando arquivo 2 de 2")
        expect(transfer_status).to_have_attribute("data-state", "working")
        expect(progress).to_be_visible()
        expect(progress).to_have_attribute("aria-label", "Arquivos salvos no Drive")
        expect(progress).to_have_js_property("value", confirmed)
        expect(progress).to_have_js_property("max", 2)
        expect(cancel_transfer).to_have_text("Pausar envio ao Drive")
        expect(cancel_transfer).to_be_visible()
        mock_drive(held_chunks.pop(0))
    page.unroute(upload_chunk, hold_chunk)
    expect(page.locator("#iris-pack-status")).to_contain_text("2 ilustrações confirmadas no Drive", timeout=15_000)
    expect(transfer_status).to_have_attribute("data-state", "success")
    expect(progress).to_be_hidden()
    expect(cancel_transfer).to_be_hidden()
    expect(page.locator("[data-activity=iris] [data-activity-status]")).to_contain_text("Última atividade")
    activity = page.locator("[data-activity=iris]")
    history = page.locator("[data-activity-list]")
    expect(history).to_contain_text("Ilustrações no Meu Drive")
    expect(history).to_contain_text("Download do ZIP solicitado")
    activity.get_by_role("searchbox", name="Buscar no histórico").fill("Artista renomeado")
    expect(history.get_by_role("button", name="Download do ZIP solicitado")).to_have_count(0)
    history.get_by_role("button", name="Ilustrações no Meu Drive").click()
    expect(history).to_contain_text("Illusts/Danbooru/fixture_artist")
    expect(history).to_contain_text("Illusts/Shaft/Illusts/Artista renomeado (120812414)")
    activity.get_by_role("button", name="Data e hora").click()
    expect(activity.locator("th[aria-sort]")).to_have_attribute("aria-sort", "ascending")
    activity.get_by_role("button", name="Resumo diário").click()
    expect(page.locator("[data-activity-table] tbody tr").last).to_contain_text("2")
    expect(activity.locator("[data-activity-total]")).to_have_text("2")
    activity.get_by_role("combobox", name="Período").select_option("month")
    expect(activity.locator("[data-activity-total]")).to_have_text("2")
    with page.expect_download() as report:
        page.locator("[data-activity-export]").click()
    csv = report.value.path().read_text(encoding="utf-8-sig")
    assert csv.splitlines()[0] == "Data;Ilustrações confirmadas no Drive"
    assert csv.splitlines()[-1].endswith(";2"), csv
    page.locator("#iris-save-drive").click()
    expect(page.locator("#iris-pack-status")).to_contain_text("2 já confirmadas neste lote")
    assert len(drive_uploads) == 2, drive_uploads
    assert pixiv_page in next(item for item in drive_uploads.values() if item["name"].startswith("153057446"))["origins"]
    page.reload()
    expect(page.locator("[data-activity-table] tbody tr").last).to_contain_text("2")

    drive_mappings.append({"tag": "fixture_artist", "pixiv": "120812414", "folder": "mapped-artist-folder"})
    page.locator("#iris-url").fill(pixiv_page)
    page.locator("#iris-scan").click()
    expect(grid.locator("li")).to_have_count(1)
    expect(grid).to_be_hidden()
    page.locator("#iris-gallery-title").click()
    grid.locator("input[type=checkbox]").first.check()
    page.locator("#iris-rights").check()
    page.get_by_role("button", name="Salvar na pasta do artista").click()
    expect(page.locator("#iris-pack-status")).to_contain_text("1 ilustração confirmada no Drive")
    expect(page.locator("#iris-download")).to_be_hidden()
    assert len(drive_uploads) == 3
    assert list(drive_uploads.values())[-1]["parent"] == "mapped-artist-folder"
    page.reload()
    page.get_by_role("button", name="Retomar envio ao Drive").click()
    expect(page.locator("#iris-pack-status")).to_contain_text("1 já confirmada neste lote")
    assert len(drive_uploads) == 3

    page.locator("#iris-url").fill("https://danbooru.donmai.us/posts?tags=lyc0ris_radiat4")
    page.locator("#iris-scan").click()
    expect(grid.locator("li")).to_have_count(3)
    page.locator("#iris-gallery-title").click()
    grid.locator("input[type=checkbox]").first.check()
    page.locator("#iris-prefer-pixiv").uncheck()
    page.locator("#iris-rights").check()
    page.get_by_role("button", name="Salvar na pasta do artista").click()
    expect(page.locator("#iris-pack-status")).to_contain_text("1 ilustração confirmada no Drive")
    expect(page.locator("#iris-download")).to_be_hidden()
    assert len(drive_uploads) == 4
    assert list(drive_uploads.values())[-1]["parent"] == next(folder["id"] for folder in folders["danbooru-folder"]
                                                               if folder["name"] == "fixture_artist")

    feed_export_ready = True
    if not page.locator("#iris-following").evaluate("(node) => node.open"):
        page.locator("#iris-following-title").click()
    page.locator("#iris-following-update").click()
    expect(page.locator("#iris-following-status")).to_have_text("2 novas ilustrações encontradas.")
    expect(page.locator("#iris-following-grid")).to_be_hidden()
    expect(page.locator("#iris-following-grid li")).to_have_count(2)
    expect(page.locator("#iris-following-grid")).not_to_contain_text("Illustration 42")
    expect(page.locator("#iris-following-export")).to_have_text("Baixar todas no Drive")
    expect(page.locator("#iris-following-export")).to_be_disabled()
    page.locator("#iris-following-rights").check()
    news_cancel = page.locator("#iris-following-cancel")
    news_status = page.locator("#iris-following-export-status")
    expect(news_status).to_have_attribute("role", "status")
    expect(news_status).to_have_attribute("aria-atomic", "true")
    expect(news_cancel).to_be_hidden()
    page.locator("#iris-following-export").click()
    expect(news_status).to_contain_text("Conferindo novidade")
    expect(news_status).to_have_attribute("data-state", "partial")
    expect(news_status).to_contain_text("1 ilustração confirmada no Drive")
    expect(news_status).to_contain_text("Falha de envio sintética.")
    expect(news_cancel).to_be_hidden()
    expect(page.locator("#iris-following-grid li")).to_have_count(1)
    expect(page.locator("#iris-following-grid")).to_contain_text("Illustration 44")
    assert len(drive_uploads) == 6
    for item in list(drive_uploads.values())[-2:]:
        post = item["name"].split("-")[1].split(".")[0]
        assert item["parent"] == next(folder["id"] for folder in folders["danbooru-folder"]
                                      if folder["name"] == f"artist_{post}")
    page.reload()
    page.locator("#iris-following-title").click()
    news_resume = page.locator("#iris-following-export")
    expect(news_resume).to_have_text("Retomar envio das novidades")
    expect(page.locator("#iris-following-rights-label")).to_be_hidden()
    held_checks = []

    def hold_news_archive_check(route):
        if route.request.post_data_json.get("mode") == "archive-check":
            held_checks.append(route)
        else:
            route.fallback()

    page.route("**/api/rhea/iris", hold_news_archive_check)
    with page.expect_request(lambda request: request.url.endswith("/api/rhea/iris")
                             and request.post_data_json.get("mode") == "archive-check"):
        news_resume.press("Enter")
    expect(news_status).to_have_attribute("data-state", "working")
    expect(news_cancel).to_have_text("Pausar envio")
    expect(news_cancel).to_be_visible()
    update_box = page.locator("#iris-following-update").bounding_box()
    pause_box = news_cancel.bounding_box()
    assert update_box and pause_box and update_box["width"] == pause_box["width"], (update_box, pause_box)
    expect(news_resume).to_be_disabled()
    expect(page.locator("#iris-progress")).to_be_hidden()
    expect(page.locator("#iris-pack-cancel")).to_be_hidden()
    with page.expect_event("requestfailed", predicate=lambda request: request == held_checks[0].request):
        news_cancel.press("Enter")
    held_checks.pop().fulfill(json={"ready": True})
    page.unroute("**/api/rhea/iris", hold_news_archive_check)
    expect(news_status).to_have_attribute("data-state", "paused")
    expect(news_status).to_contain_text("Envio pausado.")
    expect(news_cancel).to_be_hidden()
    expect(news_resume).to_be_enabled()
    assert len(drive_uploads) == 6
    news_resume.press("Enter")
    expect(news_status).to_have_attribute("data-state", "success")
    expect(news_status).to_contain_text("1 já confirmada neste lote")
    expect(page.locator("#iris-following-grid li")).to_have_count(0)
    assert len(drive_uploads) == 6

    for width in [320, 1280]:
        page.set_viewport_size({"width": width, "height": 840})
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")

    # Hold a synthetic Shaft listing open so the pause control and reading indicator are exercised.
    shaft_context = browser.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
    shaft_context.route("**/api/rhea/status", mock_owner)
    shaft_page = shaft_context.new_page()

    def mock_shaft(route):
        params = parse_qs(urlsplit(route.request.url).query)
        if params.get("folder") == ["shaft-fixture"]:
            route.fallback()
            return
        parent = params.get("folder", [""])[0]
        if params.get("search") == ["Illusts"]:
            files = [{"id": "base-fixture", "name": "Illusts"}]
        elif parent == "base-fixture":
            files = [{"id": "shaft-parent", "name": "Shaft", "parent": parent}]
        elif parent == "shaft-parent":
            files = [{"id": "shaft-fixture", "name": "Illusts", "parent": parent}]
        else:
            files = []
        files = [{**folder, "mimeType": "application/vnd.google-apps.folder"} for folder in files]
        route.fulfill(json={"connected": True, "account": "fixture", "files": files, "next": ""})

    shaft_page.route("**/api/rhea/mobile-drive?**", mock_shaft)
    shaft_page.goto(base + "/olympus/iris/")
    shaft_status = shaft_page.locator("#iris-shaft-status")
    pause_shaft = shaft_page.get_by_role("button", name="Pausar leitura")
    expect(shaft_status).to_contain_text("Procurando novidades em Illusts")
    expect(shaft_page.get_by_role("progressbar", name="Leitura do acervo")).to_be_visible()
    expect(pause_shaft).to_have_css("background-color", "rgb(246, 203, 115)")
    pause_shaft.click()
    expect(shaft_status).to_contain_text("Leitura pausada")
    expect(shaft_page.get_by_role("button", name="Atualizar acervo")).to_be_enabled()
    assert shaft_listing_started.wait(timeout=5)
    release_shaft_listing.set()
    shaft_context.close()

    # A separate browser session interrupts preparation just after 150 durable checkpoints.
    context = browser.new_context(viewport={"width": 390, "height": 844})
    context.route("**/api/rhea/status", mock_owner)
    large_page = context.new_page()
    large_page.route("**/api/rhea/iris", mock_iris)
    large_page.goto(base + "/olympus/iris/")
    large_page.locator("#iris-url").fill("https://danbooru.donmai.us/posts?tags=large")
    large_page.locator("#iris-scan").click()
    expect(large_page.locator("#iris-grid > li")).to_have_count(160)
    large_page.locator("#iris-select").click()
    large_page.locator("#iris-rights").check()
    large_page.locator("#iris-pack").click()
    expect(large_page.locator("#iris-pack-status")).to_contain_text("Preparando arquivo 151 de 160", timeout=45_000)
    expect(large_page.locator("#iris-resume-status")).to_contain_text("150 de 160 arquivos verificados")
    assert large_calls[:150] == list(range(1, 151)), large_calls
    large_page.close()
    close_original.set()

    pause_at_151 = False
    reopened = context.new_page()
    reopened.route("**/api/rhea/iris", mock_iris)
    reopened.goto(base + "/olympus/iris/")
    expect(reopened.locator("#iris-resume-status")).to_contain_text("150 de 160 arquivos verificados")
    reopened.locator("#iris-resume-zip").click()
    expect(reopened.locator("#iris-pack-status")).to_contain_text("ZIP pronto com 160 arquivos", timeout=25_000)
    # Closing the tab may also drop the two originals being read ahead of the one in progress.
    assert large_calls[:150] == list(range(1, 151)), large_calls
    assert large_calls[-10:] == list(range(151, 161)), large_calls
    assert set(large_calls[150:-10]) <= {151, 152, 153}, large_calls
    assert large_calls.count(150) == 1
    with reopened.expect_download() as download:
        reopened.locator("#iris-download").click()
    with ZipFile(download.value.path()) as archive:
        manifest = json.loads(archive.read("origens.json"))
        assert len(manifest["arquivos"]) == 160
        assert len(archive.namelist()) == 161
        assert archive.testzip() is None
        for index, entry in enumerate(manifest["arquivos"], start=1):
            assert archive.read(entry["arquivo"]) == png + bytes([index]) * (512 * 1024)
    reopened.reload()
    expect(reopened.locator("#iris-resume-zip")).to_have_text("Abrir ZIP guardado")
    reopened.locator("#iris-resume-zip").click()
    expect(reopened.locator("#iris-pack-status")).to_contain_text("ZIP pronto com 160 arquivos")
    assert 160 <= len(large_calls) <= 163, large_calls
    # The view only observes the server receipt. Closing it must not abort a submitted job.
    background_state = {"job": None, "starts": 0, "token": "background-fixture"}
    background_media = {
        "platform": "danbooru", "items": [{"token": "background-fixture", "historyKey": "background-fixture",
            "name": "Aquarela.jpg", "title": "Aquarela", "artists": [{"name": "Artista"}],
            "platform": "danbooru", "page": "https://danbooru.donmai.us/posts/99"}],
    }
    background_context = browser.new_context(viewport={"width": 390, "height": 844})
    background_context.route("**/api/rhea/status", mock_owner)

    def mock_background(route):
        action = parse_qs(urlsplit(route.request.url).query)["background"][0]
        if action == "start":
            payload = route.request.post_data_json
            assert payload["tokens"] == [background_state["token"]]
            assert route.request.headers["x-rhea-account"] == "iris-owner"
            background_state["starts"] += 1
            background_state["job"] = {"id": payload["id"], "state": "running", "total": 1,
                                       "next": 0, "confirmed": 0, "failed": 0, "receipts": []}
        assert action in ("status", "start")
        route.fulfill(json={"available": True, "account": "iris-owner", "job": background_state["job"]})

    background_context.route("**/api/rhea/iris?background=**", mock_background)
    background_context.route("**/api/rhea/mobile-drive?**",
                             lambda route: route.fulfill(json={"connected": True, "account": "iris-owner", "files": [], "next": ""}))
    background_context.route("**/api/rhea/iris", lambda route: route.fulfill(json=background_media))
    launch = background_context.new_page()
    with launch.expect_response(lambda response: "background=status" in response.url):
        launch.goto(base + "/olympus/iris/")
    launch.locator("#iris-url").fill("https://danbooru.donmai.us/posts/99")
    launch.locator("#iris-scan").click()
    launch.locator("#iris-gallery-title").click()
    launch.locator("#iris-grid input[type=checkbox]").first.check()
    launch.locator("#iris-rights").check()
    launch.locator("#iris-save-drive").click()
    expect(launch.locator("#iris-background-status")).to_contain_text("aba minimizada")
    expect(launch.locator("#iris-background-status")).to_have_attribute("role", "status")
    expect(launch.locator("#iris-background-cancel")).to_be_visible()
    expect(launch.locator("#iris-progress")).to_be_hidden()
    expect(launch.locator("#iris-pack-cancel")).to_be_hidden()
    launch.close()
    background_state["job"].update(state="finished", next=1, confirmed=1, receipts=[{
        "index": 0, "at": int(time() * 1000), "historyKey": "background-fixture",
        "file": {"id": "file-fixture", "name": "Aquarela.jpg"}, "path": "Illusts/Danbooru/Artista",
    }])
    launch = background_context.new_page()
    launch.goto(base + "/olympus/iris/")
    expect(launch.locator("#iris-background-status")).to_be_hidden()
    expect(launch.locator("#iris-last-transfer summary")).to_be_visible()
    expect(launch.locator("#iris-last-transfer p")).to_be_hidden()
    launch.locator("#iris-last-transfer summary").click()
    expect(launch.locator("#iris-last-transfer p")).to_have_text("Arquivos salvos no Drive: 1 de 1.")
    assert background_state["starts"] == 1
    background_state["token"] = "teine-pixiv"
    background_media.update(platform="pixiv", items=[{**pixiv_fixture, "historyKey": "native-pixiv-fixture"}])
    launch.locator("#iris-url").fill(pixiv_page)
    launch.locator("#iris-scan").click()
    expect(launch.locator("#iris-grid .iris-file")).to_have_text("Shorekeeper")
    launch.locator("#iris-gallery-title").click()
    launch.locator("#iris-grid input[type=checkbox]").first.check()
    launch.locator("#iris-rights").check()
    launch.locator("#iris-prefer-pixiv").evaluate("(input) => { input.checked = true; }")
    with launch.expect_response(lambda response: "background=start" in response.url):
        launch.locator("#iris-save-drive").click()
    assert background_state["starts"] == 2
    background_context.close()

    # A temporary source error pauses before the failed original. Reload and continue the same transfer plan.
    recovery_context = browser.new_context(viewport={"width": 390, "height": 844})
    recovery_context.route("**/api/rhea/status", mock_owner)
    recovery_context.route("**/api/rhea/iris", mock_iris)
    recovery_context.route("**/api/rhea/mobile-drive*", mock_drive)
    recovery_context.add_init_script("""(() => {
        const timer = window.setTimeout;
        window.setTimeout = (fn, delay, ...args) => timer(fn,
            window.fastStall && delay >= 44_000 && delay <= 45_000 ? 1000 :
            window.fastDriveRetry && [2000, 5000, 10000, 20000, 40000].includes(delay) ? 40 : delay, ...args);
        const transaction = IDBDatabase.prototype.transaction;
        const remaining = new Map([
            ['rhea-iris-zip:synthetic-actor', 2],
            ['rhea-iris-downloads:synthetic-actor', 1],
            ['rhea-iris-activity:synthetic-actor', 1],
        ]);
        window.closedIrisDatabases = [];
        IDBDatabase.prototype.transaction = function (stores, mode, options) {
            if (mode === 'readwrite' && remaining.has(this.name)) {
                const count = remaining.get(this.name);
                if (count === 1) {
                    remaining.delete(this.name);
                    window.closedIrisDatabases.push(this.name);
                    // Explicit close leaves a stale handle without dispatching the close event.
                    this.close();
                } else remaining.set(this.name, count - 1);
            }
            return transaction.call(this, stores, mode, options);
        };
    })()""")
    recovering = recovery_context.new_page()
    recovering.goto(base + "/olympus/iris/")
    recovering.locator("#iris-url").fill("https://danbooru.donmai.us/posts?tags=drive_recovery")
    recovering.locator("#iris-scan").click()
    expect(recovering.locator("#iris-grid li")).to_have_count(3)
    recovering.locator("#iris-select").click()
    recovering.locator("#iris-rights").check()
    before = len(drive_uploads)
    legacy_mode = recovery_case == "legacy"
    conflict_mode = recovery_case == "conflicts"
    paused_drive_mode = recovery_case == "paused-drive"
    if conflict_mode:
        drive_original_stalled = True
        recovering.evaluate("window.fastStall = true")
    recovering.locator("#iris-save-drive").click()
    if conflict_mode:
        expect(recovering.locator("#iris-resume-live")).to_contain_text("O lote está sem progresso", timeout=15_000)
        expect(recovering.locator("#iris-diagnosis")).to_contain_text("2 originais ainda aguardam leitura")
        assert len(drive_uploads) == before
        recovering.evaluate("window.fastStall = false")
        recovering.get_by_role("button", name="Diagnosticar e retomar").click()
        close_drive_original.set()
    expect(recovering.locator("#iris-pack-status")).to_contain_text("HTTP 503", timeout=20_000)
    expect(recovering.locator("#iris-resume-status")).to_contain_text("1 de 3 originais processados")
    expect(recovering.locator("#iris-diagnosis")).to_contain_text("1 original guardado")
    assert set(recovering.evaluate("closedIrisDatabases")) == {"rhea-iris-zip:synthetic-actor", "rhea-iris-downloads:synthetic-actor"}
    assert len(drive_uploads) == before
    # The third original may already have been read ahead when the second one failed.
    assert drive_recovery_calls.count("drive-recovery-3") <= 1, drive_recovery_calls
    assert [call for call in drive_recovery_calls if call != "drive-recovery-3"] == \
        ["drive-recovery-1"] + ["drive-recovery-2"] * (4 if conflict_mode else 3), drive_recovery_calls
    drive_recovery_calls[:] = [call for call in drive_recovery_calls if call != "drive-recovery-3"]
    # Simulate the pre-hotfix job state. Its ID, plan and saved original must survive.
    recovering.evaluate('''legacy => new Promise((resolve, reject) => {
        const open = indexedDB.open('rhea-iris-zip:synthetic-actor');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const tx = open.result.transaction(['job', 'entries'], 'readwrite');
            const store = tx.objectStore('job');
            const read = store.get('state');
            read.onsuccess = () => {
                const job = read.result;
                delete job.drivePending;
                if (legacy) {
                    job.next = 3;
                    job.done = true;
                    for (const index of [1, 2]) {
                        tx.objectStore('entries').put({ index, failure: { motivo: 'Limite de tamanho atingido.' } }, index);
                    }
                } else {
                    // Simulate a nearly full Drive buffer without writing hundreds of MiB.
                    job.bytes = 256 * 1024 ** 2 - 1;
                }
                store.put(job, 'state');
            };
            tx.oncomplete = () => { open.result.close(); resolve(); };
            tx.onerror = () => reject(tx.error);
        };
    })''', legacy_mode)
    recovering.reload()
    expect(recovering.locator("#iris-resume-status")).to_contain_text(
        "3 de 3 originais processados" if legacy_mode else "1 de 3 originais processados")
    expect(recovering.locator("#iris-diagnosis")).to_contain_text("1 original guardado")
    if legacy_mode:
        expect(recovering.locator("#iris-diagnosis")).to_contain_text("2 erros de tamanho sem detalhe")
    assert len(drive_uploads) == before
    drive_recovery_available = True
    if legacy_mode:
        target = next(folder["id"] for folder in folders["danbooru-folder"] if folder["name"] == "fixture_artist")
        drive_repair_existing = {"id": "prior-file", "name": "010-Illustration 2 [2].png", "parent": target,
                                 "size": len(png), "mimeType": "image/png", "md5": md5(png).hexdigest()}
    if conflict_mode:
        target = next(folder["id"] for folder in folders["danbooru-folder"] if folder["name"] == "fixture_artist")
        for index, file_id in [(1, "same-original"), (2, "different-original")]:
            name = f"{index:03d}-Illustration {index} [{index}].png"
            drive_conflict_files[file_id] = {"id": file_id, "name": name, "parent": target,
                                             "size": len(png), "mimeType": "image/png"}
            if index == 1:
                drive_conflict_files[file_id]["sha256"] = sha256(png).hexdigest()
            drive_conflict_posts.add(name)
        drive_transient_start = True
    if paused_drive_mode:
        drive_probe_unavailable = True
        ordered_transfers.clear()
        recovering.evaluate("window.fastDriveRetry = true")
    recovering.get_by_role("button", name="Diagnosticar e retomar").click()
    if conflict_mode:
        live = recovering.locator("#iris-resume-live")
        expect(live).to_contain_text("HTTP 503", timeout=20_000)
        recovering.evaluate("Object.defineProperty(document, 'hidden', {configurable: true, value: true})")
        expect(live).to_contain_text("quando você voltar")
        recovery_context.set_offline(True)
        recovering.evaluate("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))")
        expect(live).to_contain_text("Aguardando conexão")
        assert not drive_conflict_chunks
        recovery_context.set_offline(False)
        expect(live).to_contain_text("tentativa 2 de 5")
        expect(recovering.locator("#iris-pack-status")).to_contain_text("2 ilustrações confirmadas no Drive", timeout=20_000)
        expect(recovering.locator("#iris-resume-status")).to_contain_text("1 conflito de nome para revisar")
        expect(recovering.locator("#iris-resume-live")).to_be_hidden()
        assert [drive_uploads[k]["name"] for k in drive_conflict_chunks] == ["003-Illustration 3 [3].png"]
        first_reservations = len(drive_uploads)
        assert first_reservations == before + 3
        assert drive_conflict_starts.count(drive_conflict_chunks[0]) == 2
        recovering.reload()
        expect(recovering.locator("#iris-resume-status")).to_contain_text("1 conflito de nome para revisar")
        expect(recovering.locator("#iris-diagnosis")).to_contain_text("1 original com conflito no Drive")
        drive_conflict_posts.remove(drive_conflict_files.pop("different-original")["name"])
        recovering.get_by_role("button", name="Diagnosticar e retomar").click()
        expect(recovering.locator("#iris-pack-status")).to_contain_text("3 ilustrações confirmadas no Drive", timeout=20_000)
        assert len(drive_uploads) == first_reservations
        assert [drive_uploads[k]["name"] for k in drive_conflict_chunks] == [
            "003-Illustration 3 [3].png", "002-Illustration 2 [2].png"]
    else:
        if paused_drive_mode:
            expect(recovering.locator("#iris-resume-status")).to_contain_text("Envio pausado.", timeout=20_000)
            expect(recovering.locator("#iris-resume-status")).to_contain_text("HTTP 502")
            expect(recovering.locator("#iris-resume-status")).to_contain_text("1 arquivo segue na fila")
            expect(recovering.locator("#iris-diagnosis")).to_contain_text("2 arquivos confirmados nos recibos locais")
            expect(recovering.locator("#iris-diagnosis")).to_contain_text("Arquivo 2 · 002-Illustration 2 [2].png")
            expect(recovering.locator("#iris-diagnosis")).to_contain_text("conferência da sessão de envio")
            expect(recovering.locator("#iris-diagnosis")).to_contain_text("1 reserva a conferir")
            # Files travel side by side, so the third one is saved while the second stays blocked.
            assert len(drive_uploads) == before + 3
            first = "001-Illustration 1 [1].png"
            blocked = "002-Illustration 2 [2].png"
            last = "003-Illustration 3 [3].png"
            small_range = f"bytes 0-{len(png) - 1}/{len(png)}"
            blocked_size = drive_chunk_size + len(png)
            blocked_first = f"bytes 0-{drive_chunk_size - 1}/{blocked_size}"
            blocked_probe = f"bytes */{blocked_size}"
            transfers_of = lambda name: [span for item, span in ordered_transfers if item == name]
            initial = [blocked_first] + [blocked_probe] * 5
            assert transfers_of(blocked) == initial, ordered_transfers
            assert transfers_of(first) == transfers_of(last) == [small_range], ordered_transfers
            drive_service_unavailable = True
            recovering.reload()
            expect(recovering.locator("#iris-diagnosis")).to_contain_text("1 reserva a conferir")
            expect(recovering.locator("#iris-diagnosis")).to_contain_text("Arquivo 2 · " + blocked)
            expect(recovering.get_by_role("button", name="Diagnosticar e retomar")).to_be_enabled()
            drive_service_unavailable = False
            drive_probe_unavailable = False
            recovering.get_by_role("button", name="Diagnosticar e retomar").click()
        expect(recovering.locator("#iris-pack-status")).to_contain_text("3 ilustrações confirmadas no Drive", timeout=20_000)
        if paused_drive_mode:
            remainder = f"bytes {drive_chunk_size}-{blocked_size - 1}/{blocked_size}"
            # Only the blocked file is sent again.
            assert transfers_of(blocked) == initial + [blocked_probe, remainder], ordered_transfers
            assert transfers_of(first) == transfers_of(last) == [small_range], ordered_transfers
    expected_calls = ["drive-recovery-1"] + ["drive-recovery-2"] * (4 if legacy_mode else 6 if conflict_mode else 5) + ["drive-recovery-3"]
    assert drive_recovery_calls == expected_calls + (["drive-recovery-2"] if conflict_mode else [])
    assert "rhea-iris-activity:synthetic-actor" in recovering.evaluate("closedIrisDatabases")
    expected_writes = [1, 3] if legacy_mode else [1, 2, 3]
    assert len(drive_uploads) == before + len(expected_writes)
    assert sorted(entry["name"] for entry in list(drive_uploads.values())[before:]) == [
        f"{i:03d}-Illustration {i} [{i}].png" for i in expected_writes]
    recovering.reload()
    expect(recovering.locator("#iris-resume-status")).to_contain_text("3 arquivos confirmados no Drive")
    recovering.get_by_role("button", name="Verificar lote guardado").click()
    expect(recovering.locator("#iris-diagnosis")).to_contain_text("0 originais guardados")
    recovery_context.close()

    bundle_page = browser.new_page(viewport={"width": 390, "height": 844})
    bundle_page.route("**/api/rhea/status", mock_owner)
    bundle_page.route("**/api/rhea/iris", mock_iris)
    bundle_page.route("**/api/rhea/mobile-drive*", mock_drive)
    bundle_page.goto(base + "/olympus/iris/")
    bundle_page.locator("#iris-hide-adult").check()
    field = bundle_page.locator("#iris-url")
    toggle = bundle_page.get_by_role("button", name="Adicionar artistas em lote")
    bundle_panel = bundle_page.locator("#iris-bundle-panel")
    expect(bundle_panel).to_be_hidden()
    toggle.click()
    expect(toggle).to_have_attribute("aria-expanded", "true")
    expect(bundle_panel).to_be_visible()
    links = bundle_page.locator("#iris-following-links")
    note = bundle_page.locator("#iris-following-bundle-status")
    add = bundle_page.locator("#iris-following-add")
    before = len(drive_uploads)
    expect(add).to_be_disabled()
    expect(links).to_be_focused()
    toggle.click()
    expect(bundle_panel).to_be_hidden()
    link = "https://danbooru.donmai.us/posts?tags=bundle_follow"
    field.fill(link)
    toggle.click()
    expect(links).to_have_value(link)
    add.click()
    expect(note).to_have_text("1 tag adicionada.")
    assert len(drive_uploads) == before
    expect(links).to_have_value("")
    links.fill("\n".join([
        "https://danbooru.donmai.us/artists/11/",
        "https://danbooru.donmai.us/posts?tags=bundle_ink",
        "https://pixiv.net/users/33",
        "https://danbooru.donmai.us/posts?tags=bundle_follow&z=1",
        "https://danbooru.donmai.us/posts?tags=bundle_missing",
        "https://danbooru.donmai.us/posts?tags=bundle_color",
    ]))
    bundle_page.locator("#iris-following-send-recent").check()
    expect(add).to_have_text("Acompanhar e enviar ao Drive")
    add.click()
    expect(note).to_contain_text("2 tags adicionadas. 2 links repetidos")
    expect(bundle_page.locator("#iris-following-bundle-errors li")).to_have_count(2)
    expect(links).to_have_value("https://pixiv.net/users/33\nhttps://danbooru.donmai.us/posts?tags=bundle_missing")
    expect(bundle_page.locator("#iris-following-export-status")).to_contain_text("2 ilustrações confirmadas no Drive",
                                                                                timeout=25_000)
    assert len(bundle_calls) == 4, bundle_calls
    uploads = list(drive_uploads.values())[before:]
    assert {item["name"] for item in uploads} == {"illustration-61.png", "illustration-62.png"}
    assert len(uploads) == 2
    for item in uploads:
        post = item["name"].split("-")[1].split(".")[0]
        assert item["parent"] == next(folder["id"] for folder in folders["danbooru-folder"]
                                      if folder["name"] == f"artist_{post}")
    bundle_page.reload()
    bundle_page.locator("#iris-following-title").click()
    expect(bundle_page.locator("#iris-following-tags > li")).to_have_count(3)
    expect(bundle_page.locator("#iris-following-grid li")).to_have_count(0)
    assert len(drive_uploads) == before + 2

    # One source can be read while the originals of another are still being prepared.
    parallel_context = browser.new_context(viewport={"width": 390, "height": 844})
    parallel_context.route("**/api/rhea/status", mock_owner)
    held_originals = []

    def parallel_iris(route):
        data = route.request.post_data_json
        if data["mode"] == "scan":
            start = 901 if data["url"].endswith("parallel_a") else 911
            route.fulfill(json={"platform": "danbooru", "label": "Parallel", "next": None,
                                "items": items(start, start + 2)})
        elif data["mode"] == "file":
            held_originals.append(route)
        else:
            route.fulfill(json={"ready": True})

    parallel_context.route("**/api/rhea/iris", parallel_iris)
    parallel = parallel_context.new_page()
    parallel.goto(base + "/olympus/iris/")
    parallel_grid = parallel.locator("#iris-grid")
    parallel.locator("#iris-url").fill("https://danbooru.donmai.us/posts?tags=parallel_a")
    parallel.locator("#iris-scan").click()
    parallel.locator("#iris-gallery-title").click()
    parallel_grid.locator("input[type=checkbox]").first.check()
    parallel.locator("#iris-rights").check()
    with parallel.expect_request(lambda request: request.url.endswith("/api/rhea/iris")
                                 and request.post_data_json.get("mode") == "file"):
        parallel.locator("#iris-pack").click()
    expect(parallel.locator("#iris-scan")).to_be_enabled()
    parallel.locator("#iris-url").fill("https://danbooru.donmai.us/posts?tags=parallel_b")
    parallel.locator("#iris-scan").click()
    expect(parallel_grid.locator("li").first).to_contain_text("Illustration 911")
    parallel_grid.locator("input[type=checkbox]").first.check()
    parallel.locator("#iris-rights").check()
    expect(parallel.locator("#iris-pack")).to_be_disabled()
    expect(parallel.locator("#iris-pack-cancel")).to_be_visible()
    held_originals.pop().fulfill(content_type="image/png", body=png)
    expect(parallel.locator("#iris-pack-status")).to_contain_text("ZIP pronto com 1 arquivo")
    expect(parallel.locator("#iris-pack")).to_be_enabled()
    with parallel.expect_download() as finished:
        parallel.locator("#iris-download").click()
    with ZipFile(finished.value.path()) as archive:
        names = [row["nome_original"] for row in json.loads(archive.read("origens.json"))["arquivos"]]
        assert names == ["illustration-901.png"], names
    parallel_context.close()
    browser.close()

server.shutdown()
