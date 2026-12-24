"""Synthetic built-page Íris checks. Run from apps/web after npm run build."""
import json
import re
import struct
import zlib
from contextlib import contextmanager
from functools import partial
from os import environ
from pathlib import Path
from zipfile import ZipFile
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from support.iris_background import background_transfer
from support.iris_batch import batch_retries
from support.iris_curation import pixiv_curation
from support.iris_following import following_capacity, following_saved
from support.iris_media_cards import media_cards
from support.rhea_harness import API, Harness, MEDIAPIPE_MODEL, STORAGE, VIEWPORTS, IRIS_OWNER, iris_storage
from support.ui_helpers import Held, no_horizontal_overflow, offline_listing, tab_to, visible_text

URL = 'https://gallery.invalid/posts?tags=synthetic'
LONG = 'Z' * 196 + '.png'
ERROR = 'Falha sintética na consulta.'


def item(i, name=None):
    return dict(name=name or f'Sample-{i}.png', token=f'file-{i}', historyKey=f'history-{i}',
                page=f'https://gallery.invalid/posts/{i}', postId=i, adult=False)


class Iris:
    def __init__(self, case):
        self.case = case
        self.owner = IRIS_OWNER
        self.held = Held()
        self.scans = []

    def __call__(self, action, route, request):
        query = urlsplit(request.url).query
        if action == 'status' and request.method == 'GET':
            route.fulfill(json={'queueOwner': self.owner})
            return True
        if request.method == 'GET' and (action, query) in {
            ('mobile-drive', 'list=&folder=root'), ('operations', ''), ('iris', 'background=status&after=0'),
        }:
            return False
        if (action != 'iris' or query or request.method != 'POST'
                or request.headers.get('content-type') != 'application/json'):
            return 'unhandled'
        data = request.post_data_json
        if data != dict(mode='scan', url=URL, before=None, hideAdult=False, hideAi=False, includeDeleted=True):
            return 'unhandled'
        self.scans.append(data['before'])
        body = dict(platform='danbooru', label='Synthetic', next=None, items=[])
        if self.case == 'offline':
            route.continue_()
        elif self.case == 'error':
            route.fulfill(status=503, json={'error': ERROR})
        elif self.case == 'held':
            return self.held.hold(route, json={**body, 'items': [item(1, LONG)]})
        elif self.case == 'empty':
            route.fulfill(json=body)
        else:
            return 'unhandled'
        return True


def open_iris(s):
    p = s.page
    p.set_default_timeout(6000)
    response = p.goto(s.harness.base + '/olympus/iris/')
    assert response.status == 200
    expect(p.locator('#iris-url')).to_be_enabled()
    expect(p.locator('#iris-shaft-title')).to_be_visible()
    p.wait_for_load_state('networkidle')
    expect(p.locator('#iris-model, #iris-hints, #iris-analyze, #iris-model-forget')).to_have_count(0)
    assert STORAGE + '-iris' not in p.evaluate('async () => (await indexedDB.databases()).map(x => x.name)')
    if (owner := getattr(s.api, 'owner', IRIS_OWNER)):
        records(p, '-shaft', ['entries', 'meta'], 'meta', owner)
    return p


def open_gallery(p, count):
    gallery = p.locator('#iris-gallery')
    expect(gallery).to_have_js_property('open', False)
    expect(p.locator('#iris-grid')).to_be_hidden()
    summary = gallery.locator('summary#iris-gallery-title')
    expect(summary).to_have_text(f'Mídias encontradas ({count})')
    summary.click()
    expect(gallery).to_have_js_property('open', True)
    expect(p.locator('#iris-grid')).to_be_visible()
    expect(p.locator('#iris-grid input[type=text]')).to_have_count(0)


