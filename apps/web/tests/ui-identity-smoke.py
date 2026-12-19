"""Characterize identity transitions, including shared browser state reserved for D5."""
import re
from contextlib import contextmanager
from pathlib import Path
from runpy import run_path
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from support.rhea_harness import API, HEADER, STORAGE, VIEWPORTS, Harness
from support.ui_helpers import Held, visible_text


def smoke(name):
    return SimpleNamespace(**run_path(str(Path(__file__).with_name('ui-' + name + '-smoke.py'))))


iris = smoke('iris')
upload = smoke('upload')
states = smoke('states')
A, B = 'synthetic-account-a', 'synthetic-account-b'
TOKEN = 'A' * 43
FILES = '/files?sort=modifiedTime&direction=desc&sizeSort=false&q=&kind='


def status(account):
    return dict(drive=True, persistentDrive=True, account=account, accountId=account,
                queueOwner='synthetic-actor-b' if account == B else 'synthetic-actor-a',
                persistentSession=bool(account), sessionState='connected' if account else 'absent')


class Workspace:
    def __init__(self, account=A):
        self.reply = status(account)
        self.writes = []
        self.pending = Held()

    @property
    def connected(self):
        return bool(self.reply.get('accountId'))

    def __call__(self, action, route, request):
        account = self.reply.get('accountId')
        header = request.headers.get(HEADER + '-account')
        if request.method == 'GET':
            if action == 'status':
                route.fulfill(json=self.reply)
            elif action == 'files' and account and header == account and request.url.endswith(FILES):
                file = dict(id='item-' + account, name=account + '.txt', mimeType='text/plain', size=5, version='1')
                route.fulfill(json=dict(files=[file], folderId=upload.ROOT['id'], breadcrumbs=[upload.ROOT], page=''))
            elif action in ('operations', 'mcp-grants'):
                return False
            else:
                return 'unhandled'
            return True
        self.writes.append((request.method, action, header))
        if header != A or account != A or urlsplit(request.url).query:
            return 'unhandled'
        if request.method == 'PUT' and action == 'chunk' and request.headers.get(HEADER + '-upload') == 'ticket':
            assert request.post_data_buffer == b'abc' and request.headers['content-range'] == 'bytes 0-2/3'
            return self.pending.hold(route, json=dict(file=dict(id='synthetic-file', name='A.txt',
                                                               size=3, mimeType='text/plain')))
        if request.method != 'POST':
            return 'unhandled'
        if action == 'bootstrap' and request.post_data_json == {}:
            route.fulfill(json=dict(folderId=upload.ROOT['id']))
        elif action == 'reserve' and request.post_data_json == dict(name='A.txt', size=3, mimeType='text/plain', parent=None):
            route.fulfill(json=dict(reservation='reserved'))
        elif action == 'start' and request.headers.get(HEADER + '-reservation') == 'reserved':
            route.fulfill(json=dict(ticket='ticket', chunkSize=262144))
        else:
            return 'unhandled'
        return True

    def check(self):
        assert self.writes == [('POST', 'bootstrap', A), ('POST', 'reserve', A),
                               ('POST', 'start', A), ('PUT', 'chunk', A)], self.writes


def listing(p, account):
    files = p.locator('#explorer-files')
    if account:
        visible_text(p.locator('#drive-status'), 'Conta conectada automaticamente · ' + account)
        visible_text(files, account + '.txt')
        expect(files).not_to_contain_text(B if account == A else A)
    else:
        visible_text(p.locator('#drive-status'), 'Conecte sua conta Google')
        expect(files).not_to_contain_text(A)


def switch(s, account):
    s.api.reply = status(account)
    p = s.page
    if not p.locator('#drive-options').evaluate('el => el.open'):
        p.locator('#drive-options summary').click()
    p.locator('#drive-refresh').click()
    listing(p, account)


def select(p):
    p.locator('#file-input').set_input_files(dict(name='A.txt', mimeType='text/plain', buffer=b'abc'))


def begin(s):
    p = upload.workspace(s)
    listing(p, A)
    with p.expect_request(lambda r: r.url.endswith('/chunk')):
        select(p)
    visible_text(p.locator('.rhea-upload-row'), 'CONFIRMANDO')
    return p


def finish(s):
    with s.page.expect_response(s.harness.base + API + FILES):
        s.api.pending.release()
    s.api.check()


def missing(h, v):
    for case in ('missing', 'null', 'absent'):
        api = Workspace(None)
        if case != 'absent':
            del api.reply['sessionState']
        if case == 'missing':
            del api.reply['accountId']
        with h.scenario('no account ' + case, v, api=api) as s:
            p = upload.workspace(s)
            listing(p, None)
            select(p)
            visible_text(p.locator('.rhea-upload-row'), 'REQUER LOGIN')
            assert not api.writes and not [r for r in s.requests if r['method'] in ('POST', 'PUT')]
            s.assert_clean()


def late(h, v):
    with h.scenario('A finishes after switch to B', v, api=Workspace()) as s:
        p = begin(s)
        switch(s, B)
        rows = p.locator('.rhea-upload-row')
        expect(rows).to_have_count(0)
        finish(s)
        listing(p, B)
        expect(rows).to_have_count(0)
        switch(s, A)
        visible_text(rows, 'SINCRONIZADO')
        s.api.check()
        s.assert_clean()


class SameTab:
    """Reuse the actual R05 journeys without clearing storage between them."""
    def __init__(self, s):
        self.s, self.base = s, s.harness.base

    @contextmanager
    def scenario(self, name, viewport, api, mocks=None):
        s = self.s
        assert s.viewport == viewport
        old = s.api, s.mocks
        s.api, s.mocks = api, mocks or {}
        try:
            yield s
        finally:
            s.api, s.mocks = old


def pending_mcp(s):
    p = s.page
    p.goto(s.harness.base + '/rhea/?mcp_request=' + TOKEN + '#assistente')
    visible_text(p.locator('#mcp-notice'), 'HTTP 503')
    assert TOKEN not in p.url and p.evaluate("sessionStorage.getItem('rhea-mcp-request')") == TOKEN


def change_iris_owner_during_status(s, fixture):
    page = s.page
    page.evaluate("""() => {
        const request = window.fetch;
        window.fetch = async (url, ...options) => {
            if (!String(url).endsWith('/status')) return request(url, ...options);
            window.fetch = request;
            const response = await request(url, ...options);
            const data = await response.json();
            return new Promise(resolve => {
                window.releaseIrisStatus = () => resolve(Response.json(data));
                document.documentElement.dataset.irisStatusHeld = 'true';
            });
        };
        window.dispatchEvent(new Event('focus'));
    }""")
    expect(page.locator('html')).to_have_attribute('data-iris-status-held', 'true')
    fixture.owner = 'synthetic-actor-b'
    with page.expect_navigation(url=s.harness.base + '/rhea/iris/'):
        page.evaluate("""async name => {
            const receiver = new BroadcastChannel(name);
            const sender = new BroadcastChannel(name);
            await new Promise(resolve => {
                receiver.onmessage = resolve;
                sender.postMessage('verified');
            });
            receiver.close();
            sender.close();
            window.releaseIrisStatus();
        }""", STORAGE + '-iris-identity')
    page.wait_for_load_state('networkidle')
    expect(page.locator('#iris-resume-panel')).to_be_hidden()
    expect(page.locator('#iris-following-tags li')).to_have_count(0)
    expect(page.locator('[data-activity-list]')).not_to_contain_text('Download do ZIP solicitado')


def shared_browser_isolation(h, v):
    api = Workspace()
    with h.scenario('Iris identity on a shared browser', v, api=api) as s:
        p = begin(s)
        finish(s)
        rows = p.locator('.rhea-upload-row')
        visible_text(rows, 'SINCRONIZADO')
        iris.lesson(SameTab(s), v)
        # Simulate legacy data already present before the removal of the hint editor.
        hint = STORAGE + '-iris-hints:gallery.invalid/posts'
        p.evaluate("key => localStorage.setItem(key, 'Synthetic')", hint)
        for flow in (iris.pagination, iris.resume_zip):
            flow(SameTab(s), v)
        pending_mcp(s)
        upload.workspace(s)
        listing(p, A)
        visible_text(rows, 'A.txt')
        switch(s, None)
        visible_text(rows, 'A.txt')
        switch(s, B)
        expect(rows).to_have_count(0)
        assert p.evaluate("sessionStorage.getItem('rhea-mcp-request')") == TOKEN
        fixture = iris.Flows('lesson')
        fixture.owner = 'synthetic-actor-b'
        with SameTab(s).scenario('B uses Iris in the same browser', v, fixture):
            iris.open_iris(s)
            expect(p.locator('#iris-resume-panel')).to_be_hidden()
            expect(p.locator('[data-activity-list]')).not_to_contain_text('Download do ZIP solicitado')
            expect(p.locator('#iris-following-tags li')).to_have_count(0)
            assert p.evaluate('key => localStorage.getItem(key)', hint) == 'Synthetic'
            # Change the verified owner while the old document is still open.
            fixture.owner = iris.IRIS_OWNER
            with p.expect_navigation(url=s.harness.base + '/rhea/iris/'):
                p.evaluate("window.dispatchEvent(new Event('focus'))")
            expect(p.locator('#iris-resume-zip')).to_have_text('Abrir ZIP guardado')
            visible_text(p.locator('[data-activity-list]'), 'Download do ZIP solicitado')
            saved = p.evaluate('key => JSON.parse(localStorage.getItem(key))', iris.iris_storage('following-v1'))
            assert saved[0]['tag'] == 'synthetic'
            lesson, = iris.records(p, '-learning', ['lessons'], 'lessons').values()
            assert lesson['name'] == 'Celeste'
            change_iris_owner_during_status(s, fixture)
            # Missing identity cannot reveal a former owner's projection.
            fixture.owner = None
            with p.expect_navigation(url=s.harness.base + '/rhea/iris/'):
                p.evaluate("window.dispatchEvent(new Event('focus'))")
            expect(p.locator('#iris-resume-panel')).to_be_hidden()
            expect(p.locator('#iris-following-tags li')).to_have_count(0)
            expect(p.locator('[data-activity-list]')).not_to_contain_text('Download do ZIP solicitado')
        upload.workspace(s)
        listing(p, B)
        expect(rows).to_have_count(0)
        switch(s, A)
        visible_text(rows, 'A.txt')
        visible_text(rows, 'SINCRONIZADO')
        api.check()
        s.assert_clean()


class Explorer(states.MobileDrive):
    def __init__(self):
        super().__init__('listing')
        self.reply = status(A)

    def listing(self, route, body):
        body['files'] = [dict(id='synthetic-image', name=self.reply['account'] + '.jpg',
                              mimeType='image/jpeg', image=True, size=5, can=dict(move=True), parent=body['folder']['id'])]
        route.fulfill(json=body)
        return True

    def __call__(self, action, route, request):
        if action in ('operations', 'status') and request.method == 'GET':
            return False
        if action != 'mobile-drive' or request.method != 'GET':
            return 'unhandled'
        account = self.reply['account']
        if not account:
            route.fulfill(json=dict(configured=True, connected=False))
            return True
        class Session:
            def fulfill(self, json):
                route.fulfill(json=dict(json, account=account, name=account))
        return super().__call__(action, Session(), request)


