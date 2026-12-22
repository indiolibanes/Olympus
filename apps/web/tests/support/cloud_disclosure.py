"""Workspace full Drive disclosure, distinct from the standalone Drive explorer."""

import re
from urllib.parse import parse_qsl, urlsplit

from playwright.sync_api import expect

from .rhea_harness import STORAGE, VIEWPORTS
from .ui_helpers import Held, offline_listing, no_horizontal_overflow

NAME = 'Teste <b> & β.png'
ROOT = dict(id='root', name='Meu Drive')
SUB = dict(id='sub', name='Pasta í', mimeType='application/vnd.google-apps.folder', version='4')
TARGET = dict(account='alpha', folder='root', fileId='x', version='9')
FILES = [SUB, dict(id='x', name=NAME, size='4560', mimeType='image/png', version='9'),
         dict(id='shortcut', name='Link', mimeType='application/vnd.google-apps.shortcut', version='1'),
         dict(id='long', name='D' * 200, mimeType='image/png')]


class FullDrive:
    def __init__(self):
        self.account = 'alpha'
        self.reads, self.writes = [], []
        self.hold = False
        self.pending = Held()
        self.fault = None

    def __call__(self, action, route, request):
        if not action.startswith('mobile-drive'):
            return False
        assert 'x-rhea-account' not in request.headers
        if action == 'mobile-drive':
            assert request.method == 'GET'
            params = parse_qsl(urlsplit(request.url).query, keep_blank_values=True)
            assert [key for key, _ in params] == ['list', 'folder', 'search', 'page']
            one, folder, search, token = (value for _, value in params)
            assert one == '1'
            self.reads.append((folder, search, token))
            data = dict(connected=bool(self.account), account=self.account, name='Test Drive',
                        folder=None if search else ROOT if folder == 'root' else SUB,
                        files=[] if search or token or folder == 'sub' else FILES,
                        next='' if token else 'p+2')
        else:
            assert request.method == 'POST' and request.headers['content-type'] == 'application/json'
            self.writes.append((action, request.post_data_json))
            data = dict(ok=True)
        if self.fault == 'offline':
            self.fault = None
            route.continue_()
            return True
        answer = self.fault or dict(json=data)
        self.fault = None
        if self.hold:
            self.hold = False
            return self.pending.hold(route, **answer)
        route.fulfill(**answer)
        return True


RECEIPTS = """async name => {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open(name)
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const read = db.transaction('journal').objectStore('journal').get(['drive', 'alpha'])
      read.onsuccess = () => resolve(read.result?.actions.map(a => a.receipts))
      read.onerror = () => reject(read.error)
    })
  } finally { db.close() }
}"""
CHUNK = re.compile(r'.*/_astro/CloudListing\.[\w-]+\.js$')


def settle(page):
    # Let native close events and their queued request callbacks run.
    page.evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))')


def lifecycle(page, api):
    l = page.locator
    status = l('#cloud-status')
    assert not api.reads
    api.fault = dict(status=503, json=dict(configured=False))
    l('#cloud-browser > summary').click()
    expect(status).to_contain_text('precisa ser configurado')
    expect(l('#cloud-connect')).to_be_hidden()
    api.account = ''
    l('#cloud-retry').click()
    expect(l('#cloud-connect')).to_be_visible()
    expect(l('#cloud-retry')).to_be_hidden()
    api.account, api.hold = 'alpha', True
    l('#cloud-browser > summary').click()
    expect(l('#cloud-browser')).not_to_have_attribute('open', '')
    l('#cloud-browser > summary').click()
    expect(status).to_have_text('Consultando o Meu Drive…')
    expect(l('#cloud-items .fx-skeleton')).to_have_count(5)
    api.pending.release()
    expect(l('#cloud-items [data-pick]')).to_have_count(1)
    expect(l('#cloud-items .fx-btn')).to_have_count(4)
    expect(l('[data-file-id=x] bdi')).to_have_text(NAME)
    no_horizontal_overflow(page)
    l('#cloud-next').click()
    expect(l('#cloud-items')).to_have_text('Esta pasta está vazia.')
    assert api.reads == [('root', '', '')] * 3 + [('root', '', 'p+2')]
    api.hold = True
    search = l('#cloud-search input')
    search.fill('  lento  ')
    with page.expect_request('**/mobile-drive?*'):
        search.press('Enter')
    expect(l('#cloud-items .fx-skeleton')).to_have_count(5)
    search.fill(' β & <> ')
    search.press('Enter')
    expect(l('#cloud-items')).to_have_text('Nenhum resultado para “β & <>”.')
    with page.expect_event('requestfinished', predicate=lambda r: 'search=lento' in r.url):
        api.pending.release()
    settle(page)
    expect(status).to_have_text('Busca por “β & <>” · Test Drive · Nenhum item nesta página')
    assert api.reads[-2:] == [('root', 'lento', ''), ('root', 'β & <>', '')]
    expect(l('#cloud-trail [aria-current]')).to_have_count(0)
    l('#cloud-trail button').click()
    expect(l('#cloud-trail [aria-current=location]')).to_have_text('Meu Drive')
    pick = l('#cloud-items [data-pick]')
    pick.click()
    expect(pick).to_have_attribute('aria-pressed', 'true')
    expect(l('#cloud-items [data-selected]')).to_have_count(1)
    api.account = 'other'
    l('#cloud-items [data-openable] .fx-meta').click()
    expect(l('#cloud-trail [aria-current]')).to_have_text('Pasta í')
    expect(l('#cloud-bar')).to_be_hidden()
    expect(l('#cloud-move')).to_be_hidden()
    assert not api.writes