def states(h, viewport):
    for case in ('initial', 'held', 'error', 'offline', 'empty'):
        api = Iris(case)
        name = 'known issue I1: offline shows raw fetch error' if case == 'offline' else case
        with h.scenario('iris ' + name, viewport, api=api) as s:
            p = open_iris(s)
            field, scan = p.locator('#iris-url'), p.locator('#iris-scan')
            status, results = p.locator('#iris-status'), p.locator('#iris-results')
            expect(field).to_have_value('')
            expect(results).to_be_hidden()
            expect(status).to_be_empty()
            expect(scan).to_be_enabled()
            assert not api.scans
            if case == 'held':
                tab_to(p, '#iris-url')
                p.keyboard.insert_text(URL)
                tab_to(p, '#iris-scan')
                with p.expect_request(h.base + API + '/iris'):
                    p.keyboard.press('Enter')
                visible_text(status, 'Consultando a fonte…')
                expect(scan).to_be_disabled()
                expect(p.locator('#iris-cancel')).to_be_visible()
                expect(results).to_be_hidden()
                api.held.release()
                visible_text(status, '1 mídia encontrada.')
                expect(p.locator('#iris-source')).to_be_focused()
                expect(scan).to_be_enabled()
                open_gallery(p, 1)
                label = p.locator('#iris-grid .iris-file')
                expect(label).to_have_text(LONG[:10] + '…' + LONG[-16:])
                expect(label).to_have_attribute('title', LONG)
                tab_to(p, '#iris-select')
                p.keyboard.press('Space')
                expect(p.locator('#iris-grid input[type=checkbox]')).to_be_checked()
                expect(p.locator('#iris-selection')).to_have_text('1 selecionado')
            elif case != 'initial':
                field.fill(URL)
                if case == 'offline':
                    offline_listing(s, 'iris', scan.click)
                    assert s.failed == [(h.base + API + '/iris', 'net::ERR_INTERNET_DISCONNECTED')]
                    visible_text(status, 'Failed to fetch')
                else:
                    scan.click()
                    visible_text(status, ERROR if case == 'error' else 'Nenhuma imagem ou GIF identificável neste lote.')
                expect(results).to_be_hidden()
                expect(scan).to_be_enabled()
            assert api.scans == ([] if case == 'initial' else [None])
            no_horizontal_overflow(p)
            s.assert_clean()
            print(viewport, case)


def omissions(h, viewport):
    replies = iter([
        {'items': [dict(name='Large.png', page=URL)], 'omissions': [
            {'postId': 19, 'reason': 'missing_original', 'page': URL},
        ]},
        {'items': [], 'omissions': [{'postId': 20, 'reason': 'restricted'}]},
        {'items': []},
    ])

    def api(action, route, request):
        if action != 'iris' or request.method != 'POST' or request.post_data_json.get('mode') != 'scan':
            return False
        route.fulfill(json=dict(platform='danbooru', label='Synthetic', next=None, **next(replies)))
        return True

    with h.scenario('iris scan omissions', viewport, api=api) as s:
        p = open_iris(s)
        list_items = p.locator('#iris-omissions-list li')
        disclosure = p.locator('#iris-omissions')
        summary = p.locator('#iris-omissions-count')
        status = p.locator('#iris-status')
        results = p.locator('#iris-results')
        p.locator('#iris-url').fill(URL)
        p.locator('#iris-scan').click()
        expect(status).to_contain_text('2 publicações sem seleção.')
        expect(summary).to_have_text('2 publicações sem seleção')
        summary.click()
        expect(list_items).to_have_text([
            '#19 · A fonte não disponibilizou o arquivo original.',
            'Large.png · O original excede o limite de 60 MB por arquivo.',
        ])
        origin = list_items.first.get_by_role('link', name='#19')
        expect(origin).to_have_attribute('href', URL)
        expect(origin).to_have_attribute('target', '_blank')
        expect(origin).to_have_attribute('rel', 'noopener noreferrer')

        p.locator('#iris-scan').click()
        expect(status).to_contain_text('1 publicação sem seleção.')
        expect(results).to_be_visible()
        expect(disclosure).to_have_js_property('open', True)
        expect(list_items).to_have_text(['#20 · Publicação restrita na origem.'])
        expect(list_items.get_by_role('link')).to_have_count(0)

        p.locator('#iris-scan').click()
        expect(status).to_have_text('Nenhuma imagem ou GIF identificável neste lote.')
        expect(results).to_be_hidden()
        expect(list_items).to_have_count(0)
        s.assert_clean()
        print(viewport, 'omissions and clearing after a new scan')


@contextmanager
def start_on_base(h, base_dist):
    """Switch the static build without changing the origin or browser storage."""
    if not base_dist:
        yield lambda: None
        return

    base = Path(base_dist).resolve()
    assert (base / 'olympus/iris/index.html').is_file(), f'Missing base Íris build at {base}'
    candidate = h.server.RequestHandlerClass
    h.server.RequestHandlerClass = partial(candidate, directory=str(base))

    def use_candidate():
        h.server.RequestHandlerClass = candidate

    try:
        yield use_candidate
    finally:
        use_candidate()