def drive(s, path, account):
    s.api.reply = status(account)
    p = s.page
    p.goto(s.harness.base + path)
    if account:
        expect(p.locator('#gd-account')).to_contain_text(account)
        if 'acervo' in path:
            states.open_collection(p)
        visible_text(p.locator('#gd-files'), account + '.jpg')
        expect(p.locator('#gd-files')).not_to_contain_text(B if account == A else A)
    else:
        expect(p.locator('#gd-connect')).to_be_visible()
        expect(p.locator('#gd-app')).to_be_hidden()
        expect(p.locator('#gd-files')).to_be_empty()


class PreviewDrive(Explorer):
    second_photo = False

    def listing(self, route, body):
        body['files'] = [dict(id='photo', name=A + '.jpg', mimeType='image/jpeg', image=True,
                              preview=True, version='1', size=42, parent=body['folder']['id'])]
        route.fulfill(json=body)
        return True

    def __call__(self, action, route, request):
        if action in ('mobile-drive-image', 'mobile-drive-info') and request.method == 'GET':
            ids = parse_qs(urlsplit(request.url).query)['id']
            assert ids == ['photo'] or (self.second_photo and ids == ['second'])
            if action == 'mobile-drive-image':
                from base64 import b64decode
                route.fulfill(content_type='image/png', body=b64decode(
                    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='))
            else:
                route.fulfill(json=dict(owner='Synthetic owner', description='<b>literal</b>'))
            return True
        return super().__call__(action, route, request)


def delay_preview_response(p, endpoint, expired=False):
    # Consume the real fixture response first. Only its delivery ignores cancellation.
    p.evaluate("""([endpoint, expired]) => {
      const original = window.fetch
      window.fetch = async (...args) => {
        if (!String(args[0]).includes(endpoint)) return original(...args)
        window.fetch = original
        window.heldSignal = args[1].signal
        const response = await original(...args)
        const blob = await response.blob()
        return new Promise(resolve => {
          window.finishDelayed = () => resolve(expired ? Response.json({}, {status: 401}) : endpoint.endsWith('-info')
            ? Response.json({owner: 'Stale owner'}) : new Response(blob))
          document.documentElement.dataset.delayed = endpoint
        })
      }
    }""", [endpoint, expired])


def track_images(p):
    p.add_init_script("""
      const make = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
      window.liveImages = new Set()
      window.createdImages = 0
      URL.createObjectURL = blob => {
        const url = make(blob)
        if (blob.type === 'image/png') { window.createdImages++; liveImages.add(url) }
        return url
      }
      URL.revokeObjectURL = url => { liveImages.delete(url); revoke(url) }
    """)


class DetailDrive(PreviewDrive):
    version = '1'
    name = A + '.jpg'
    trash = True
    preview = True
    origins = None
    fault = None

    def __init__(self):
        super().__init__()
        self.calls = []
        self.writes = []

    def listing(self, route, body):
        body['files'] = [dict(id='photo', name=self.name, mimeType='image/jpeg', image=True,
                              preview=self.preview, version=self.version, parent=body['folder']['id'],
                              can=dict(trash=self.trash, rename=True, download=True))]
        if self.second_photo:
            body['files'].append(dict(body['files'][0], id='second', name='second.jpg',
                                      can=dict(trash=False)))
        route.fulfill(json=body)
        return True

    def __call__(self, action, route, request):
        if action == 'mobile-drive-rename' and request.method == 'POST':
            self.writes.append(request.post_data_json)
            route.fulfill(status=409, json=dict(error='Synthetic conflict'))
            return True
        if action in ('mobile-drive-info', 'mobile-drive-image'):
            self.calls.append(action)
            if self.fault and self.fault[0] == action:
                status_code = self.fault[1]
                if status_code == 302:
                    route.fulfill(status=302, headers={'Location': '/synthetic-sign-in'})
                else:
                    route.fulfill(status=status_code, json=dict(error='Synthetic refusal'))
                return True
            if action == 'mobile-drive-info':
                ids = parse_qs(urlsplit(request.url).query)['id']
                assert ids == ['photo'] or (self.second_photo and ids == ['second'])
                owner = 'Second owner' if ids == ['second'] else 'Test owner'
                route.fulfill(json=dict(owner=owner, originLinks=self.origins))
                return True
        return super().__call__(action, route, request)


def detail_case(h, width, path, case):
    api = DetailDrive()
    if case.startswith('switch-'):
        api.second_photo = True
    with h.scenario('detail ' + case + ' ' + path, width, api=api) as s:
        p = s.page
        track_images(p)
        drive(s, path, A)
        l = p.locator
        show = l('#gd-files .gd-name button')
        trash = l('#gd-actions button').filter(has_text='Enviar à lixeira')
        facts = l('#gd-facts')

        def refresh():
            # The mobile bottom sheet can cover the refresh button.
            with p.expect_request('**/mobile-drive?*'):
                l('#gd-refresh').press('Enter')
            expect(l('#gd-files')).not_to_have_attribute('aria-busy', 'true')
            expect(l('#gd-refresh')).to_be_focused()

        def release():
            p.evaluate('finishDelayed()')
            p.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')

        if case == 'origins':
            valid = ['https://example.test/ok', 'http://example.test/two']
            api.origins = [valid[0], 'data:text/plain,test', None, '/relative', 'javascript:void(0)',
                           'https://invalid host/', 'https://user@example.test/', valid[1]]
            show.click()
            visible_text(facts, 'Test owner')
            links = facts.locator('a')
            assert links.evaluate_all('xs => xs.map(a => a.href)') == valid
            for a in links.all():
                expect(a).to_have_attribute('rel', 'noopener noreferrer')
                expect(a).to_have_attribute('target', '_blank')
            api.origins = 'invalid'
            l('#gd-detail-close').click()
            show.click()
            visible_text(facts, 'Test owner')
            expect(facts).not_to_contain_text('Links de origem')
        elif case == 'refresh':
            show.click()
            visible_text(facts, 'Test owner')
            expect(trash).to_be_enabled()
            api.trash = False
            refresh()
            expect(trash).to_be_disabled()
            visible_text(facts, 'Test owner')
            api.name, api.version, api.preview = 'Updated.jpg', '2', False
            refresh()
            expect(l('#gd-detail-name')).to_have_text(api.name)
            expect(l('#gd-preview')).to_be_hidden()
            assert p.evaluate('liveImages.size') == 0
            assert api.calls == ['mobile-drive-image', 'mobile-drive-info']
            l('#gd-actions button').filter(has_text='Renomear').click()
            expect(l('#gd-dialog-field')).to_have_value(api.name)
            l('#gd-dialog-field').fill('New.jpg')
            with p.expect_response('**/mobile-drive-rename'):
                l('#gd-dialog-confirm').click()
            assert len(api.writes) == 1 and api.writes[0]['version'] == '2'
        elif case.startswith(('switch-', 'dispose-')):
            endpoint = 'mobile-drive-' + case.split('-')[1]
            delay_preview_response(p, endpoint, expired=case.endswith('401'))
            show.filter(has_text=A).click()
            expect(l('html')).to_have_attribute('data-delayed', endpoint)
            if case.startswith('switch-'):
                # Use the keyboard even when the mobile sheet covers the row.
                show.filter(has_text='second.jpg').press('Enter')
                expect(l('#gd-detail-name')).to_have_text('second.jpg')
                visible_text(facts, 'Second owner')
                expect(l('#gd-preview img')).to_have_attribute('alt', 'Prévia de second.jpg')
                expect(trash).to_be_disabled()
                expect(l('#gd-detail-name')).to_be_focused()
                assert p.evaluate('liveImages.size') == 1
            else:
                p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:false}))")
                expect(l('#gd-detail')).to_be_hidden()
                expect(facts).to_be_empty()
                expect(l('#gd-actions')).to_be_empty()
                assert p.evaluate('liveImages.size') == 0
            assert p.evaluate('heldSignal.aborted')
            snapshot = """() => [document.querySelector('#gd-detail').outerHTML,
                document.querySelector('#gd-toasts').textContent,
                document.activeElement.id, createdImages, Array.from(liveImages)]"""
            before = p.evaluate(snapshot)
            calls = api.calls.copy()
            release()
            assert p.evaluate(snapshot) == before
            assert api.calls == calls
            expect(l('#gd-consent')).to_be_hidden()
        elif case.startswith('late-'):
            endpoint = 'mobile-drive-' + case.split('-')[1]
            delay_preview_response(p, endpoint, expired=case.endswith('401'))
            show.click()
            expect(l('html')).to_have_attribute('data-delayed', endpoint)
            api.trash = False
            if case.endswith('401'):
                l('#gd-detail-close').click()
                show.click()
                visible_text(facts, 'Test owner')
            else:
                if case.endswith('changed'):
                    api.version = '2'
                refresh()
            release()
            expect(l('#gd-consent')).to_be_hidden()
            expect(l('#gd-detail')).to_be_visible()
            if case.endswith('401'):
                visible_text(facts, 'Test owner')
            else:
                expect(trash).to_be_disabled()
                expect(facts).not_to_contain_text('Stale owner')
                if case.endswith('changed'):
                    assert p.evaluate('liveImages.size') == 0
                else:
                    assert p.evaluate('liveImages.size') == 1
        else:
            target, code = case.split('-')
            api.fault = ('mobile-drive-' + target, int(code))
            if code == '302':
                # Chromium terminates the exact manual redirect without following it.
                url = h.base + API + '/mobile-drive-' + target + '?id=photo'
                s.expected_failures.append((re.escape(url), 'net::ERR_ABORTED'))
            with p.expect_request('**/mobile-drive-' + target + '?*'):
                show.click()
            if code == '503':
                if target == 'image':
                    visible_text(l('#gd-preview'), 'Prévia indisponível.')
                    visible_text(facts, 'Test owner')
                expect(l('#gd-detail')).to_be_visible()
                expect(l('#gd-consent')).to_be_hidden()
            else:
                expect(l('#gd-consent')).to_be_visible()
                expect(l('#gd-detail')).to_be_hidden()
                expect(l('#gd-setup')).to_have_text('A sessão do Drive expirou. Autorize de novo.')
                expect(facts).to_be_empty()
                expect(l('#gd-actions')).to_be_empty()
                assert p.evaluate('liveImages.size') == 0
                if target == 'image':
                    assert api.calls == ['mobile-drive-image']
        if case != 'refresh':
            assert not api.writes
        s.assert_clean()