def dialogs(page, api):
    l = page.locator
    rename = l('[data-file-id=x] button').first
    field, confirm = l('#cloud-dialog-name'), l('#cloud-dialog-confirm')
    for dismiss in ('Escape', 'cancel', 'backdrop', 'unchanged'):
        rename.press('Enter')
        expect(field).to_be_focused()
        assert field.evaluate('i => i.value.slice(i.selectionStart, i.selectionEnd)') == NAME
        if dismiss == 'Escape':
            page.keyboard.press('Escape')
        elif dismiss == 'cancel':
            l('#cloud-dialog-cancel').click()
        elif dismiss == 'backdrop':
            page.mouse.click(1, 1)
        else:
            confirm.click()
        expect(rename).to_be_focused()
        settle(page)
        assert not api.writes
    rename.click()
    field.fill('   Nova β  ')
    api.hold = True
    with page.expect_request('**/mobile-drive-rename'):
        confirm.click()
    rename.click()
    expect(l('#cloud-dialog')).to_be_hidden()
    l('#cloud-disconnect').click()
    l('#cloud-items [data-pick]').click()
    expect(l('#cloud-bar')).to_be_hidden()
    assert api.writes == [('mobile-drive-rename', dict(TARGET, name='Nova β'))]
    with page.expect_request('**/mobile-drive?*'):
        api.pending.release()
    pick = l('#cloud-items [data-pick]')
    expect(pick).to_be_visible()
    pick.click()
    l('#cloud-items button.fx-name').click()
    move = l('#cloud-move')
    move.click()
    expect(field).to_be_hidden()
    l('#cloud-dialog-cancel').click()
    expect(move).to_be_focused()
    settle(page)
    assert api.writes == [('mobile-drive-rename', dict(TARGET, name='Nova β'))]
    move.click()
    expect(l('#cloud-dialog-note')).to_have_text(f'Mover “{NAME}” para “Pasta í”?')
    api.fault = dict(status=409, json=dict(error='Versão antiga'))
    confirm.click()
    expect(l('#cloud-status')).to_have_text('Versão antiga')
    expect(move).to_be_enabled()
    move.click()
    confirm.click()
    expect(l('#cloud-bar')).to_be_hidden()
    expect(l('#cloud-trail [aria-current]')).to_have_text('Pasta í')
    assert api.reads == [('root', '', '')] * 2 + [('sub', '', '')] * 2
    assert api.writes[1:] == [('mobile-drive-move', dict(TARGET, name=NAME, destination='sub'))] * 2
    activity = l('[data-activity=drive]')
    expect(activity.get_by_role('button', name='Movimentação no Meu Drive', exact=True)).to_have_count(2)
    receipts = page.evaluate(RECEIPTS, STORAGE + '-activity')
    assert len(receipts) == 2
    for group in receipts:
        receipt, = group
        assert (receipt['key'], receipt['name'], receipt['fromId'], receipt['toId']) == ('x', NAME, 'root', 'sub')
    assert sorted(group[0]['result'] for group in receipts) == ['confirmed', 'failed']
    assert next(group[0] for group in receipts if group[0]['result'] == 'failed')['note'] == 'Versão antiga'
    api.account = ''
    l('#cloud-disconnect').click()
    expect(l('#cloud-connect')).to_be_visible()
    assert api.writes[-1] == ('mobile-drive-disconnect', {})
    assert api.reads[-1] == ('root', '', '')


