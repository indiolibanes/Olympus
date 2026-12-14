"""Desktop upload queue, explicit retry and durable ticket recovery on the built workspace."""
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
        p.goto(s.harness.base + '/rhea/#explorador')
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


def batch(h):
    api = Drive()
    with h.scenario('upload progress and retry', 'desktop', api=api) as s:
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
        api.held.release()
        visible_text(progress, 'SINCRONIZADO · 100%')
        visible_text(summary, '1 sincronizados · 0 pendentes · 1 falhas')
        retry.get_by_role('button', name='Tentar novamente').click()
        visible_text(retry, 'SINCRONIZADO · 100%')
        visible_text(summary, '2 sincronizados · 0 pendentes · 0 falhas')
        assert api.calls['progress.txt'] == ['reserve', 'start', 'bytes 0-262143/524288', 'bytes 262144-524287/524288']
        assert api.calls['retry.txt'] == ['reserve', 'start', 'bytes 0-14/15', 'bytes */15', 'bytes 0-14/15']
        s.assert_clean()
        print('desktop progress and retry')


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


if __name__ == '__main__':
    with sync_playwright() as pw, Harness(pw) as harness:
        batch(harness)
        recovery(harness)
