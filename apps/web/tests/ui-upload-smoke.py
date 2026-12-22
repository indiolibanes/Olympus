"""Workspace upload queue, explicit retry and durable ticket recovery on the built workspace."""
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from support.rhea_harness import API, HEADER, STORAGE, Harness
from support.ui_helpers import Held, visible_text

CHUNK = 262144
PAYLOADS = {'progress.txt': b'A' * CHUNK + b'B' * CHUNK,
            'retry.txt': b'Synthetic retry', 'recover.txt': b'Synthetic recovery'}
ROOT = dict(id='synthetic-root', name='RHEA', mimeType='application/vnd.google-apps.folder', size=None)
ACCOUNT = 'synthetic-account'
OWNER = 'synthetic-actor'


class Drive:
    """Track each attempted byte range, including retries. Never deduplicate client writes."""

    def __init__(self, connected=True):
        self.connected = connected
        self.held = Held()
        self.calls = {name: [] for name in PAYLOADS}
        self.files = {}
        self.sessions = 0

    def __call__(self, action, route, request):
        query = urlsplit(request.url).query
        if request.method == 'GET':
            if action == 'status' and not query:
                self.sessions += 1
                route.fulfill(json=dict(drive=True, queueOwner=OWNER, persistentDrive=True,
                                        accountId=ACCOUNT if self.connected else None,
                                        account='Synthetic' if self.connected else None,
                                        sessionState='connected' if self.connected else 'absent',
                                        persistentSession=self.connected))
            elif action == 'files' and query == 'sort=modifiedTime&direction=desc&sizeSort=false&q=&kind=':
                route.fulfill(json=dict(files=list(self.files.values()), folderId=ROOT['id'],
                                        breadcrumbs=[ROOT], page=''))
            elif action == 'operations' and not query:
                return False
            else:
                return 'unhandled'
            return True
        if query or not self.connected or request.headers.get(HEADER + '-account') != ACCOUNT:
            return 'unhandled'
        if request.method == 'POST' and action == 'bootstrap' and request.post_data_json == {}:
            route.fulfill(json={'folderId': ROOT['id']})
        elif request.method == 'POST' and action == 'reserve':
            data = request.post_data_json
            name = data.get('name')
            if name not in PAYLOADS or data != dict(name=name, size=len(PAYLOADS[name]), mimeType='text/plain', parent=None):
                return 'unhandled'
            self.calls[name].append('reserve')
            route.fulfill(json={'reservation': 'res-' + name})
        elif request.method == 'POST' and action == 'start':
            ticket = request.headers.get(HEADER + '-reservation', '')
            name = ticket.removeprefix('res-')
            if ticket != 'res-' + name or name not in PAYLOADS or request.post_data_json not in ({}, {'keepBoth': False}):
                return 'unhandled'
            self.calls[name].append('start')
            route.fulfill(json={'ticket': 'up-' + name, 'chunkSize': CHUNK})
        elif request.method == 'PUT' and action == 'chunk':
            ticket = request.headers.get(HEADER + '-upload', '')
            name = ticket.removeprefix('up-')
            if ticket != 'up-' + name or name not in PAYLOADS:
                return 'unhandled'
            return self.chunk(route, request, name)
        else:
            return 'unhandled'
        return True

    def chunk(self, route, request, name):
        payload = PAYLOADS[name]
        span = request.headers['content-range']
        calls = self.calls[name]
        calls.append(span)
        if span == f'bytes */{len(payload)}':
            assert not request.post_data_buffer
            if name == 'recover.txt' and name in self.files:
                assert self.sessions == 3, 'Expected the probe after a new session check'
                route.fulfill(json={'file': self.files[name]})
            elif name == 'retry.txt' and name not in self.files:
                route.fulfill(json={'offset': 0})
            else:
                return 'unhandled'
            return True
        match = re.fullmatch(r'bytes (\d+)-(\d+)/(\d+)', span)
        if not match:
            return 'unhandled'
        start, end, total = map(int, match.groups())
        assert total == len(payload) and 0 <= start <= end < total
        assert request.post_data_buffer == payload[start:end + 1]
        if name == 'retry.txt' and calls.count(span) == 1:
            route.fulfill(status=403, json={'error': 'Synthetic refusal'})
        elif end + 1 < total:
            route.fulfill(json={'offset': end + 1})
        else:
            assert name not in self.files, 'Duplicate upload after commit'
            remote = dict(id='fixture-' + name, name=name, size=total, mimeType='text/plain')
            self.files[name] = remote
            if name in ('progress.txt', 'recover.txt'):
                return self.held.hold(route, json={'file': remote})
            route.fulfill(json={'file': remote})
        return True