def swatch(index):
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))

    header = struct.pack('>IIBBBBB', 8, 8, 8, 2, 0, 0, 0)
    pixels = (bytes([0]) + bytes([index * 50, 80, 20]) * 8) * 8
    return (bytes.fromhex('89504e470d0a1a0a') + chunk(b'IHDR', header)
            + chunk(b'IDAT', zlib.compress(pixels)) + chunk(b'IEND', b''))


def records(p, suffix, stores, store, owner=IRIS_OWNER):
    """Inspect only existing databases. Opening a missing name must not create a passing fixture."""
    return p.evaluate("""async ([name, stores, store]) => {
        const info = (await indexedDB.databases()).find(db => db.name === name);
        if (info?.version !== 1) throw Error('Missing or wrong version: ' + name);
        const db = await new Promise((resolve, reject) => {
            const r = indexedDB.open(name);
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
        });
        try {
            if (JSON.stringify([...db.objectStoreNames]) !== JSON.stringify(stores))
                throw Error('Unexpected stores: ' + [...db.objectStoreNames]);
            const table = db.transaction(store).objectStore(store);
            const get = r => new Promise((resolve, reject) => {
                r.onsuccess = () => resolve(r.result);
                r.onerror = () => reject(r.error);
            });
            const [keys, values] = await Promise.all([get(table.getAllKeys()), get(table.getAll())]);
            return Object.fromEntries(keys.map((key, i) => [key, values[i]]));
        } finally { db.close(); }
    }""", [iris_storage(suffix.lstrip('-'), owner), stores, store])


class Flows(Iris):
    def __init__(self, case):
        super().__init__(case)
        self.files = []
        self.checks = 0
        self.archive_check = Held()

    def __call__(self, action, route, request):
        query = urlsplit(request.url).query
        if self.case == 'lesson' and request.method == 'GET':
            if (action, query) == ('image-catalog-files', ''):
                image = dict(id='sample', name='Aurora.png', mimeType='image/png', width=8, height=8,
                             size=len(swatch(1)), preview=True, image=True)
                route.fulfill(json=dict(files=[image], breadcrumbs=[dict(id='root', name='Root')], page=''))
                return True
            if (action, query) == ('image-catalog-image', 'id=sample'):
                route.fulfill(body=swatch(1), content_type='image/png')
                return True
        if action != 'iris' or request.method == 'GET':
            return super().__call__(action, route, request)
        if query or request.method != 'POST' or request.headers.get('content-type') != 'application/json':
            return 'unhandled'
        d = request.post_data_json
        if self.case == 'zip':
            if d == dict(mode='archive-check', token='file-1'):
                self.checks += 1
                if self.checks == 1:
                    return self.archive_check.hold(route, json={'ready': True})
                route.fulfill(json={'ready': True})
                return True
            for i in (1, 2, 3):
                if d == dict(mode='file', token=f'file-{i}', resume=True):
                    self.files.append(i)
                    if self.files == [1, 2]:
                        return self.held.hold(route, body=swatch(i), content_type='image/png')
                    route.fulfill(body=swatch(i), content_type='image/png')
                    return True
        cursor = d.get('before')
        if d != dict(mode='scan', url=URL, before=cursor, hideAdult=False, hideAi=False, includeDeleted=True):
            return 'unhandled'
        self.scans.append(cursor)
        body = dict(platform='danbooru', label='Synthetic', next=None)
        if self.case == 'pages' and cursor in (None, 20):
            start = 1 if cursor is None else 21
            body.update(items=[item(i) for i in range(start, start + 20)], next=20 if start == 1 else None,
                        follow=dict(tag='synthetic', url=URL, latestId=40))
        elif self.case == 'zip' and cursor is None:
            body['items'] = [item(i) for i in (1, 2, 3)]
        elif self.case == 'lesson' and cursor is None:
            body['items'] = [item(1, 'Aurora.png')]
        else:
            return 'unhandled'
        route.fulfill(json=body)
        return True


def search(p, count):
    p.locator('#iris-url').fill(URL)
    p.locator('#iris-scan').click()
    expect(p.locator('#iris-grid > li')).to_have_count(count)
    open_gallery(p, count)