def races(page, api):
    """Change the state behind a modal synthetically to exercise close-time guards."""
    l = page.locator
    confirm = l('#cloud-dialog-confirm')
    for change in ('cancel', 'navigate'):
        l('#cloud-items [data-pick]').click()
        l('#cloud-items button.fx-name').click()
        l('#cloud-move').click()
        expect(confirm).to_be_visible()
        if change == 'cancel':
            l('#cloud-cancel').dispatch_event('click')
        else:
            l('#cloud-trail button').first.dispatch_event('click')
            expect(l('#cloud-trail [aria-current]')).to_have_text('Meu Drive')
        confirm.click()
        expect(l('#cloud-dialog')).to_be_hidden()
        settle(page)
        assert not api.writes
        if change == 'cancel':
            l('#cloud-trail button').first.click()
        else:
            l('#cloud-cancel').click()
        expect(l('#cloud-items [data-pick]')).to_have_attribute('aria-pressed', 'false')
        assert not api.writes

    # A rename may complete after the user has opened another folder.
    l('[data-file-id=x] button').first.click()
    l('#cloud-dialog-name').fill('Test')
    api.hold = True
    with page.expect_request('**/mobile-drive-rename'):
        confirm.click()
    l('#cloud-items button.fx-name').click()
    expect(l('#cloud-trail [aria-current]')).to_have_text('Pasta í')
    before = api.reads.copy()
    with page.expect_event('requestfinished', predicate=lambda r: 'mobile-drive-rename' in r.url):
        api.pending.release()
    settle(page)
    # The post-write lock has to clear, without reloading a different location.
    l('#cloud-trail button').first.click()
    l('#cloud-items [data-pick]').click()
    expect(l('#cloud-bar')).to_be_visible()
    assert api.reads == before + [('root', '', '')]
    assert api.writes == [('mobile-drive-rename', dict(TARGET, name='Test'))]


def guards(scenario, api, path):
    """Each generation check on its own: a superseded read, import or error must not reach the newer page."""
    harness, p = scenario.harness, scenario.page
    l = p.locator
    status = l('#cloud-status')
    held = Held()

    def chunk(route):
        if held.route is None and not hasattr(held, 'done'):
            held.done = True
            return held.hold(route)
        return route.continue_()

    # A listing whose renderer arrives after a newer denied read must not mount over it.
    p.route(CHUNK, chunk)
    p.goto(harness.base + path + '?cloud-drive=connected#explorador')
    expect(l('#cloud-explorer')).to_be_visible()
    expect(status).to_have_text('Consultando o Meu Drive…')
    api.fault = dict(status=403, json={})
    search = l('#cloud-search input')
    search.fill('q')
    search.press('Enter')
    expect(status).to_have_text('Esta sessão não tem acesso ao Meu Drive.')
    route, held.route = held.route, None
    with p.expect_response(CHUNK):
        route.continue_()
    settle(p)
    expect(l('#cloud-items .fx-row')).to_have_count(0)
    expect(status).to_have_text('Esta sessão não tem acesso ao Meu Drive.')
    l('#cloud-retry').click()
    expect(l('#cloud-items [data-pick]')).to_have_count(1)

    # A late error after a newer result.
    api.fault, api.hold = dict(status=500, json=dict(error='Erro tardio')), True
    with p.expect_request('**/mobile-drive?*folder=sub*'):
        l('#cloud-items button.fx-name').click()
    search.fill('novo')
    search.press('Enter')
    done = 'Busca por “novo” · Test Drive · Nenhum item nesta página'
    expect(status).to_have_text(done)
    with p.expect_event('requestfinished', predicate=lambda r: 'folder=sub' in r.url):
        api.pending.release()
    settle(p)
    expect(status).to_have_text(done)
    expect(l('#cloud-retry')).to_be_hidden()

    # A late disconnected read after a newer connected result.
    l('#cloud-trail button').click()
    expect(l('#cloud-items [data-pick]')).to_have_count(1)
    accounts = []
    p.expose_function('cloudAccount', lambda account: accounts.append(account))
    p.evaluate("document.addEventListener('rhea:activity-account', e => cloudAccount(e.detail.account))")
    api.account, api.hold = '', True
    with p.expect_request('**/mobile-drive?*folder=sub*'):
        l('#cloud-items button.fx-name').click()
    api.account = 'alpha'
    search.fill('novo')
    search.press('Enter')
    expect(status).to_have_text(done)
    with p.expect_event('requestfinished', predicate=lambda r: 'folder=sub' in r.url):
        api.pending.release()
    settle(p)
    expect(status).to_have_text(done)
    expect(l('#cloud-items')).to_have_text('Nenhum resultado para “novo”.')
    expect(l('#cloud-explorer')).to_be_visible()
    expect(l('#cloud-connect')).to_be_hidden()
    assert accounts == ['alpha'], accounts

    # Teardown closes an open dialog without sending it.
    p.goto(harness.base + path + '?cloud-drive=connected#explorador')
    rename = l('[data-file-id=x] button').first
    rename.click()
    l('#cloud-dialog-name').fill('Nunca enviado')
    p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted: false}))")
    expect(l('#cloud-dialog')).to_be_hidden()
    settle(p)
    assert not api.writes