def workspace(s, reload=False):
    p = s.page
    p.set_default_timeout(7000)
    if reload:
        p.reload()
    else:
        p.goto(s.harness.base + '/olympus/#explorador')
    if s.api.connected:
        visible_text(p.locator('#drive-status'), 'Conta conectada automaticamente')
    else:
        visible_text(p.locator('#drive-status'), 'Conecte')
    if p.locator('#enviar').get_attribute('open') is None:
        p.locator('#enviar summary').click()
    return p


def select(p, *names):
    p.locator('#file-input').set_input_files([
        dict(name=name, mimeType='text/plain', buffer=PAYLOADS[name]) for name in names])


def saved_upload(p):
    return p.evaluate("""async name => {
        if (!(await indexedDB.databases()).some(db => db.name === name && db.version === 1))
            throw Error('Missing v1 queue');
        const db = await new Promise((resolve, reject) => {
            const r = indexedDB.open(name);
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
        });
        try {
            const rows = await new Promise((resolve, reject) => {
                const r = db.transaction('uploads').objectStore('uploads').getAll();
                r.onsuccess = () => resolve(r.result);
                r.onerror = () => reject(r.error);
            });
            if (rows.length !== 1) throw Error('Expected one queue record');
            const {id, owner, name, state, ticket, data} = rows[0];
            return {id, owner, name, state, ticket, text: data instanceof Blob ? await data.text() : null};
        } finally { db.close(); }
    }""", STORAGE + '-uploads')


class SwitchingDrive(Drive):
    account = ACCOUNT
    expired = False

    def __call__(self, action, route, request):
        if action == 'status':
            if self.expired:
                route.fulfill(status=401, json={'error': 'Sessão encerrada'})
            else:
                route.fulfill(json=dict(drive=True, queueOwner=OWNER, accountId=self.account,
                                        account=self.account, persistentDrive=True, persistentSession=True))
            return True
        return super().__call__(action, route, request)


def account_change(h, width):
    with h.scenario('queued account switch and expired status', width, api=SwitchingDrive()) as s:
        p = workspace(s)
        p.evaluate("Object.defineProperty(navigator, 'onLine', {configurable: true, value: false})")
        select(p, 'retry.txt')
        row = p.locator('.rhea-upload-row')
        visible_text(row, 'SEM CONEXÃO')
        s.api.account = 'other-synthetic-account'
        p.locator('#drive-refresh').evaluate('button => button.click()')
        visible_text(p.locator('#drive-status'), s.api.account)
        p.evaluate("delete navigator.onLine; dispatchEvent(new Event('online'))")
        visible_text(row, 'PAUSADO')
        visible_text(row, 'Reconecte a conta Google que recebeu este lote.')
        s.api.expired = True
        p.locator('#drive-refresh').evaluate('button => button.click()')
        visible_text(p.locator('#drive-status'), 'Sessão encerrada')
        expect(row).to_have_count(0)
        expect(p.locator('#upload-panel')).to_be_hidden()
        assert not any(s.api.calls.values())
        s.assert_clean()