DETAIL_CASES = ('origins', 'refresh', 'image-401', 'info-401', 'image-302', 'info-302',
                'late-info-same', 'late-info-changed', 'late-image-changed',
                'late-image-401', 'late-info-401', 'image-503', 'info-503',
                'switch-image-ok', 'switch-info-ok', 'switch-image-401', 'switch-info-401',
                'dispose-image-ok', 'dispose-info-ok', 'dispose-image-401', 'dispose-info-401')


def create_after_refresh(h, width):
    class Folders(DetailDrive):
        created = None

        def __call__(self, action, route, request):
            if action == 'mobile-drive-folder' and request.method == 'POST':
                payload = request.post_data_json
                assert payload['account'] == A
                self.created = dict(id='synthetic-created', name=payload['name'], parent=payload['parent'],
                                    version='1', mimeType='application/vnd.google-apps.folder')
                route.fulfill(json=self.created)
                return True
            return super().__call__(action, route, request)

        def listing(self, route, body):
            if not self.created:
                return super().listing(route, body)

            class Reply:
                def fulfill(ignored, json):
                    route.fulfill(json=dict(json, files=[self.created, *json['files']]))

            return super().listing(Reply(), body)

    with h.scenario('late create after refresh', width, api=Folders()) as s:
        p = s.page
        drive(s, '/rhea/gdrive/', A)
        p.evaluate("""() => {
          const original = window.fetch
          window.fetch = async (url, options) => {
            if (!String(url).endsWith('/mobile-drive-folder')) return original(url, options)
            window.fetch = original
            const response = await original(url, options)
            await response.clone().arrayBuffer()
            return new Promise(resolve => {
              window.releaseCreate = () => resolve(response)
              document.documentElement.dataset.createHeld = 'true'
            })
          }
        }""")
        p.locator('#gd-new').click()
        p.locator('#gd-dialog-field').fill('Synthetic folder')
        p.locator('#gd-dialog-confirm').click()
        expect(p.locator('html')).to_have_attribute('data-create-held', 'true')
        p.locator('#gd-refresh').click()
        rows = p.locator('#gd-folders [data-file-id="synthetic-created"]')
        expect(rows).to_have_count(1)
        expect(p.locator('#gd-files')).not_to_have_attribute('aria-busy', 'true')
        p.evaluate('releaseCreate()')
        expect(p.locator('#gd-toasts')).to_contain_text('Pasta “Synthetic folder” criada.')
        expect(rows).to_have_count(1)
        s.assert_clean()


def review_duplicates(h, width, case='confirm'):
    import struct
    import zlib

    def chunk(kind, payload):
        return struct.pack('>I', len(payload)) + kind + payload + struct.pack('>I', zlib.crc32(kind + payload))

    pixels = b''.join(b'\0' + bytes(70 if (x // 3 + y // 3) % 2 else 180 for x in range(32)) for y in range(32))
    bitmap = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 32, 32, 8, 0, 0, 0, 0))
              + chunk(b'IDAT', zlib.compress(pixels)) + chunk(b'IEND', b''))
    folder_type = 'application/vnd.google-apps.folder'

    class Duplicates(Explorer):
        writes = None

        def __init__(self):
            super().__init__()
            self.writes = []
            self.items = {}

        def image(self, id, parent, digest, **extra):
            row = dict(id=id, name=id + '.jpg', parent=parent, mimeType='image/jpeg', image=True, preview=False,
                       md5=digest * 32, size=1000, width=1000, height=1000, version='1', can=dict(trash=True))
            row.update(extra)
            self.items[id] = row
            return row

        def __call__(self, action, route, request):
            query = parse_qs(urlsplit(request.url).query, keep_blank_values=True)
            if action == 'mobile-drive-image':
                assert query['id'][0] in ('visual-copy', 'visual-keeper')
                route.fulfill(body=bitmap, content_type='image/png')
                return True
            if action == 'mobile-drive-trash' and request.method == 'POST':
                payload = request.post_data_json
                self.writes.append(payload)
                assert payload['account'] == A
                row = self.items[payload['fileId']]
                proof = payload.get('duplicate')
                if proof:
                    keeper_id = 'visual-keeper' if row['id'] == 'visual-copy' else 'keeper'
                    assert row['id'] in ('copy-a', 'copy-b', 'visual-copy')
                    index = len(self.writes)
                    assert payload['version'] == '1'
                    assert proof == dict(rootId='library', parent='art', keeperId=keeper_id,
                                         keeperVersion=str(index), keeperParent='portfolio')
                    receipt = dict(row, trashed=True, version='2')
                    if case == 'bad-receipt' and index == 1:
                        receipt['id'] = 'different-file'
                    route.fulfill(json=dict(file=receipt, keeper=dict(self.items[keeper_id], version=str(index + 1))))
                else:
                    assert payload['trashed'] is False and payload['version'] == '2'
                    route.fulfill(json=dict(row, trashed=False, version='3'))
                return True
            folder = query.get('folder', [''])[0]
            if action != 'mobile-drive' or folder not in ('library', 'art', 'portfolio'):
                return super().__call__(action, route, request)
            name = 'Portfolio' if folder == 'portfolio' else 'Illusts'
            if folder == 'library':
                files = [dict(id='collection', name='Shaft', mimeType=folder_type, parent=folder),
                         dict(id='portfolio', name='Portfolio', mimeType=folder_type, parent=folder)]
            elif folder == 'art':
                files = [dict(id='base', name=self.reply['account'] + '.jpg', mimeType='image/jpeg',
                              parent=folder, image=True),
                         self.image('copy-a', folder, 'a', name='<b>literal</b>.jpg'),
                         self.image('copy-b', folder, 'a'),
                         self.image('blocked-copy', folder, 'b', can=dict(trash=False)),
                         self.image('visual-copy', folder, 'c', preview=True)]
            else:
                files = [self.image('keeper', folder, 'a'), self.image('blocked-keeper', folder, 'b'),
                         self.image('visual-keeper', folder, 'd', width=2000, height=2000, preview=True)]
            route.fulfill(json=dict(account=self.reply['account'], connected=True, configured=True, files=files,
                                    folder=dict(id=folder, name=name), next=''))
            return True

    api = Duplicates()
    with h.scenario('review duplicates ' + case, width, api=api) as s:
        p = s.page
        if case == 'deep-link':
            p.goto(h.base + '/rhea/gdrive/?acao=duplicatas#gd-illustration-duplicates')
            expect(p).to_have_url(re.compile(r'/rhea/iris/acervo/?#gd-illustration-duplicates$'))
        else:
            drive(s, '/rhea/iris/acervo/', A)
        button = p.locator('#gd-illustration-duplicates')
        cancel = p.locator('#gd-recognize-stop')
        dialog = p.locator('#gd-dialog')
        status = p.locator('#gd-recog-status')
        confirm = p.locator('#gd-dialog-confirm')

        def hold(fragment):
            p.evaluate("""fragment => {
              const original = window.fetch
              window.fetch = async (url, options) => {
                if (!String(url).includes(fragment)) return original(url, options)
                window.fetch = original
                const response = await original(url, options)
                await response.clone().arrayBuffer()
                return new Promise(resolve => {
                  window.releaseDuplicates = () => resolve(response)
                  document.documentElement.dataset.duplicatesHeld = fragment
                })
              }
            }""", fragment)

        def change_account():
            api.reply = dict(api.reply, account=B)
            p.locator('#gd-retry').dispatch_event('click')
            expect(p.locator('#gd-account')).to_have_text(B)

        if case == 'cancel-scan':
            hold('search=Illusts')
        if case != 'deep-link':
            button.click()
        if case == 'cancel-scan':
            expect(p.locator('html')).to_have_attribute('data-duplicates-held', 'search=Illusts')
            cancel.click()
            p.evaluate('releaseDuplicates()')
            expect(status).to_have_text('Comparação interrompida. 0 cópias enviadas à lixeira.')
            expect(dialog).to_be_hidden()
            assert not api.writes
        else:
            expect(dialog.get_by_role('heading')).to_have_text('Duplicatas em Illusts')
            exact = dialog.get_by_role('checkbox', name='Selecionar cópias do grupo de keeper.jpg', exact=True)
            visual = dialog.get_by_role('checkbox', name='Selecionar cópias do grupo de visual-keeper.jpg')
            blocked = dialog.get_by_role('checkbox', name='Selecionar cópias do grupo de blocked-keeper.jpg')
            expect(exact).to_be_checked()
            expect(visual).not_to_be_checked()
            expect(blocked).to_be_disabled()
            expect(blocked).not_to_be_checked()
            expect(dialog.locator('b')).to_have_count(0)
            expect(dialog.get_by_role('link', name='<b>literal</b>.jpg')).to_have_attribute('rel', 'noopener noreferrer')
            assert not api.writes
            if case in ('cancel-dialog', 'deep-link'):
                p.locator('#gd-dialog-cancel').click()
            elif case == 'visual':
                exact.uncheck()
                visual.check()
                confirm.click()
                expect(status).to_have_text('1 cópias enviadas à lixeira.')
                assert [write['fileId'] for write in api.writes] == ['visual-copy']
            elif case == 'lock-scope':
                p.evaluate("""() => {
                  void navigator.locks.request('rhea-illusts-library', () => new Promise(resolve => {
                    window.releaseDupLock = resolve
                    document.documentElement.dataset.dupLock = 'held'
                  }))
                }""")
                expect(p.locator('html')).to_have_attribute('data-dup-lock', 'held')
                confirm.click()
                expect(cancel).to_be_visible()
                change_account()
                p.evaluate('releaseDupLock()')
                expect(status).to_contain_text('A conta ou o acervo mudou')
                assert not api.writes
            elif case == 'cancel-write':
                hold('mobile-drive-trash')
                confirm.click()
                expect(p.locator('html')).to_have_attribute('data-duplicates-held', 'mobile-drive-trash')
                cancel.click()
                p.evaluate('releaseDuplicates()')
                expect(status).to_have_text('Comparação interrompida. 1 cópias enviadas à lixeira.')
                assert [write['fileId'] for write in api.writes] == ['copy-a']
            else:
                confirm.click()
                if case == 'bad-receipt':
                    expect(status).to_contain_text('O Drive não confirmou a preservação')
                    expect(status).to_contain_text('0 cópias enviadas à lixeira.')
                    assert [write['fileId'] for write in api.writes] == ['copy-a']
                else:
                    expect(status).to_have_text('2 cópias enviadas à lixeira.')
                    undo = p.locator('#gd-toasts').get_by_role('button', name='Desfazer')
                    if case in ('undo-scope', 'undo-same-account'):
                        expect(button).to_be_enabled()
                        if case == 'undo-scope':
                            change_account()
                        else:
                            api.reply = dict(api.reply, account=None)
                            p.locator('#gd-retry').dispatch_event('click')
                            expect(p.locator('#gd-consent')).to_be_visible()
                            api.reply = dict(api.reply, account=A)
                            p.locator('#gd-retry').dispatch_event('click')
                            expect(p.locator('#gd-consent')).to_be_hidden()
                            expect(p.locator('#gd-account')).to_have_text(A)
                            expect(p.locator('#gd-folders')).to_contain_text('Portfolio')
                            expect(p.locator('#gd-files')).not_to_have_attribute('aria-busy', 'true')
                        undo.press('Enter')
                        expect(p.locator('#gd-toasts')).to_contain_text('A conta ou o acervo mudou')
                        assert [write['fileId'] for write in api.writes] == ['copy-a', 'copy-b']
                    else:
                        with p.expect_response(lambda response: response.url.endswith('/mobile-drive-trash')
                                               and response.request.post_data_json.get('fileId') == 'copy-b'
                                               and response.request.post_data_json.get('trashed') is False):
                            undo.press('Enter')
                        expect(undo).to_have_count(0)
                        assert [(write['fileId'], write.get('trashed')) for write in api.writes] == [
                            ('copy-a', None), ('copy-b', None), ('copy-a', False), ('copy-b', False)]
        expect(dialog).to_be_hidden()
        expect(cancel).to_be_hidden()
        expect(button).to_be_enabled()
        if case in ('cancel-scan', 'cancel-dialog', 'deep-link'):
            assert not api.writes
        if case == 'cancel-write':
            receipts = p.evaluate("""([database, account]) => new Promise((resolve, reject) => {
              const open = indexedDB.open(database, 1)
              open.onerror = () => reject(open.error)
              open.onsuccess = () => {
                const request = open.result.transaction('journal').objectStore('journal').get(['drive', account])
                request.onsuccess = () => { open.result.close(); resolve(request.result.actions[0].receipts) }
                request.onerror = () => reject(request.error)
              }
            })""", [STORAGE + '-activity', A])
            assert [(r['key'], r['from'], r['to'], r['result']) for r in receipts] == [
                ('copy-a', 'Illusts/Shaft/Illusts', 'Lixeira', 'confirmed')]
        s.assert_clean()