def renderer(scenario, api, path):
    """Retry may reuse a cached failure. A fresh document can request the listing again."""
    hint = 'Não foi possível exibir os arquivos do Meu Drive. Tente novamente. Se o problema persistir, recarregue a página.'
    harness, p = scenario.harness, scenario.page
    l = p.locator
    attempts = []

    def chunk(route):
        attempts.append(route.request.url)
        return route.abort('failed') if len(attempts) == 1 else route.continue_()

    p.route(CHUNK, chunk)
    scenario.expected_failures.append((CHUNK.pattern, 'net::ERR_FAILED'))
    p.goto(harness.base + path + '?cloud-drive=connected#explorador')
    expect(l('#cloud-status')).to_have_text(hint)
    expect(l('#cloud-retry')).to_be_visible()
    expect(l('#cloud-items .fx-row')).to_have_count(0)
    l('#cloud-retry').click()
    picks = l('#cloud-items [data-pick]')
    expect(picks.or_(l('#cloud-retry:visible'))).to_have_count(1)
    settle(p)
    if len(attempts) == 2:
        expect(picks).to_have_count(1)
    else:
        assert len(attempts) == 1, attempts
        expect(l('#cloud-status')).to_have_text(hint)
        expect(l('#cloud-items .fx-row')).to_have_count(0)
        p.reload()
        if not l('#cloud-browser').evaluate('panel => panel.open'):
            l('#cloud-browser > summary').click()
        expect(picks).to_have_count(1)
        assert len(attempts) == 2, attempts
    expect(l('#cloud-retry')).to_be_hidden()
    expect(l('#cloud-status')).not_to_have_text(hint)
    assert not api.writes


def abort(scenario, api, path):
    """Ending the page lifetime during a sent move leaves the outcome unknown: record no receipt.
    A page kept for the back-forward cache keeps its lifetime and records the confirmed move."""
    harness, p = scenario.harness, scenario.page
    l = p.locator
    scenario.expected_failures.append((r'.*/mobile-drive-move', 'net::ERR_ABORTED'))
    for persisted in ('false', 'true'):
        p.goto(harness.base + path + '?cloud-drive=connected&lifetime=' + persisted + '#explorador')
        l('#cloud-items [data-pick]').click()
        l('#cloud-items button.fx-name').click()
        expect(l('#cloud-trail [aria-current]')).to_have_text('Pasta í')
        l('#cloud-move').click()
        api.hold = True
        with p.expect_request('**/mobile-drive-move'):
            l('#cloud-dialog-confirm').click()
        p.evaluate('persisted => dispatchEvent(new PageTransitionEvent(\'pagehide\', {persisted}))', persisted == 'true')
        settle(p)
        api.pending.release()
        settle(p)
        if persisted == 'true':
            expect(l('#cloud-bar')).to_be_hidden()
    receipts = p.evaluate(RECEIPTS, STORAGE + '-activity')
    assert [[receipt['result'] for receipt in group] for group in receipts] == [['confirmed']], receipts


def check_disclosure(harness):
    for width in VIEWPORTS:
        for path in ('/olympus/', '/olympus/arquivos/'):
            for flow in ('states', 'dialogs', 'races', 'retry', 'guards', 'renderer', 'abort'):
                name = f'{path} cloud {flow}'
                print(width, name, flush=True)
                api = FullDrive()
                with harness.scenario(name, width, api=api) as s:
                    p = s.page
                    if flow in ('guards', 'renderer', 'abort'):
                        dict(guards=guards, renderer=renderer, abort=abort)[flow](s, api, path)
                        s.assert_clean()
                        continue
                    suffix = {'states': '', 'dialogs': '&cloud-drive=connected',
                              'races': '&cloud-drive=connected', 'retry': '&cloud-drive=denied'}[flow]
                    p.goto(harness.base + path + '?keep=a' + suffix + '#explorador')
                    expect(p).to_have_url(harness.base + path + '?keep=a#explorador')
                    if flow == 'states':
                        lifecycle(p, api)
                    elif flow == 'dialogs':
                        dialogs(p, api)
                    elif flow == 'races':
                        races(p, api)
                    else:
                        status = p.locator('#cloud-status')
                        expect(status).to_contain_text('não foi concluída')
                        assert not api.reads
                        retry = p.locator('#cloud-retry')
                        p.locator('#cloud-browser > summary').click()
                        expect(p.locator('#cloud-browser')).not_to_have_attribute('open', '')
                        api.fault = 'offline'
                        offline_listing(s, 'mobile-drive', lambda: p.locator('#cloud-browser > summary').click())
                        expect(retry).to_be_visible()
                        s.context.set_offline(False)
                        for code, message in [(401, 'Sua sessão expirou'), (403, 'não tem acesso')]:
                            api.fault = dict(status=code, json={})
                            retry.click()
                            expect(status).to_contain_text(message)
                        retry.click()
                        expect(status).to_have_text('Meu Drive · Test Drive')
                        assert not api.writes
                    s.assert_clean()