def pagination(h, viewport):
    api = Flows('pages')
    with h.scenario('pagination and synthetic follow persistence', viewport, api=api) as s:
        p = open_iris(s)
        search(p, 20)
        grid = p.locator('#iris-grid')
        first = grid.locator('input[type=checkbox]').first
        first.check()
        selection = p.locator('#iris-selection')
        expect(selection).to_have_text('1 selecionado')
        p.locator('#iris-next').scroll_into_view_if_needed()
        expect(grid.locator('li')).to_have_count(40)
        expect(grid.locator('.iris-file')).to_have_text([f'Sample-{i}.png' for i in range(1, 41)])
        expect(first).to_be_checked()
        expect(grid.locator('input:checked')).to_have_count(1)
        # The checkbox alone can stay checked while the panel forgets it; the count reads the panel state.
        expect(selection).to_have_text('1 selecionado')
        expect(p.locator('#iris-next')).to_be_hidden()
        assert api.scans == [None, 20]
        p.locator('#iris-follow').click()
        expect(p.locator('#iris-following')).to_have_js_property('open', True)
        visible_text(p.locator('#iris-following-status'), 'Agora acompanhando synthetic.')
        p.locator('#iris-following-manage > summary').click()
        visible_text(p.locator('#iris-following-tags'), 'synthetic')
        key = iris_storage('following-v1', api.owner)
        saved = p.evaluate('key => localStorage.getItem(key)', key)
        assert saved, 'The follow action stored nothing under ' + key
        row, = json.loads(saved)
        assert row['tag'] == 'synthetic' and row['url'] == URL and row['after'] == 40
        p.reload()
        expect(p.locator('#iris-url')).to_be_enabled()
        assert p.evaluate('key => localStorage.getItem(key)', key) == saved
        # following.mjs deliberately filters non-provider origins on read, including .invalid.
        p.locator('#iris-following-title').click()
        expect(p.locator('#iris-following-tags li')).to_have_count(0)
        expect(p.locator('#iris-following-update')).to_be_disabled()
        s.assert_clean()
        print(viewport, 'pagination and stored follow')


def lesson(h, viewport, base_dist=None):
    api = Flows('lesson')
    model = MEDIAPIPE_MODEL + 'image_embedder/mobilenet_v3_small/float32/1/mobilenet_v3_small.tflite'

    def unavailable(route):
        assert route.request.url == model and route.request.method == 'GET'
        route.fulfill(status=404, headers={'Access-Control-Allow-Origin': '*'}, content_type='text/plain', body='Unavailable')

    with h.scenario('catalog lesson retained across original-name scans', viewport, api=api,
                    mocks={model: unavailable}) as s, start_on_base(h, base_dist) as use_candidate:
        p = s.page
        p.set_default_timeout(6000)
        p.goto(h.base + '/olympus/image-catalog/')
        p.get_by_role('textbox', name='Nome da personagem em Aurora.png').fill('Celeste')
        p.get_by_role('button', name='Ensinar à Íris').click()
        visible_text(p.locator('#image-catalog-analysis-status'), 'Aprendido: Celeste.')
        saved = records(p, '-learning', ['lessons'], 'lessons', s.api.owner)
        correction, = saved.values()
        assert correction['name'] == 'Celeste' and correction['source'] == 'corrected'
        assert [alias['name'] for alias in correction['from']] == ['Aurora']
        use_candidate()
        open_iris(s)
        search(p, 1)
        visible_text(p.locator('#iris-grid .iris-file'), 'Aurora.png')
        p.reload()
        search(p, 1)
        visible_text(p.locator('#iris-grid .iris-file'), 'Aurora.png')
        assert records(p, '-learning', ['lessons'], 'lessons', s.api.owner) == saved
        assert api.scans == [None, None]
        assert not p.evaluate("prefix => Object.keys(localStorage).some(k => k.startsWith(prefix))",
                              STORAGE + '-iris-hints')
        s.assert_clean()
        print(viewport, 'catalog lesson retained, original name unchanged')