def arrange_artists(h, width, case='confirm'):
    class Artists(DetailDrive):
        lookup_count = 0

        def listing(self, route, body):
            folder = body['folder']['id']
            body['files'] = [
                dict(id='base', name=A + '.jpg', mimeType='image/jpeg', image=True, parent=folder),
                *[dict(id=f'work-{i}', name=f'<b>synthetic</b> 12345_p{i}.jpg',
                       mimeType='image/jpeg', image=True, version='1', parent=folder)
                  for i in range(21 if case.startswith('cancel-apply') else 1)]
            ]
            route.fulfill(json=body)
            return True

        def __call__(self, action, route, request):
            if action == 'mobile-drive-pixiv':
                self.lookup_count += 1
                query = parse_qs(urlsplit(request.url).query)
                assert query['work'] == ['12345']
                assert query['wanted'] == ['12345']
                authors = [] if case == 'empty' else [dict(work='12345', artist='76543', name='Synthetic artist')]
                route.fulfill(json=dict(authors=authors))
                return True
            if action == 'mobile-drive-organize':
                payload = request.post_data_json
                assert payload['account'] == A and payload['folder'] == 'art'
                for item in payload['items']:
                    i = item['id'].split('-')[-1]
                    assert item == dict(id=f'work-{i}', version='1', name=f'<b>synthetic</b> 12345_p{i}.jpg',
                                        destination='Synthetic artist (76543)', destinationParent='art')
                self.writes.append(payload)
                if case == 'cancel-apply-error':
                    route.fulfill(status=503, json=dict(error='Synthetic movement failure'))
                    return True
                route.fulfill(json=dict(changes=[dict(id=item['id'], state='moved', destinationId='synthetic-artist')
                                                 for item in payload['items']]))
                return True
            return super().__call__(action, route, request)

    api = Artists()
    with h.scenario('arrange artists ' + case, width, api=api) as s:
        p = s.page
        drive(s, '/rhea/iris/acervo/', A)
        organize = p.locator('#gd-artists')
        cancel = p.locator('#gd-recognize-stop')
        dialog = p.locator('#gd-dialog')
        status = p.locator('#gd-recog-status')
        confirm = p.locator('#gd-dialog-confirm')
        count = 21 if case.startswith('cancel-apply') else 1

        def hold(endpoint):
            p.evaluate("""endpoint => {
              const original = window.fetch
              window.fetch = async (url, options) => {
                if (!String(url).includes('/mobile-drive-' + endpoint)) return original(url, options)
                window.fetch = original
                const response = await original(url, options)
                await response.clone().arrayBuffer()
                return new Promise(resolve => {
                  window.releaseArtist = () => resolve(response)
                  document.documentElement.dataset.artistHeld = endpoint
                })
              }
            }""", endpoint)

        if case == 'cancel-plan':
            hold('pixiv')
        organize.click()
        if case == 'cancel-plan':
            expect(p.locator('html')).to_have_attribute('data-artist-held', 'pixiv')
            cancel.click()
            p.evaluate('releaseArtist()')
            expect(status).to_have_text('Consulta cancelada.')
            expect(dialog).to_be_hidden()
            assert api.writes == []
        elif case == 'empty':
            expect(dialog.get_by_role('heading')).to_have_text('Organizar por artista')
            expect(dialog.locator('.gd-plan li')).to_have_count(0)
            expect(dialog.locator('#gd-dialog-body')).to_contain_text('1 · Obra indisponível no Pixiv')
            confirm.click()
            assert api.writes == []
        else:
            expect(dialog.get_by_role('heading')).to_have_text(f'Mover {count} mídias para pastas de artistas?')
            expect(dialog.locator('.gd-plan li')).to_have_count(count)
            expect(dialog.locator('.gd-plan li').first).to_have_text(
                '<b>synthetic</b> 12345_p0.jpg → Illusts/Shaft/Illusts/Synthetic artist (76543)')
            expect(dialog.locator('b')).to_have_count(0)
            assert api.writes == []
            if case == 'stale':
                p.locator('#gd-trail button').filter(has_text='Shaft').dispatch_event('click')
                confirm.click()
                expect(status).to_have_text('A pasta ou a conta mudou. Gere uma nova prévia.')
                assert api.writes == []
            elif case.startswith('cancel-apply'):
                hold('organize')
                confirm.click()
                expect(p.locator('html')).to_have_attribute('data-artist-held', 'organize')
                assert [len(row['items']) for row in api.writes] == [20]
                cancel.click()
                expect(status).to_have_text('Cancelando após o lote em andamento…')
                p.evaluate('releaseArtist()')
                expect(status).to_have_text('Synthetic movement failure' if case == 'cancel-apply-error'
                                            else 'Movimentação cancelada. 20 movidas.')
                assert [len(row['items']) for row in api.writes] == [20]
            else:
                p.locator('#gd-dialog-cancel').click()
                expect(dialog).to_be_hidden()
                assert api.writes == []
                organize.click()
                expect(dialog).to_be_visible()
                assert api.writes == []
                confirm.click()
                expect(status).to_have_text('1 movidas.')
                assert [len(row['items']) for row in api.writes] == [1]
                assert api.lookup_count == 1
        expect(cancel).to_be_hidden()
        if case != 'stale':
            expect(organize).to_be_enabled()
        if api.writes and case != 'cancel-apply-error':
            receipts = p.evaluate("""([database, account]) => new Promise((resolve, reject) => {
              const open = indexedDB.open(database, 1)
              open.onerror = () => reject(open.error)
              open.onsuccess = () => {
                const request = open.result.transaction('journal').objectStore('journal').get(['drive', account])
                request.onsuccess = () => {
                  const actions = request.result.actions
                  open.result.close()
                  resolve(actions)
                }
                request.onerror = () => reject(request.error)
              }
            })""", [STORAGE + '-activity', A])
            assert len(receipts) == 1 and receipts[0]['type'] == 'organize'
            assert len(receipts[0]['receipts']) == len(api.writes[0]['items'])
            assert all(r['result'] == 'confirmed' and r['toId'] == 'synthetic-artist' for r in receipts[0]['receipts'])
        s.assert_clean()


def model_controls(h, width, extended=True):
    fake_tagger = """export async function createTagger(model) {
      const name = await model.text()
      if (name === 'invalid') throw new Error('Synthetic invalid model')
      if (sessionStorage.getItem('hold-model-restore') === name) {
        sessionStorage.removeItem('hold-model-restore')
        await new Promise(resolve => {
          window.releaseModelRestore = resolve
          document.documentElement.dataset.modelHeld = name
        })
      }
      return {
        async release() { document.documentElement.dataset.modelReleased = name },
        async analyzeViews() {
          return new Promise(resolve => {
            window.releaseModelInference = () => resolve([])
            document.documentElement.dataset.modelInUse = name
          })
        }
      }
    }"""
    with h.scenario('local model controls', width, api=DetailDrive()) as s:
        p = s.page
        p.route('**/image-catalog-tagger.*.js', lambda route: route.fulfill(
            content_type='text/javascript', body=fake_tagger))

        def open_model():
            drive(s, '/rhea/iris/acervo/', A)
            p.locator('.gd-recog-options summary').click()

        def pick(id, value):
            name, mime = ('synthetic.onnx', 'application/octet-stream') if id == 'model' else ('tags.csv', 'text/csv')
            p.locator('#gd-' + id).set_input_files(dict(name=name, mimeType=mime, buffer=value.encode()))

        def saved_pair():
            return p.evaluate("""async name => {
                const database = await new Promise((resolve, reject) => {
                  const open = indexedDB.open(name, 1)
                  open.onsuccess = () => resolve(open.result)
                  open.onerror = () => reject(open.error)
                })
                try {
                  const store = database.transaction('models').objectStore('models')
                  const values = await Promise.all(['model', 'tags'].map(key => new Promise((resolve, reject) => {
                    const request = store.get(key)
                    request.onsuccess = () => resolve(request.result)
                    request.onerror = () => reject(request.error)
                  })))
                  return Promise.all(values.map(value => value?.text() ?? null))
                } finally { database.close() }
            }""", STORAGE + '-gdrive')

        def deny(operation):
            p.evaluate("""operation => {
              const previous = IDBObjectStore.prototype[operation]
              IDBObjectStore.prototype[operation] = function(...args) {
                if (this.name === 'models' && args.at(-1) === 'tags') throw new DOMException('Synthetic storage refusal')
                return previous.apply(this, args)
              }
              window.restoreModelStorage = () => { IDBObjectStore.prototype[operation] = previous }
            }""", operation)

        open_model()
        note = p.locator('#gd-model-note')
        forget = p.locator('#gd-model-forget')
        expect(note).to_contain_text('Opcional. Sem o modelo')
        expect(forget).to_be_hidden()
        assert not any('image-catalog-tagger' in call['url'] for call in s.requests)
        pick('model', 'initial')
        expect(note).to_have_text('Escolha o modelo e o CSV da mesma versão.')
        pick('tags', 'initial tags')
        expect(note).to_have_text('Modelo pronto e guardado neste navegador.')
        assert saved_pair() == ['initial', 'initial tags']
        expect(forget).to_be_visible()

        if extended:
            p.evaluate("sessionStorage.setItem('hold-model-restore', 'initial')")
            open_model()
            expect(p.locator('html')).to_have_attribute('data-model-held', 'initial')
            pick('model', 'latest')
            pick('tags', 'latest tags')
            expect(note).to_have_text('Modelo pronto e guardado neste navegador.')
            p.evaluate("releaseModelRestore()")
            expect(p.locator('html')).to_have_attribute('data-model-released', 'initial')
            expect(note).to_have_text('Modelo pronto e guardado neste navegador.')
            assert saved_pair() == ['latest', 'latest tags']

            p.locator('#gd-recognize').click()
            expect(p.locator('html')).to_have_attribute('data-model-in-use', 'latest')
            pick('model', 'invalid')
            expect(note).to_have_text('Synthetic invalid model')
            assert saved_pair() == ['latest', 'latest tags']
            deny('put')
            pick('model', 'tab only')
            expect(note).to_have_text('Modelo pronto nesta aba. Não foi possível salvá-lo neste navegador.')
            assert saved_pair() == ['latest', 'latest tags']
            expect(p.locator('html')).not_to_have_attribute('data-model-released', 'latest')
            p.evaluate('releaseModelInference()')
            expect(p.locator('html')).to_have_attribute('data-model-released', 'latest')
            expect(p.locator('#gd-recog-status')).to_have_text('1 imagem analisada.')
            p.evaluate('restoreModelStorage()')

        open_model()
        expect(note).to_have_text('Modelo local pronto (guardado neste navegador).')
        if extended:
            deny('delete')
            forget.press('Enter')
            expect(note).to_have_text('Não foi possível esquecer o modelo salvo. Tente novamente.')
            expect(forget).to_be_visible()
            assert saved_pair() == ['latest', 'latest tags']
            p.evaluate('restoreModelStorage()')
        forget.press('Enter')
        expect(note).to_have_text('Modelo esquecido neste navegador.')
        expect(forget).to_be_hidden()
        assert saved_pair() == [None, None]
        if extended:
            expect(p.locator('#gd-model')).to_be_focused()
            expect(p.locator('#gd-model')).to_have_value('')
            expect(p.locator('#gd-tags')).to_have_value('')
        open_model()
        expect(note).to_contain_text('Opcional. Sem o modelo')
        expect(forget).to_be_hidden()
        s.assert_clean()