class ConflictDrive(Drive):
    def __init__(self):
        super().__init__()
        self.decisions = []

    def __call__(self, action, route, request):
        if action != 'start':
            return super().__call__(action, route, request)
        assert request.method == 'POST'
        assert request.headers[HEADER + '-account'] == ACCOUNT
        assert request.headers[HEADER + '-reservation'] == 'res-retry.txt'
        self.decisions.append(request.post_data_json.get('keepBoth', False))
        if len(self.decisions) == 1:
            route.fulfill(status=409, json=dict(code='name_conflict', error='Nome em uso'))
        else:
            route.fulfill(json=dict(file=dict(id='copy', size=len(PAYLOADS['retry.txt']))))
        return True


def block_batches(s, p):
    chunk = re.compile(r'.*/_astro/UploadBatches\.[\w-]+\.js$')
    s.expected_failures.append((chunk.pattern, 'net::ERR_FAILED'))
    p.route(chunk, lambda route: route.abort('failed'))


def basic_retry(h, width):
    api = Drive()
    with h.scenario('basic upload controls during another transfer', width, api=api) as s:
        p = workspace(s)
        block_batches(s, p)
        with p.expect_request(lambda r: r.headers.get('content-range') == 'bytes 262144-524287/524288'):
            select(p, 'progress.txt', 'retry.txt')
        rows = p.locator('.rhea-upload-row')
        progress = rows.filter(has_text='progress.txt')
        retry = rows.filter(has_text='retry.txt')
        visible_text(progress, 'CONFIRMANDO · 50%')
        button = retry.get_by_role('button', name='Tentar novamente')
        button.focus()
        original = button.element_handle()
        api.held.release()
        visible_text(progress, 'SINCRONIZADO · 100%')
        assert original.evaluate('node => node === document.activeElement')
        button.click()
        visible_text(retry, 'SINCRONIZADO · 100%')
        assert api.calls['retry.txt'] == ['reserve', 'start', 'bytes 0-14/15', 'bytes */15', 'bytes 0-14/15']
        s.assert_clean()


def conflict(h, width, keep, fallback=False):
    api = ConflictDrive()
    with h.scenario('upload name decision', width, api=api) as s:
        p = workspace(s)
        if fallback:
            block_batches(s, p)
        select(p, 'retry.txt')
        if fallback:
            visible_text(p.locator('#upload-summary'), 'Modo simplificado')
        row = p.locator('#upload-batches section ul.file-list > li.rhea-upload-row')
        visible_text(row, 'CONFLITO DE NOME')
        visible_text(row.locator('bdi'), 'retry.txt')
        original = saved_upload(p)
        row.get_by_role('button', name='Manter ambos' if keep else 'Ignorar').click()
        visible_text(row, 'SINCRONIZADO · 100%' if keep else 'CANCELADO · 0%')
        assert saved_upload(p)['id'] == original['id']
        assert api.decisions == ([False, True] if keep else [False])
        assert api.calls['retry.txt'] == ['reserve']
        if keep:
            expect(row.get_by_role('link')).to_have_attribute('href', 'https://drive.google.com/open?id=copy')
        remove = row.get_by_role('button', name='Remover do histórico')
        p.evaluate("""() => {
            const original = IDBObjectStore.prototype.delete
            IDBObjectStore.prototype.delete = function(key) {
                if (this.name !== 'uploads') return original.call(this, key)
                IDBObjectStore.prototype.delete = original
                throw new Error('synthetic removal failure')
            }
        }""")
        remove.click()
        visible_text(row, 'Não foi possível remover o registro.')
        assert saved_upload(p)['id'] == original['id']
        p.evaluate("dispatchEvent(new Event('online'))")
        p.wait_for_timeout(150)
        visible_text(row, 'Não foi possível remover o registro.')
        remove.click()
        expect(row).to_have_count(0)
        expect(p.locator('#upload-panel')).to_be_hidden()
        s.assert_clean()


def availability(h, width):
    with h.scenario('upload network and cancellation', width, api=Drive(connected=False)) as s:
        p = workspace(s)
        select(p, 'retry.txt')
        row = p.locator('.rhea-upload-row')
        visible_text(row, 'REQUER LOGIN')
        p.evaluate("""() => {
            Object.defineProperty(navigator, 'onLine', {configurable: true, value: false})
            dispatchEvent(new Event('offline'))
        }""")
        visible_text(row, 'SEM CONEXÃO')
        p.evaluate("""() => {
            delete navigator.onLine
            dispatchEvent(new Event('online'))
        }""")
        visible_text(row, 'REQUER LOGIN')
        row.get_by_role('button', name='Cancelar').click()
        visible_text(row, 'CANCELADO')
        assert saved_upload(p)['text'] is None
        assert not any(s.api.calls.values())
        s.assert_clean()