def preserves_unattributed_storage(h, viewport):
    with h.scenario('legacy Iris storage stays quarantined', viewport, api=Flows('zip')) as s:
        p = s.page
        p.goto(h.base + '/olympus/iris/')
        legacy_zip = STORAGE + '-iris-zip'
        legacy_follows = STORAGE + '-iris-following-v1'
        p.evaluate("""async ([zip, follows]) => {
            localStorage.setItem(follows, JSON.stringify([{
                tag: 'legacy', url: 'https://danbooru.donmai.us/posts?tags=legacy',
                after: 3, followedAt: 1, items: [],
            }]));
            await new Promise((resolve, reject) => {
                const open = indexedDB.open(zip, 1);
                open.onerror = () => reject(open.error);
                open.onupgradeneeded = () => {
                    const db = open.result;
                    db.createObjectStore('job').put({id: 'unknown-owner', next: 1, total: 1}, 'state');
                    db.createObjectStore('entries').put({blob: new Blob(['legacy-original'])}, 0);
                };
                open.onsuccess = () => { open.result.close(); resolve(); };
            });
        }""", [legacy_zip, legacy_follows])
        open_iris(s)
        expect(p.locator('#iris-resume-panel')).to_be_hidden()
        expect(p.locator('#iris-following-tags li')).to_have_count(0)
        assert p.evaluate('key => JSON.parse(localStorage.getItem(key))[0].tag', legacy_follows) == 'legacy'
        assert p.evaluate("""async name => {
            const db = await new Promise((resolve, reject) => {
                const open = indexedDB.open(name);
                open.onsuccess = () => resolve(open.result);
                open.onerror = () => reject(open.error);
            });
            try {
                const file = await new Promise((resolve, reject) => {
                    const read = db.transaction('entries').objectStore('entries').get(0);
                    read.onsuccess = () => resolve(read.result);
                    read.onerror = () => reject(read.error);
                });
                return file.blob.text();
            } finally { db.close(); }
        }""", legacy_zip) == 'legacy-original'
        assert not s.api.checks and not s.api.files
        s.assert_clean()
        print(viewport, 'legacy ZIP and follows stayed quarantined')


def diagnose_discarded_zip(s, done):
    other = s.context.new_page()
    try:
        other.goto(s.harness.base + '/olympus/iris/')
        discard = other.get_by_role('button', name='Descartar ZIP guardado')
        other.once('dialog', lambda confirmation: confirmation.dismiss())
        discard.press('Enter')
        expect(discard).to_be_visible()
        stores = ['entries', 'job']
        assert records(other, '-zip', stores, 'job', s.api.owner)['state'] == done
        # Losing the plan must leave the checkpoint available for explicit discard.
        other.evaluate("""async name => {
            const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open(name);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            try {
                await new Promise((resolve, reject) => {
                    const tx = db.transaction('job', 'readwrite');
                    tx.oncomplete = resolve;
                    tx.onabort = () => reject(tx.error);
                    tx.objectStore('job').delete('plan');
                });
            } finally { db.close(); }
        }""", iris_storage('zip', s.api.owner))
        unavailable = 'Não foi possível recuperar o lote guardado. Descarte o lote'
        other.locator('#iris-diagnose').click()
        visible_text(other.locator('#iris-diagnosis'), unavailable)
        other.locator('#iris-resume-zip').click()
        visible_text(other.locator('#iris-resume-status'), unavailable)
        assert records(other, '-zip', stores, 'job', s.api.owner) == {'state': done}
        assert len(records(other, '-zip', stores, 'entries', s.api.owner)) == 3
        other.once('dialog', lambda confirmation: confirmation.accept())
        discard.press('Enter')
        expect(other.locator('#iris-resume-panel')).to_be_hidden()
        assert records(other, '-zip', stores, 'job', s.api.owner) == {}
        assert records(other, '-zip', stores, 'entries', s.api.owner) == {}
    finally:
        other.close()
    diagnose = s.page.locator('#iris-diagnose')
    diagnose.press('Enter')
    visible_text(s.page.locator('#iris-diagnosis'), 'O ZIP guardado mudou em outra aba.')
    expect(diagnose).to_be_enabled()


def source_files(api):
    # The third original may be read ahead while the second is still in flight.
    return [item for index, item in enumerate(api.files) if not (index == 2 and item == 3)]