def character_references(h, width, race=False):
    class References(DetailDrive):
        def __call__(self, action, route, request):
            if action == 'mobile-drive-characters':
                query = parse_qs(urlsplit(request.url).query)
                assert query['mode'] == ['name']
                term = query['q'][0]
                if term == 'Error':
                    route.fulfill(status=503, json=dict(error='Synthetic lookup error'))
                else:
                    matches = [] if term == 'Empty' else [
                        dict(provider='mal', id=index+1, title=term + f' {index+1}',
                             context='<b>literal</b>', reference=index != 1)
                        for index in range(9)
                    ]
                    route.fulfill(json=dict(matches=matches))
                return True
            if action == 'mobile-drive-reference':
                route.fulfill(status=503, json=dict(error='Synthetic image unavailable'))
                return True
            return super().__call__(action, route, request)

    with h.scenario('character references', width, api=References()) as s:
        p = s.page
        drive(s, '/rhea/iris/acervo/', A)
        p.locator('.gd-recog-options summary').click()
        field = p.locator('#gd-character')
        found = p.locator('#gd-candidates')
        find = p.locator('#gd-character-find')

        def search(text):
            field.fill(text)
            field.press('Enter')

        def hold(endpoint):
            p.evaluate("""endpoint => {
              delete document.documentElement.dataset.referenceHeld
              const original = window.fetch
              window.fetch = async (url, options) => {
                if (!String(url).includes(endpoint)) return original(url, options)
                window.fetch = original
                window.referenceSignal = options.signal
                const response = await original(url, options)
                const bytes = await response.arrayBuffer()
                return new Promise(resolve => {
                  window.releaseReference = () => resolve(new Response(bytes, {status: response.status}))
                  document.documentElement.dataset.referenceHeld = endpoint
                })
              }
            }""", endpoint)

        def release():
            p.evaluate("() => { releaseReference(); return new Promise(resolve => setTimeout(resolve, 0)); }")

        if race:
            hold('mobile-drive-characters')
            search('Old')
            expect(p.locator('html')).to_have_attribute('data-reference-held', 'mobile-drive-characters')
            expect(found).to_have_text('Consultando fontes públicas…')
            search('Newest')
            expect(found.get_by_role('button').first).to_have_text('Newest 1 · <b>literal</b>')
            release()
            expect(found.get_by_role('button').first).to_have_text('Newest 1 · <b>literal</b>', timeout=500)
            assert p.evaluate('referenceSignal?.aborted') is True
            hold('mobile-drive-reference')
            found.get_by_role('button').first.click()
            expect(p.locator('html')).to_have_attribute('data-reference-held', 'mobile-drive-reference')
            p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted: false}))")
            release()
            expect(found).to_be_empty()
            expect(p.locator('#gd-recog-status')).not_to_contain_text('Synthetic image unavailable')
            assert p.evaluate('referenceSignal?.aborted') is True
        else:
            field.fill('Trial')
            find.click()
            buttons = found.get_by_role('button')
            expect(buttons).to_have_count(8)
            expect(buttons.first).to_have_text('Trial 1 · <b>literal</b>')
            expect(found.locator('b')).to_have_count(0)
            expect(buttons.first).to_have_attribute('aria-pressed', 'false')
            expect(buttons.first).to_have_attribute('title', 'Usar como referência visual')
            expect(buttons.nth(1)).to_be_disabled()
            expect(buttons.nth(1)).to_have_attribute('title', 'Sem imagem de referência pública')
            buttons.first.press('Enter')
            expect(p.locator('#gd-recog-status')).to_have_text('Synthetic image unavailable')
            expect(buttons.first).to_be_focused()
            search('Empty')
            expect(found).to_have_text('Nenhuma referência encontrada.')
            search('Error')
            expect(found).to_have_text('Synthetic lookup error')
        assert not any('image-catalog-embedding' in call['url'] for call in s.requests)
        s.assert_clean()


def recognition_insight(h, width, path):
    class RecognitionDrive(DetailDrive):
        second_photo = True

        def listing(self, route, body):
            class Reply:
                def fulfill(self, json):
                    json['files'][1]['name'] = 'Synthetic 123456789_p0.jpg'
                    route.fulfill(json=json)
            return super().listing(Reply(), body)

    with h.scenario('recognition results ' + path, width, api=RecognitionDrive()) as s:
        p = s.page
        drive(s, path, A)
        insight = p.locator('#gd-insight')
        files = p.locator('#gd-files .gd-name button')
        main = files.filter(has_text=A + '.jpg')
        other = files.filter(has_text='Synthetic 123456789_p0.jpg')
        main.click()
        expect(p.locator('#gd-facts')).to_contain_text('Test owner')
        expect(insight).to_be_hidden()
        expect(insight).to_be_empty()
        if 'acervo' in path:
            p.get_by_role('button', name='Reconhecer esta imagem').click()
            expect(insight.get_by_role('heading')).to_have_text('O que a RHEA reconheceu')
            expect(insight).to_contain_text('Impressão visual calculada no navegador.')
        other.press('Enter')
        expect(p.locator('#gd-detail-name')).to_have_text('Synthetic 123456789_p0.jpg')
        expect(p.locator('#gd-facts')).to_contain_text('Second owner')
        expect(insight).not_to_contain_text('Impressão visual calculada no navegador.')
        if 'acervo' in path:
            expect(insight.get_by_role('heading')).to_be_visible()
            expect(insight.locator('ul li')).to_have_count(0)
        else:
            expect(insight).to_be_hidden()
            expect(insight).to_be_empty()
        p.locator('#gd-detail-close').click()
        expect(insight).to_be_hidden()
        expect(insight).to_be_empty()
        assert s.api.writes == []
        s.assert_clean()


def notice_timers(h, width, path):
    class Downloads(DetailDrive):
        def __call__(self, action, route, request):
            if action == 'mobile-drive-download':
                route.fulfill(status=503, json=dict(error='Synthetic download error'))
                return True
            if action == 'mobile-drive-star':
                route.fulfill(json=dict(id='photo', starred=True))
                return True
            return super().__call__(action, route, request)

    with h.scenario('notification timers ' + path, width, api=Downloads()) as s:
        p = s.page
        drive(s, path, A)
        p.locator('#gd-files .gd-name button').dispatch_event("click")
        p.clock.install(time=1700000000)
        p.clock.pause_at(1700000001)
        p.evaluate("""() => {
            const schedule = window.setTimeout, cancel = window.clearTimeout
            window.pendingNotices = new Map()
            window.setTimeout = (fn, ms, ...args) => {
                const id = schedule(() => { pendingNotices.delete(id); fn(...args) }, ms)
                if ([3000, 8000, 10000].includes(ms)) pendingNotices.set(id, ms)
                return id
            }
            window.clearTimeout = id => { pendingNotices.delete(id); cancel(id) }
        }""")
        download = p.locator('#gd-actions button').filter(has_text='Baixar')
        texts = p.locator('#gd-toasts .gd-toast span')
        pair = ['Preparando “' + A + '.jpg”…', 'Synthetic download error']
        download.dispatch_event("click")
        expect(texts).to_have_text(pair)
        p.locator('#gd-actions button').filter(has_text='Adicionar aos favoritos').dispatch_event("click")
        expect(texts).to_have_text(pair + ['Adicionado aos favoritos.'])
        undo = p.locator('#gd-toasts button')
        undo.focus()
        p.clock.fast_forward(3200)
        expect(texts).to_have_text(pair[1:] + ['Adicionado aos favoritos.'])
        expect(undo).to_be_focused()
        p.clock.fast_forward(5100)
        expect(texts).to_have_text(pair[1:])
        p.clock.fast_forward(2000)
        expect(texts).to_have_count(0)
        download.dispatch_event("click")
        expect(texts).to_have_text(pair)
        assert p.evaluate('Array.from(pendingNotices.values())') == [3000, 10000]
        p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:false}))")
        assert p.evaluate('pendingNotices.size') == 0
        expect(p.locator('#gd-toasts')).to_be_empty()
        s.assert_clean()