def batch(h, width):
    api = Drive()
    with h.scenario('upload progress and retry', width, api=api) as s:
        p = workspace(s)
        with p.expect_request(lambda r: r.headers.get('content-range') == 'bytes 262144-524287/524288'):
            select(p, 'progress.txt', 'retry.txt')
        rows = p.locator('.rhea-upload-row')
        expect(rows).to_have_count(2)
        progress = rows.filter(has_text='progress.txt')
        retry = rows.filter(has_text='retry.txt')
        visible_text(progress, 'CONFIRMANDO · 50%')
        expect(progress.get_by_role('progressbar')).to_have_js_property('value', 50)
        visible_text(retry, 'FALHOU')
        visible_text(retry, 'Synthetic refusal')
        summary = p.locator('#upload-summary')
        visible_text(summary, '0 sincronizados · 1 pendentes · 1 falhas')
        button = retry.get_by_role('button', name='Tentar novamente')
        button.focus()
        original_button = button.element_handle()
        original_row = progress.element_handle()
        api.held.release()
        visible_text(progress, 'SINCRONIZADO · 100%')
        visible_text(summary, '1 sincronizados · 0 pendentes · 1 falhas')
        assert original_row.evaluate('node => node.isConnected')
        assert original_button.evaluate('node => node === document.activeElement')
        button.click()
        visible_text(retry, 'SINCRONIZADO · 100%')
        visible_text(summary, '2 sincronizados · 0 pendentes · 0 falhas')
        assert api.calls['progress.txt'] == ['reserve', 'start', 'bytes 0-262143/524288', 'bytes 262144-524287/524288']
        assert api.calls['retry.txt'] == ['reserve', 'start', 'bytes 0-14/15', 'bytes */15', 'bytes 0-14/15']
        s.assert_clean()
        print(width, 'progress and retry')


def recovery(h):
    api = Drive(connected=False)
    with h.scenario('queued disconnected account and lost final reply', 'desktop', api=api) as s:
        p = workspace(s)
        name = 'recover.txt'
        select(p, name)
        row = p.locator('.rhea-upload-row').filter(has_text=name)
        visible_text(row, 'REQUER LOGIN')
        saved = saved_upload(p)
        assert saved['owner'] == OWNER and saved['name'] == name and saved['text'] == PAYLOADS[name].decode()
        assert not api.calls[name]
        api.connected = True
        with p.expect_request(lambda r: r.headers.get(HEADER + '-upload') == 'up-' + name):
            workspace(s, reload=True)
        visible_text(row, 'CONFIRMANDO')
        pending = saved_upload(p)
        assert pending['id'] == saved['id'] and pending['ticket'] == 'up-' + name
        assert pending['text'] == saved['text'] and name in api.files
        # The server has the bytes. Lose only its confirmation and reload before automatic retry.
        p.clock.pause_at((p.evaluate('Date.now()') + 1000) / 1000)
        s.expected_failures.append((re.escape(h.base + API + '/chunk'), 'net::ERR_ABORTED'))
        with p.expect_event('requestfailed', predicate=lambda r: r == api.held.route.request):
            api.held.route.abort('aborted')
        p.reload()
        p.clock.resume()
        if p.locator('#enviar').get_attribute('open') is None:
            p.locator('#enviar summary').click()
        visible_text(row, 'SINCRONIZADO · 100%')
        done = saved_upload(p)
        assert done['id'] == saved['id'] and done['state'] == 'synced' and done['text'] is None
        workspace(s, reload=True)
        visible_text(row, 'SINCRONIZADO · 100%')
        expect(p.locator('.rhea-upload-row')).to_have_count(1)
        assert api.calls[name] == ['reserve', 'start', 'bytes 0-17/18', 'bytes */18'], api.calls
        s.assert_clean()
        print('desktop recovery without duplicate upload')