def resume_zip(h, viewport, base_dist=None, *, discard_after_reopen=False, switch_owner=False):
    api = Flows('zip')
    with h.scenario('resume ZIP after interruption', viewport, api=api) as s, start_on_base(h, base_dist) as use_candidate:
        p = open_iris(s)
        recovery = p.locator('#iris-resume-panel')
        expect(recovery).to_be_hidden()
        search(p, 3)
        p.locator('#iris-select').click()
        p.locator('#iris-prefer-pixiv').uncheck()
        save = p.locator('#iris-save-drive')
        pack = p.locator('#iris-pack')
        pack_status = p.locator('#iris-pack-status')
        progress = p.locator('#iris-progress')
        cancel_transfer = p.locator('#iris-pack-cancel')
        expect(save).to_have_text('Salvar na pasta do artista')
        expect(save).to_have_attribute('aria-describedby', 'iris-pack-status')
        expect(pack_status).to_have_attribute('role', 'status')
        expect(pack_status).to_have_attribute('aria-atomic', 'true')
        expect(progress).to_be_hidden()
        expect(cancel_transfer).to_be_hidden()
        expect(pack).to_have_text('Preparar ZIP')
        expect(save).to_be_disabled()
        expect(pack).to_be_disabled()
        p.locator('#iris-rights').check()
        expect(save).to_be_enabled()
        expect(pack).to_be_enabled()
        with p.expect_request(lambda r: r.url == h.base + API + '/iris'
                              and r.post_data_json.get('token') == 'file-2'):
            p.locator('#iris-pack').click()
        visible_text(p.locator('#iris-resume-status'), '1 de 3 arquivos verificados')
        visible_text(pack_status, 'Preparando arquivo 2 de 3…')
        expect(progress).to_be_visible()
        expect(progress).to_have_attribute('aria-label', 'Preparação do ZIP')
        expect(progress).to_have_js_property('value', 1)
        expect(progress).to_have_js_property('max', 3)
        expect(cancel_transfer).to_have_text('Pausar ZIP')
        expect(cancel_transfer).to_be_visible()
        expect(p.locator('#iris-download')).to_be_hidden()
        stores = ['entries', 'job']
        job = records(p, '-zip', stores, 'job', s.api.owner)
        assert job['state']['next'] == 1 and job['plan']['id'] == job['state']['id']
        assert list(records(p, '-zip', stores, 'entries', s.api.owner)) == ['0']
        assert source_files(api) == [1, 2]
        # Pause through the foreground button while the second original is in flight.
        s.expected_failures.append((re.escape(h.base + API + '/iris'), 'net::ERR_ABORTED'))
        try:
            with p.expect_event('requestfailed', predicate=lambda r: r == api.held.route.request):
                cancel_transfer.press('Enter')
        finally:
            api.held.release()
        visible_text(pack_status, 'Preparação pausada.')
        expect(progress).to_be_hidden()
        expect(cancel_transfer).to_be_hidden()
        assert records(p, '-zip', stores, 'job', s.api.owner) == job
        use_candidate()
        if switch_owner:
            api.owner = 'synthetic-actor-b'
            open_iris(s)
            expect(recovery).to_be_hidden()
            assert not records(p, '-zip', stores, 'job', api.owner)
            assert source_files(api) == [1, 2]
            api.owner = IRIS_OWNER
        p.reload()
        visible_text(p.locator('#iris-resume-status'), '1 de 3 arquivos verificados')
        assert records(p, '-zip', stores, 'job', s.api.owner) == job
        resume = p.locator('#iris-resume-zip')
        pause = p.locator('#iris-resume-pause')
        live = p.locator('#iris-resume-live')
        diagnose = p.locator('#iris-diagnose')
        diagnosis = p.locator('#iris-diagnosis')
        discard = p.locator('#iris-discard-zip')
        checkpoint_status = p.locator('#iris-resume-status')
        status_node = checkpoint_status.element_handle()
        resume_node = resume.element_handle()
        expect(recovery).to_have_attribute('aria-labelledby', 'iris-resume-status')
        expect(checkpoint_status).to_have_attribute('role', 'status')
        expect(live).to_have_attribute('aria-live', 'off')
        expect(resume).to_have_text('Retomar ZIP')
        expect(pause).to_be_hidden()
        expect(diagnosis).to_be_hidden()
        expect(diagnose).to_have_attribute('aria-controls', 'iris-diagnosis')
        expect(diagnosis).to_have_attribute('role', 'status')
        diagnose.press('Enter')
        visible_text(diagnosis, '1 original guardado')
        expect(diagnosis).to_contain_text('2 originais ainda aguardam leitura.')
        expect(diagnosis).to_contain_text('Use Retomar ZIP para continuar do ponto salvo.')
        assert records(p, '-zip', stores, 'job', s.api.owner) == job
        assert source_files(api) == [1, 2] and api.checks == 0
        no_horizontal_overflow(p)

        with p.expect_request(lambda r: r.url == h.base + API + '/iris'
                              and r.post_data_json.get('mode') == 'archive-check'):
            resume.press('Enter')
        try:
            visible_text(live, 'Abrindo o ponto salvo…')
            expect(recovery).to_have_attribute('data-running', 'true')
            for action in (resume, diagnose, discard):
                expect(action).to_be_disabled()
            expect(diagnosis).to_be_hidden()
            expect(pause).to_be_visible()
            s.expected_failures.append((re.escape(h.base + API + '/iris'), 'net::ERR_ABORTED'))
            with p.expect_event('requestfailed', predicate=lambda r: r == api.archive_check.route.request):
                pause.press('Enter')
        finally:
            api.archive_check.release()
        visible_text(p.locator('#iris-resume-status'), 'Preparação pausada. O progresso anterior foi preservado.')
        expect(pack_status).to_contain_text('Preparação pausada.')
        expect(pack_status).to_be_hidden()
        expect(progress).to_be_hidden()
        expect(cancel_transfer).to_be_hidden()
        expect(p.locator('#iris-download')).to_be_hidden()
        expect(resume).to_be_focused()
        expect(resume).to_be_enabled()
        expect(pause).to_be_hidden()
        expect(live).to_be_empty()
        assert resume.evaluate('(current, previous) => current === previous', resume_node)
        assert checkpoint_status.evaluate('(current, previous) => current === previous', status_node)
        assert records(p, '-zip', stores, 'job', s.api.owner) == job
        assert source_files(api) == [1, 2] and api.checks == 1

        resume.press('Enter')
        visible_text(pack_status, 'ZIP pronto com 3 arquivos')
        expect(progress).to_be_hidden()
        expect(cancel_transfer).to_be_hidden()
        expect(p.locator('#iris-download')).to_be_focused()
        assert source_files(api) == [1, 2, 2, 3] and api.checks == 2, (api.files, api.checks)
        done = records(p, '-zip', stores, 'job', s.api.owner)['state']
        assert done['done'] and done['next'] == 3 and done['id'] == job['state']['id']
        with p.expect_download() as download:
            p.locator('#iris-download').click()
        with ZipFile(download.value.path()) as archive:
            manifest = json.loads(archive.read('origens.json'))['arquivos']
            assert len(manifest) == 3 and len(archive.namelist()) == 4 and archive.testzip() is None
            for i, entry in enumerate(manifest, 1):
                assert archive.read(entry['arquivo']) == swatch(i)
                assert entry['nome_original'] == entry['arquivo'].split('/')[-1] == f'Sample-{i}.png'
                assert entry['identificacao'] is None
        history = records(p, '-downloads', ['images'], 'images', s.api.owner)
        assert set(history) == {f'history-{i}' for i in (1, 2, 3)}
        assert all(row['favoritedAt'] for row in history.values())
        p.reload()
        expect(resume).to_have_text('Abrir ZIP guardado')
        visible_text(p.locator('#iris-resume-status'), 'ZIP guardado neste navegador. 3 de 3 arquivos verificados.')
        resume.press('Enter')
        visible_text(p.locator('#iris-pack-status'), 'ZIP pronto com 3 arquivos')
        # The identity suite reuses this journey and reads the completed ZIP afterward.
        if discard_after_reopen:
            diagnose_discarded_zip(s, done)
            print(viewport, 'discard from another tab and stale ZIP diagnosis')
        assert source_files(api) == [1, 2, 2, 3] and api.checks == 3
        s.assert_clean()
        print(viewport, 'saved ZIP diagnosis, pause, resume and reopen')


if __name__ == '__main__':
    base_dist = environ.get('RHEA_IRIS_BASE_DIST')
    with sync_playwright() as pw, Harness(pw) as harness:
        for viewport in VIEWPORTS:
            states(harness, viewport)
            omissions(harness, viewport)
            pagination(harness, viewport)
            following_saved(harness, viewport)
            following_capacity(harness, viewport)
            batch_retries(harness, viewport, swatch(1))
            background_transfer(harness, viewport)
            pixiv_curation(harness, viewport, swatch(1))
            media_cards(harness, viewport, swatch(1))
            lesson(harness, viewport, base_dist)
            resume_zip(harness, viewport, base_dist, discard_after_reopen=True, switch_owner=True)
            preserves_unattributed_storage(harness, viewport)