def superseded_drive_session(h, width, path):
    class Changing(DetailDrive):
        def __call__(self, action, route, request):
            if action == 'mobile-drive-star':
                payload = request.post_data_json
                self.writes.append(payload)
                route.fulfill(json=dict(id='photo', starred=True))
                return True
            return super().__call__(action, route, request)

    api = Changing()
    with h.scenario('superseded Drive session ' + path, width, api=api) as s:
        p = s.page
        drive(s, path, A)
        retry = p.locator('#gd-retry')
        p.evaluate("""() => {
          const original = window.fetch
          window.testSessions = []
          document.addEventListener('rhea:activity-account', event => testSessions.push(event.detail.account))
          window.fetch = async (url, options) => {
            const query = new URL(url, location.href).searchParams
            if (query.get('list') !== '' || query.get('folder') !== 'root') return original(url, options)
            window.fetch = original
            const response = await original(url, options)
            // Replay the buffered fixture independently of the fetch signal.
            const bytes = await response.arrayBuffer()
            return new Promise(resolve => {
              window.releaseSession = () => resolve(new Response(bytes, {status: response.status, headers: response.headers}))
              document.documentElement.dataset.sessionHeld = 'true'
            })
          }
        }""")
        retry.dispatch_event('click')
        expect(p.locator('html')).to_have_attribute('data-session-held', 'true')
        api.reply = status(B)
        api.name = B + '.jpg'
        retry.dispatch_event('click')
        expect(p.locator('#gd-account')).to_have_text(B)
        if 'acervo' in path:
            states.open_collection(p)
        expect(p.locator('#gd-files')).to_contain_text(B + '.jpg')
        p.evaluate("""async () => {
          releaseSession()
          await new Promise(resolve => setTimeout(resolve, 100))
        }""")
        expect(p.locator('#gd-account')).to_have_text(B)
        assert p.evaluate('testSessions') == [B]
        p.locator('#gd-files .gd-name button').click()
        expect(p.locator('#gd-facts')).to_contain_text('Test owner')
        p.locator('#gd-actions button').filter(has_text='Adicionar aos favoritos').click()
        expect(p.locator('#gd-toasts')).to_contain_text('Adicionado aos favoritos.')
        expect(p.locator('#gd-facts')).to_contain_text('Test owner')
        assert api.writes == [dict(fileId='photo', starred=True, account=B)]
        s.assert_clean()


def acervo_recognition_scope(h, width, case):
    api = DetailDrive()
    with h.scenario('acervo recognition scope ' + case, width, api=api) as s:
        p = s.page
        drive(s, '/rhea/iris/acervo/', A)
        run = p.locator('#gd-recognize')
        lens = p.locator('#gd-lens')
        status_line = p.locator('#gd-recog-status')

        if case == 'job':
            delay_preview_response(p, '/mobile-drive-image')
            run.click()
            expect(p.locator('html')).to_have_attribute('data-delayed', '/mobile-drive-image')
            expect(p.locator('#gd-recognize-stop')).to_be_visible()
        else:
            run.click()
            expect(lens).to_be_visible()
            p.locator('[data-lens="similar"]').click()
            expect(p.locator('[data-lens="similar"]')).to_have_attribute('aria-pressed', 'true')
            expect(p.locator('#gd-files')).to_contain_text('Nenhum arquivo corresponde ao destaque escolhido.')

        api.reply = status(B)
        api.name = B + '.jpg'
        p.locator('#gd-retry').dispatch_event('click')
        expect(p.locator('#gd-account')).to_have_text(B)
        if case == 'job':
            expect(status_line).to_have_text('A conta ou o acervo mudou. Execute a operação novamente.')
            assert p.evaluate('heldSignal.aborted') is True
        states.open_collection(p)
        if case == 'job':
            p.evaluate('finishDelayed()')
            # The shared job lock is released only after the old recognition settles.
            expect(run).to_be_enabled()
            expect(status_line).to_have_text('A conta ou o acervo mudou. Execute a operação novamente.')
            expect(p.locator('#gd-recognize-stop')).to_be_hidden()
        visible_text(p.locator('#gd-files'), B + '.jpg')
        expect(lens).to_be_hidden()
        expect(p.locator('[data-lens=""]')).to_have_attribute('aria-pressed', 'true')
        expect(p.locator('[data-lens="similar"]')).to_have_attribute('aria-pressed', 'false')
        if case == 'job':
            p.locator('#gd-files .gd-name button').click()
            expect(p.locator('#gd-facts')).to_contain_text('Test owner')
            expect(p.locator('#gd-insight')).to_be_hidden()
        s.assert_clean()


def write_session(h, width, path, case):
    class Renames(DetailDrive):
        def __call__(self, action, route, request):
            if action == 'mobile-drive-rename':
                body = request.post_data_json
                self.writes.append(body)
                self.name = body['name']
                self.version = str(len(self.writes) + 1)
                route.fulfill(json=dict(id='photo', name=self.name, version=self.version,
                                        parent=body['folder'], image=True, preview=True,
                                        mimeType='image/jpeg', can=dict(rename=True, trash=True)))
                return True
            return super().__call__(action, route, request)

    api = Renames()
    with h.scenario('Drive writes ' + case + ' ' + path, width, api=api) as s:
        p = s.page
        drive(s, path, A)
        p.locator('#gd-files .gd-name button').click()
        expect(p.locator('#gd-facts')).to_contain_text('Test owner')
        p.locator('#gd-actions button').filter(has_text='Renomear').click()
        p.locator('#gd-dialog-field').fill('Synthetic renamed.jpg')
        confirm = p.locator('#gd-dialog-confirm')

        def switch():
            api.reply = status(B)
            api.name = B + '.jpg'
            p.locator('#gd-retry').dispatch_event('click')
            expect(p.locator('#gd-account')).to_have_text(B)

        if case == 'stale-confirm':
            switch()
            confirm.click()
            expect(p.locator('#gd-toasts')).to_contain_text('A conta ou a sessão do Drive mudou.')
            assert len(api.writes) == 0
        else:
            confirm.click()
            expect(p.locator('#gd-toasts')).to_contain_text('Renomeado para “Synthetic renamed.jpg”.')
            expect(p.locator('#gd-facts')).to_contain_text('Test owner')
            undo = p.locator('#gd-toasts').get_by_role('button', name='Desfazer')
            if case == 'stale-undo':
                switch()
                undo.press('Enter')
                expect(p.locator('#gd-toasts')).to_contain_text('A conta ou a sessão do Drive mudou.')
                assert len(api.writes) == 1 and api.writes[0]['account'] == A
            else:
                with p.expect_response('**/mobile-drive-rename'):
                    undo.press('Enter')
                expect(p.locator('#gd-files')).to_contain_text(A + '.jpg')
                assert [(b['account'], b['version'], b['name']) for b in api.writes] == [
                    (A, '1', 'Synthetic renamed.jpg'), (A, '2', A + '.jpg')]
        s.assert_clean()


def write_batch_account_conflict(h, width, path):
    class Stars(Explorer):
        def __init__(self):
            super().__init__()
            self.writes = []

        def listing(self, route, body):
            body['files'] = [
                dict(id=f'image-{index}', name=f'{A}.jpg {index}', mimeType='image/jpeg',
                     image=True, parent=body['folder']['id'])
                for index in range(3)
            ]
            route.fulfill(json=body)
            return True

        def __call__(self, action, route, request):
            if action != 'mobile-drive-star':
                return super().__call__(action, route, request)
            body = request.post_data_json
            self.writes.append(body)
            if len(self.writes) == 1:
                route.fulfill(json=dict(id=body['fileId'], starred=True))
            else:
                route.fulfill(status=409, json=dict(error='A conta mudou.'))
            return True

    api = Stars()
    with h.scenario('Drive batch account conflict ' + path, width, api=api) as s:
        p = s.page
        drive(s, path, A)
        for box in p.locator('#gd-files .gd-check').all():
            box.check()
        expect(p.locator('#gd-selection-count')).to_have_text('3 itens selecionados')
        p.locator('#gd-bulk-star').click()
        expect(p.locator('#gd-toasts')).to_contain_text('A conta mudou. Recarregando…')
        assert len(api.writes) == 2
        assert all(write['account'] == A and write['starred'] for write in api.writes)
        s.assert_clean()


def notification_undo(h, width, path):
    class StarDrive(DetailDrive):
        def __call__(self, action, route, request):
            if action != 'mobile-drive-star' or request.method != 'POST':
                return super().__call__(action, route, request)
            self.writes.append(request.post_data_json)
            if len(self.writes) == 1:
                route.fulfill(json=dict(id='photo', starred=True))
            else:
                route.fulfill(status=409, json=dict(error='Synthetic <b>conflict</b>'))
            return True

    api = StarDrive()
    with h.scenario('notification undo ' + path, width, api=api) as s:
        p = s.page
        drive(s, path, A)
        p.locator('#gd-files .gd-name button').click()
        p.clock.install()
        p.locator('#gd-actions button').filter(has_text='Adicionar aos favoritos').click()
        notices = p.locator('#gd-toasts')
        expect(notices).to_have_attribute('aria-live', 'polite')
        expect(notices.locator('.gd-toast[data-tone=yellow] span')).to_have_text('Adicionado aos favoritos.')
        assert api.writes == [dict(fileId='photo', starred=True, account=A)]
        undo = notices.get_by_role('button', name='Desfazer')
        undo.press('Enter')
        expect(undo).to_have_count(0)
        expect(notices).to_have_text('Synthetic <b>conflict</b>')
        expect(notices.locator('b')).to_have_count(0)
        p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}))")
        p.clock.fast_forward(4000)
        expect(notices).to_have_text('Synthetic <b>conflict</b>')
        p.clock.fast_forward(4100)
        expect(notices).to_be_empty()
        assert api.writes == [dict(fileId='photo', starred=value, account=A) for value in (True, False)]
        s.assert_clean()


def preview_lifetime(h, width, path):
    with h.scenario('preview lifetime ' + path, width, api=PreviewDrive()) as s:
        p = s.page
        track_images(p)
        drive(s, path, A)
        row = p.locator('#gd-files .gd-row-item')
        assert not any('mobile-drive-image' in r['url'] for r in s.requests)
        p.locator('#gd-layout-grid').click()
        row.scroll_into_view_if_needed()
        expect(row.locator('.gd-thumb img')).to_have_js_property('naturalWidth', 1)
        row.locator('.gd-name button').click()
        visible_text(p.locator('#gd-facts'), 'Synthetic owner')
        visible_text(p.locator('#gd-facts'), '<b>literal</b>')
        expect(p.locator('#gd-facts b')).to_have_count(0)
        expect(p.locator('#gd-preview img')).to_have_js_property('naturalWidth', 1)
        assert p.evaluate('liveImages.size') == 2
        p.locator('#gd-detail-close').click()
        assert p.evaluate('liveImages.size') == 1
        p.locator('#gd-layout-list').click()
        expect(row.locator('.gd-thumb img')).to_have_count(0)
        assert p.evaluate('liveImages.size') == 0, 'thumbnail retained after switching to list'
        # A delayed thumbnail from a discarded grid cannot allocate a new URL.
        delay_preview_response(p, 'mobile-drive-image')
        p.locator('#gd-layout-grid').click()
        row.scroll_into_view_if_needed()
        expect(p.locator('html')).to_have_attribute('data-delayed', 'mobile-drive-image')
        p.locator('#gd-layout-list').click()
        p.evaluate('finishDelayed()')
        p.evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
        assert p.evaluate('liveImages.size') == 0
        # Delay a completed read past close and reopen of the same ID, even if aborted.
        delay_preview_response(p, 'mobile-drive-info')
        row.locator('.gd-name button').click()
        expect(p.locator('html')).to_have_attribute('data-delayed', 'mobile-drive-info')
        expect(p.locator('#gd-detail-name')).to_be_focused()
        p.locator('#gd-detail-close').click()
        row.locator('.gd-name button').click()
        visible_text(p.locator('#gd-facts'), 'Synthetic owner')
        p.locator('#gd-detail-close').focus()
        p.evaluate('finishDelayed()')
        p.evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
        expect(p.locator('#gd-facts')).not_to_contain_text('Stale owner')
        expect(p.locator('#gd-detail-close')).to_be_focused()
        p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}))")
        assert p.evaluate('liveImages.size') == 1
        if width == 'desktop':
            p.route('**/mobile-drive?*', lambda route: route.fulfill(status=401, json=dict(error='expired')))
            p.locator('#gd-refresh').click()
            expect(p.locator('#gd-consent')).to_be_visible()
            expect(p.locator('#gd-facts')).to_be_empty()
            expect(p.locator('#gd-detail-name')).to_be_empty()
            expect(p.locator('#gd-files')).to_be_empty()
            assert p.evaluate('liveImages.size') == 0
        p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:false}))")
        assert p.evaluate('liveImages.size') == 0
        s.assert_clean()