def deferred_panel(h, fail, transition):
    """A late module or import error cannot replace the cleared account's summary."""
    with h.scenario(f'late upload module {transition} failure={fail}', 'mobile', api=SwitchingDrive()) as s:
        p = workspace(s)
        chunk = re.compile(r'.*/_astro/UploadBatches\.[\w-]+\.js$')
        pending = Held()
        p.route(chunk, lambda route: pending.hold(route))
        p.evaluate("Object.defineProperty(navigator, 'onLine', {configurable: true, value: false})")
        with p.expect_request(chunk):
            select(p, 'retry.txt')
        expect(p.locator('#upload-scene')).to_have_attribute('data-phase', 'paused')
        if transition == 'expired':
            s.api.expired = True
            p.locator('#drive-refresh').evaluate('button => button.click()')
            visible_text(p.locator('#drive-status'), 'Sessão encerrada')
        elif transition == 'disposed':
            p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:false}))")
        if fail:
            s.expected_failures.append((chunk.pattern, 'net::ERR_FAILED'))
            with p.expect_event('requestfailed', predicate=lambda request: request == pending.route.request):
                pending.route.abort('failed')
        else:
            with p.expect_response(chunk):
                pending.route.continue_()
        p.evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
        if transition == 'current':
            visible_text(p.locator('#upload-summary'), 'Modo simplificado')
            p.locator('#upload-batches').get_by_role('button', name='Cancelar').click()
            visible_text(p.locator('#upload-batches'), 'CANCELADO')
            p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:false}))")
            expect(p.locator('#upload-batches')).to_be_empty()
        else:
            expect(p.locator('#upload-batches')).to_be_empty()
            expect(p.locator('#upload-summary')).to_have_text('0 sincronizados · 0 pendentes · 0 falhas')
        s.assert_clean()


def panel_lifetime(h):
    with h.scenario('upload panel lifetime', 'desktop', api=Drive()) as s:
        p = workspace(s)
        with p.expect_request(lambda r: r.headers.get('content-range') == 'bytes 262144-524287/524288'):
            select(p, 'progress.txt')
        row = p.locator('.rhea-upload-row')
        visible_text(row, 'CONFIRMANDO')
        p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}))")
        expect(row).to_have_count(1)
        p.evaluate("""() => {
            window.reloads = 0
            addEventListener('rhea-explorer-reload', () => window.reloads++)
            dispatchEvent(new PageTransitionEvent('pagehide', {persisted:false}))
        }""")
        expect(row).to_have_count(0)
        s.api.held.release()
        p.wait_for_function("""async name => {
            const request = indexedDB.open(name)
            return new Promise(resolve => {
                request.onsuccess = () => {
                    const db = request.result
                    const read = db.transaction('uploads').objectStore('uploads').getAll()
                    read.onsuccess = () => { db.close(); resolve(read.result[0]?.state === 'synced') }
                }
            })
        }""", arg=STORAGE + '-uploads')
        p.clock.run_for(500)
        expect(p.locator('#upload-scene')).to_have_attribute('data-phase', 'confirming')
        assert p.evaluate('window.reloads') == 0
        s.assert_clean()


if __name__ == '__main__':
    with sync_playwright() as pw, Harness(pw) as harness:
        for width in ('mobile', 'desktop'):
            batch(harness, width)
            basic_retry(harness, width)
            availability(harness, width)
            account_change(harness, width)
            conflict(harness, width, True)
            conflict(harness, width, False)
            conflict(harness, width, True, fallback=True)
            conflict(harness, width, False, fallback=True)
        recovery(harness)
        deferred_panel(harness, False, 'expired')
        deferred_panel(harness, True, 'expired')
        deferred_panel(harness, False, 'disposed')
        deferred_panel(harness, True, 'current')
        panel_lifetime(harness)