class RowDrive(Explorer):
    show_shared = False

    def __call__(self, action, route, request):
        if action == 'mobile-drive' and request.method == 'GET' and parse_qs(urlsplit(request.url).query).get('view') == ['trash']:
            route.fulfill(json=dict(files=[
                dict(id='trash-a', name='A.txt', trashed=True, can=dict(restore=True)),
                dict(id='trash-b', name='B.txt', trashed=True, can=dict(restore=False)),
            ], next=''))
            return True
        return super().__call__(action, route, request)

    def listing(self, route, body):
        def file(key, name, allowed):
            return dict(id=key, name=name, mimeType='image/jpeg', image=True, size=5,
                        parent=body['folder']['id'], shared=self.show_shared and not allowed,
                        can=dict(move=allowed, trash=allowed, rename=allowed, download=allowed))
        body['files'] = [file('first', A + '.jpg', True), file('second', 'Leitura.jpg', False)]
        route.fulfill(json=body)
        return True


def row_selection(h, width, path):
    with h.scenario('row selection ' + path, width, api=RowDrive()) as s:
        drive(s, path, A)
        p = s.page
        rows = p.locator('#gd-files .gd-row-item')
        boxes = rows.locator('.gd-check')
        boxes.first.check()
        expect(p.locator('#gd-selection-count')).to_have_text('1 item selecionado')
        expect(p.locator('#gd-bulk-move')).to_be_enabled()
        p.locator('#gd-layout-grid').click()
        expect(boxes.first).to_be_checked()
        boxes.last.check()
        expect(p.locator('#gd-selection-count')).to_have_text('2 itens selecionados')
        expect(p.locator('#gd-bulk-move')).to_be_disabled()
        expect(p.locator('#gd-bulk-trash')).to_be_disabled()
        assert rows.first.evaluate("""node => {
            const drag = new DragEvent('dragstart', {cancelable: true, dataTransfer: new DataTransfer()})
            node.dispatchEvent(drag)
            return drag.defaultPrevented
        }""")
        p.locator('#gd-layout-grid').focus()
        p.keyboard.press('Delete')
        expect(p.locator('#gd-dialog')).not_to_be_visible()
        expect(rows).to_have_count(2)
        rows.last.locator('summary').click()
        expect(rows.last.get_by_role('button', name='Renomear')).to_be_disabled()
        p.keyboard.press('Escape')
        expect(rows.last.locator('summary')).to_be_focused()
        p.keyboard.press('Escape')
        expect(p.locator('#gd-selection')).to_be_hidden()
        expect(boxes.last).not_to_be_checked()
        boxes.first.check()
        p.locator('#gd-bulk-clear').click()
        expect(boxes.first).not_to_be_checked()
        if path == '/rhea/gdrive/':
            p.locator('[data-view="trash"]').click()
            visible_text(rows.first, 'A.txt')
            boxes.first.check()
            expect(p.locator('#gd-bulk-trash')).to_be_hidden()
            expect(p.locator('#gd-bulk-restore')).to_be_enabled()
            boxes.last.check()
            expect(p.locator('#gd-bulk-restore')).to_be_disabled()
        s.assert_clean()


def row_shared(h, width, path):
    api = RowDrive()
    api.show_shared = True
    with h.scenario('shared row ' + path, width, api=api) as s:
        drive(s, path, A)
        badge = s.page.locator('#gd-files .gd-badge', has_text='Compartilhado')
        expect(badge).to_have_attribute('data-tone', 'blue')
        if width == 'desktop':
            expect(badge).to_be_visible()
        s.assert_clean()


def row_filter(h, width):
    with h.scenario('selection after filtering', width, api=RowDrive()) as s:
        p = s.page
        p.goto(h.base + '/rhea/iris/acervo/')
        expect(p.locator('#gd-folders .gd-check').first).to_be_disabled()
        states.open_collection(p)
        box = p.locator('#gd-files .gd-check').first
        box.check()
        # Exercise the lens without loading an external recognition model.
        p.locator('[data-lens="similar"]').evaluate('button => button.click()')
        visible_text(p.locator('#gd-files'), 'Nenhum arquivo corresponde')
        expect(p.locator('#gd-selection')).to_be_hidden()
        p.locator('[data-lens=""]').evaluate('button => button.click()')
        expect(box).not_to_be_checked()
        s.assert_clean()


def display_matrix(h, width, path):
    collection = 'acervo' in path
    scope, other = ('iris-acervo', 'gdrive') if collection else ('gdrive', 'iris-acervo')
    for tone in ('floresta', 'marfim', 'terra'):
        for motion in ('reduce', 'no-preference'):
            with h.scenario(f'{path} {tone} {motion}', width, motion, api=Explorer()) as s:
                p = s.page
                p.add_init_script(f"""localStorage.setItem('rhea.appearance.v2', JSON.stringify({{tone: '{tone}'}}))
                    localStorage.setItem('rhea-{other}-layout', 'grid')
                    localStorage.setItem('rhea-{other}-order', 'created')""")
                drive(s, path, A)
                root = p.locator('html')
                expect(root).to_have_attribute('data-tone', tone)
                expect(root).to_have_attribute('data-theme', 'light' if tone == 'marfim' else 'dark')
                expect(root).to_have_attribute('data-drive-explorer', 'illustrations' if collection else 'drive')
                files = p.locator('#gd-files')
                expect(files).to_have_attribute('data-layout', 'list')
                expect(p.locator('#gd-order')).to_have_value('name')
                grid = p.locator('#gd-layout-grid')
                grid.press('Enter')
                expect(grid).to_be_focused()
                expect(grid).to_have_attribute('aria-pressed', 'true')
                expect(p.locator('#gd-layout-list')).to_have_attribute('aria-pressed', 'false')
                expect(files).to_have_attribute('data-layout', 'grid')
                expect(files.locator('.gd-row-item')).to_have_css('animation-name', 'none' if motion == 'reduce' else 'gd-rise')
                if tone == 'floresta' and motion == 'reduce':
                    with p.expect_request(lambda r: 'order=size' in r.url):
                        p.locator('#gd-order').select_option('size')
                    with p.expect_request(lambda r: 'direction=asc' in r.url):
                        p.locator('#gd-direction').click()
                    expect(p.locator('#gd-direction')).to_have_attribute('aria-pressed', 'false')
                    drive(s, path, A)
                    expect(grid).to_have_attribute('aria-pressed', 'true')
                    expect(p.locator('#gd-order')).to_have_value('size')
                p.locator('#gd-layout-list').press('Space')
                expect(files).to_have_attribute('data-layout', 'list')
                assert p.evaluate("key => localStorage.getItem(key)", f'rhea-{scope}-layout') == 'list'
                assert p.evaluate("key => localStorage.getItem(key)", f'rhea-{other}-layout') == 'grid'
                assert p.evaluate("key => localStorage.getItem(key)", f'rhea-{other}-order') == 'created'
                if tone == 'floresta' and motion == 'reduce':
                    p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}))")
                    grid.click()
                    expect(files).to_have_attribute('data-layout', 'grid')
                    p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:false}))")
                    expect(p.locator('#gd-layout')).to_be_empty()
                    before = len(s.requests)
                    p.locator('#gd-direction').click()
                    p.locator('#gd-order').select_option('name')
                    p.wait_for_timeout(150)
                    assert not [r for r in s.requests[before:] if '/api/' in r['url']]
                s.assert_clean()


def explorer_history(h, width):
    """Returning to a trailing-slash URL restores the folder and clears the selection."""

    root = dict(id='root', name='RHEA')
    folder = dict(id='folder-a', name='Pasta A', mimeType='application/vnd.google-apps.folder')
    child = dict(id='child', name='Pasta B', mimeType=folder['mimeType'])
    workspace = Workspace()

    def listing_api(action, route, request):
        if action != 'files':
            return workspace(action, route, request)
        assert request.method == 'GET' and request.headers.get(HEADER + '-account') == A
        query = parse_qs(urlsplit(request.url).query)
        current = query.get('id', [None])[0]
        if query.get('kind') == ['folder'] and current == root['id']:
            second = query.get('page') == ['next']
            files = [folder] if second else [child]
            route.fulfill(json=dict(files=files, breadcrumbs=[root], page='' if second else 'next'))
            return True
        chain = [root]
        if current:
            chain.append(folder)
        if current == child['id']:
            chain.append(child)
        contents = {None: [folder], folder['id']: [child], child['id']: []}
        route.fulfill(json=dict(files=contents[current], breadcrumbs=chain, folderId=root['id'], page=''))
        return True

    with h.scenario('workspace folder history', width, api=listing_api) as s:
        p = s.page
        p.goto(h.base + '/rhea/arquivos/?folder=folder-a#explorador')
        rows = p.locator('#explorer-files')
        title = rows.locator('.fx-name')
        visible_text(title, child['name'])
        p.locator('#explorer-select').click()
        expect(rows.locator('input')).to_be_checked()
        expect(p.locator('#explorer-move')).to_be_enabled()
        move = p.locator('#explorer-move')
        move.click()
        picker = p.locator('#explorer-destination')
        expect(picker.get_by_text(child['name'])).to_have_count(0)
        picker.get_by_text('Mais pastas').click()
        picker.get_by_text(folder['name']).click()
        visible_text(p.locator('#explorer-action-note'), 'Destino · RHEA/Pasta A')
        picker.get_by_text('Subir uma pasta').click()
        expect(picker.get_by_text('Mais pastas')).to_be_visible()
        p.locator('#explorer-close').click()
        expect(move).to_be_focused()
        menu = rows.locator('summary')
        menu.click()
        p.keyboard.press('Escape')
        expect(menu).to_be_focused()
        expect(rows.locator('details')).not_to_have_attribute('open', '')
        title.click()
        visible_text(rows, 'Esta pasta está vazia.')
        expect(p.locator('#explorer-move')).to_be_disabled()
        p.go_back()
        visible_text(title, child['name'])
        expect(rows.locator('input')).not_to_be_checked()
        expect(p.locator('#explorer-breadcrumbs [aria-current]')).to_have_text(folder['name'])
        p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}))")
        p.locator('#explorer-breadcrumbs').get_by_text('RHEA').click()
        visible_text(title, folder['name'])
        p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:false}))")
        expect(p.locator('#explorer-breadcrumbs')).to_be_empty()
        assert not workspace.writes
        s.assert_clean()


def explorer_back_selection(h, width):
    """Back to another folder drops a selection made in the folder left behind, so writes act on visible rows only."""

    root = dict(id='root', name='RHEA')
    folder = dict(id='folder-a', name='Pasta A', mimeType='application/vnd.google-apps.folder')
    inner = dict(id='inner', name='dentro.txt', mimeType='text/plain', size=3)
    workspace = Workspace()

    def api(action, route, request):
        if action != 'files':
            return workspace(action, route, request)
        current = parse_qs(urlsplit(request.url).query).get('id', [None])[0]
        chain = [root, folder] if current == folder['id'] else [root]
        files = [inner] if current == folder['id'] else [folder]
        route.fulfill(json=dict(files=files, breadcrumbs=chain, folderId=root['id'], page=''))
        return True

    with h.scenario('workspace back selection', width, api=api) as s:
        p = s.page
        p.goto(h.base + '/rhea/arquivos/#explorador')
        rows = p.locator('#explorer-files')
        title = rows.locator('.fx-name')
        visible_text(title, folder['name'])
        title.click()
        visible_text(title, inner['name'])
        p.locator('#explorer-select').click()
        expect(p.locator('#explorer-trash')).to_be_enabled()
        p.go_back()
        visible_text(title, folder['name'])
        expect(p.locator('#explorer-selection')).to_have_text('0 selecionado(s)')
        expect(p.locator('#explorer-move')).to_be_disabled()
        expect(p.locator('#explorer-trash')).to_be_disabled()
        p.go_forward()
        visible_text(title, inner['name'])
        expect(rows.locator('input')).not_to_be_checked()
        expect(p.locator('#explorer-selection')).to_have_text('0 selecionado(s)')
        assert not workspace.writes
        s.assert_clean()


def explorer_guards(h, width):
    """Each Explorer guard alone: a superseded listing, a superseded destination list and a write after an account change."""

    root = dict(id='root', name='RHEA')
    kind = 'application/vnd.google-apps.folder'
    folder = dict(id='folder-x', name='Pasta X', mimeType=kind)
    workspace = Workspace()
    held = Held()
    plan = dict(hold=None, pickers=0)

    def api(action, route, request):
        if action != 'files':
            return workspace(action, route, request)
        query = parse_qs(urlsplit(request.url).query)
        if query.get('kind') == ['folder']:
            plan['pickers'] += 1
            name = 'Antiga' if plan['pickers'] == 1 else 'Atual'
            body = dict(files=[dict(id='dest-' + name, name=name, mimeType=kind)], breadcrumbs=[root], page='')
        else:
            account = request.headers.get(HEADER + '-account')
            inside = query.get('id') == [folder['id']]
            name = account + (' dentro.txt' if inside else ' raiz.txt')
            files = [dict(id=name, name=name, mimeType='text/plain', size=3)] + ([] if inside else [folder])
            body = dict(files=files, breadcrumbs=[root, folder] if inside else [root], folderId=root['id'], page='')
        if plan['hold'] and plan['hold'](query):
            plan['hold'] = None
            return held.hold(route, json=body)
        route.fulfill(json=body)
        return True

    with h.scenario('workspace Explorer guards', width, api=api) as s:
        p = s.page
        p.goto(h.base + '/rhea/arquivos/#explorador')
        rows = p.locator('#explorer-files .fx-name')
        expect(rows).to_have_text([A + ' raiz.txt', 'Pasta X'])

        # A folder listing superseded by Back is not applied over the newer root listing.
        plan['hold'] = lambda query: query.get('id') == [folder['id']]
        with p.expect_request(lambda r: 'id=folder-x' in r.url):
            rows.get_by_text('Pasta X').click()
        p.go_back()
        expect(rows).to_have_text([A + ' raiz.txt', 'Pasta X'])
        with p.expect_event('requestfinished', predicate=lambda r: 'id=folder-x' in r.url):
            held.release()
        p.wait_for_timeout(150)
        expect(rows).to_have_text([A + ' raiz.txt', 'Pasta X'])
        expect(p.locator('#explorer-breadcrumbs [aria-current]')).to_have_text('RHEA')

        # A destination list from a closed dialog does not reach the reopened one.
        p.locator('#explorer-files li', has_text='raiz.txt').locator('input').check()
        plan['hold'] = lambda query: query.get('kind') == ['folder']
        move = p.locator('#explorer-move')
        move.click()
        picker = p.locator('#explorer-destination')
        expect(p.locator('#explorer-action-note')).to_have_text('Carregando destinos…')
        p.locator('#explorer-close').click()
        move.click()
        visible_text(picker, 'Atual')
        with p.expect_event('requestfinished', predicate=lambda r: 'kind=folder' in r.url):
            held.release()
        p.wait_for_timeout(150)
        expect(picker).not_to_contain_text('Antiga')
        expect(picker.get_by_role('button')).to_have_count(1)

        # The server changes the account while the dialog is open: confirming must not write.
        workspace.reply = status(B)
        p.evaluate("name => new BroadcastChannel(name).postMessage({ type: 'oauth-return', code: 'connected' })",
                   STORAGE + '-oauth')
        visible_text(p.locator('#drive-status'), 'Conta conectada automaticamente · ' + B)
        p.locator('#explorer-apply').click()
        expect(p.locator('#explorer-action-note')).to_have_text('A conta Google mudou. Feche e abra a operação novamente.')
        p.wait_for_timeout(150)
        assert not workspace.writes, workspace.writes
        s.assert_clean()


def collection_trail(h, width):
    """In the Iris collection the protected root takes no drop, an ancestor does, and the current segment is inert."""
    with h.scenario('collection trail', width, api=Explorer()) as s:
        p = s.page
        drive(s, '/rhea/iris/acervo/', A)
        crumbs = p.locator('#gd-trail button')
        expect(crumbs).to_have_count(3)
        drag = """([row, crumb]) => {
            const data = new DataTransfer()
            row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }))
            const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })
            crumb.dispatchEvent(over)
            const accepted = over.defaultPrevented && crumb.dataset.drop === 'true'
            crumb.dispatchEvent(new DragEvent('dragleave', { bubbles: true, dataTransfer: data }))
            row.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: data }))
            return accepted
        }"""
        row = p.locator('#gd-files li', has_text=A + '.jpg').first
        handles = [row.element_handle(), crumbs.nth(0).element_handle()]
        assert p.evaluate(drag, handles) is False, 'the protected collection root accepted a drop'
        handles[1] = crumbs.nth(1).element_handle()
        assert p.evaluate(drag, handles) is True, 'an ancestor folder refused a drop'
        before = len(s.requests)
        crumbs.nth(2).click()
        p.wait_for_timeout(150)
        expect(crumbs.nth(2)).to_have_attribute('aria-current', 'location')
        assert not [r for r in s.requests[before:] if '/api/' in r['url']], s.requests[before:]
        s.assert_clean()


def tabs(h, v):
    with h.scenario('workspace OAuth return', v, api=Workspace(None)) as s:
        p = upload.workspace(s)
        p.evaluate("""name => { window.listener = new BroadcastChannel(name)
            listener.onmessage = e => window.received = e.data }""", STORAGE + '-oauth')

        def callback(code):
            sender = s.context.new_page()
            try:
                sender.on('console', s._console)
                sender.on('response', s._response)
                sender.on('pageerror', lambda e: s.page_errors.append(str(e)))
                p.evaluate('window.received = null')
                with p.expect_request(h.base + API + '/status'):
                    sender.goto(h.base + '/rhea/?drive=' + code + '#explorador')
                p.wait_for_function('window.received !== null')
                assert p.evaluate('window.received') == dict(type='oauth-return', code=code)
            finally:
                # A previous return tab must not request files after the mock switches accounts.
                sender.close()

        # The callback prompts a read. Only the server can establish the account.
        callback('connected')
        visible_text(p.locator('#drive-status'), 'esta aba ainda não reconheceu a sessão')
        expect(p.locator('#drive-disconnect')).to_have_js_property('hidden', True)
        s.api.reply = status(A)
        callback('connected')
        listing(p, A)
        s.api.reply = status(B)
        callback('oauth_consent')
        listing(p, B)
        assert not s.api.writes
        s.assert_clean()


if __name__ == '__main__':
    with sync_playwright() as pw, Harness(pw) as harness:
        for width in VIEWPORTS:
            missing(harness, width)
            late(harness, width)
            shared_browser_isolation(harness, width)
            tabs(harness, width)
            explorer_history(harness, width)
            explorer_back_selection(harness, width)
            explorer_guards(harness, width)
            collection_trail(harness, width)
            row_filter(harness, width)
            create_after_refresh(harness, width)
            for case in ('confirm', 'visual', 'cancel-dialog', 'cancel-scan', 'cancel-write', 'lock-scope',
                         'undo-scope', 'undo-same-account', 'bad-receipt', 'deep-link'):
                review_duplicates(harness, width, case)
            for case in ('confirm', 'empty', 'cancel-plan', 'stale', 'cancel-apply', 'cancel-apply-error'):
                arrange_artists(harness, width, case)
            model_controls(harness, width)
            character_references(harness, width)
            character_references(harness, width, race=True)
            for case in ('job', 'lens'):
                acervo_recognition_scope(harness, width, case)
            for path in ('/rhea/gdrive/', '/rhea/iris/acervo/'):
                recognition_insight(harness, width, path)
                notice_timers(harness, width, path)
                superseded_drive_session(harness, width, path)
                for case in ('normal', 'stale-confirm', 'stale-undo'):
                    write_session(harness, width, path, case)
                write_batch_account_conflict(harness, width, path)
                notification_undo(harness, width, path)
                preview_lifetime(harness, width, path)
                for case in DETAIL_CASES:
                    detail_case(harness, width, path, case)
                row_selection(harness, width, path)
                row_shared(harness, width, path)
                display_matrix(harness, width, path)
                with harness.scenario(path, width, api=Explorer()) as scenario:
                    for identity in (A, B, None):
                        drive(scenario, path, identity)
                    scenario.assert_clean()
            print(width, 'identity passed')
