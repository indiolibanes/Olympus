"""Exercise synthetic Drive states in built pages. Run after npm run build."""

from urllib.parse import parse_qsl, urlsplit

from playwright.sync_api import expect, sync_playwright

from support.rhea_harness import Harness, VIEWPORTS

WORKSPACE = ('/rhea', '/rhea/arquivos')
FOLDER = 'application/vnd.google-apps.folder'
ROOT = dict(id='synthetic-root', name='RHEA', mimeType=FOLDER, size=None)
ERROR = 'O recurso não está disponível no Drive.'
NAMES = ('F' * 196 + '.jpg', 'D' * 200)


def items():
    file, folder = NAMES
    return [dict(id='sample-file', name=file, mimeType='image/jpeg', version='10'),
            dict(id='sample-folder', name=folder, mimeType=FOLDER)]


class Drive:
    """Intercept a single listing on demand. Release slow replies only after checking the UI."""

    def __init__(self, case):
        self.case = case
        self.status_calls = 0
        self.mode = 'empty'
        self.pending = None
        self.events = []

    def __call__(self, action, route, request):
        if request.method != 'GET' or self.case == 'disconnected':
            return False
        if action == 'status':
            self.status_calls += 1
            if self.case == 'renewal' and self.status_calls == 1:
                route.fulfill(status=503, json={'code': 'drive_refresh_pending'})
            else:
                route.fulfill(json=dict(drive=True, queueOwner='synthetic-actor', accountId='test-account',
                                        account='Test Drive', persistentDrive=True, persistentSession=True,
                                        sessionState='connected'))
            return True
        if action == 'mcp-plans':
            route.fulfill(json={'plans': []})
            return True
        if action != 'files':
            return False
        body = dict(files=[], folderId=ROOT['id'], breadcrumbs=[ROOT], page='')
        return self.listing(route, body)

    def listing(self, route, body):
        mode = self.mode
        self.events.append(mode)
        self.mode = 'empty'
        if mode == 'offline':
            # A fulfilled mock bypasses Chromium's offline network stack.
            route.continue_()
        elif mode == 'error':
            route.fulfill(status=404, json={'error': ERROR})
        elif mode == 'loading':
            assert self.pending is None
            self.pending = (route, body)
        else:
            route.fulfill(json=body)
        return True

    def result(self, body):
        return items()

    def release(self):
        route, body = self.pending
        self.pending = None
        route.fulfill(json={**body, 'files': self.result(body)})


def tab_to(page, selector, key="Tab"):
    for _ in range(50):
        page.keyboard.press(key)
        if page.evaluate('selector => document.activeElement.matches(selector)', selector):
            expect(page.locator(':focus')).to_be_visible()
            return
    raise AssertionError(f'Tab did not reach {selector}')


def keyboard(page):
    tab_to(page, 'nav a[href="#explorador"]')
    page.keyboard.press('Tab')
    expect(page.locator('nav a[href="#assistente"]:visible')).to_be_focused()
    tab_to(page, '#enviar > summary')
    page.keyboard.press('Enter')
    tab_to(page, '#pick')
    tab_to(page, 'nav a[href="#assistente"]', 'Shift+Tab')
    page.keyboard.press('Enter')
    expect(page.locator('#assistente')).to_be_visible()
    expect(page.locator('#explorador')).to_be_hidden()


def visible_text(locator, text):
    expect(locator).to_be_visible()
    expect(locator).to_contain_text(text)


def check_listing(scenario, drive, status, refresh, empty, names, loading, offline):
    page = scenario.page
    visible_text(empty, 'Esta pasta está vazia.')
    expect(refresh).to_be_visible()
    expect(refresh).to_be_enabled()
    drive.mode = drive.case
    if drive.case == 'offline':
        scenario.context.set_offline(True)
        assert page.evaluate('!navigator.onLine')
        with page.expect_event('requestfailed', predicate=lambda req: req.failure == 'net::ERR_INTERNET_DISCONNECTED'):
            refresh.click()
        visible_text(status, offline)
    elif drive.case == 'error':
        refresh.click()
        visible_text(status, ERROR)
        expect(refresh).to_be_enabled()
        refresh.click()
        visible_text(empty, 'Esta pasta está vazia.')
        expect(status).not_to_contain_text(ERROR)
        assert drive.events[-2:] == ['error', 'empty']
    elif drive.case == 'loading':
        refresh.click()
        visible_text(status, loading)
        assert drive.pending
        drive.release()
        for selector, name in zip(names, NAMES):
            expect(page.locator(selector).get_by_text(name, exact=True)).to_be_visible()
        expect(status).not_to_contain_text(loading)
        assert page.evaluate('document.scrollingElement.scrollWidth <= document.scrollingElement.clientWidth')
    assert drive.case in drive.events


def workspace(scenario, drive):
    page = scenario.page
    status = page.locator('#explorer-status')
    account = page.locator('#drive-status')
    if drive.case == 'disconnected':
        visible_text(account, 'Conecte sua conta Google')
        visible_text(status, 'Conecte sua conta Google')
        expect(page.locator('#drive-connect')).to_be_visible()
        return
    if drive.case == 'renewal':
        visible_text(account, 'Renovando a conexão com o Google Drive')
        visible_text(account, 'Conta conectada automaticamente')
        assert drive.status_calls == 2
    visible_text(status, 'Nenhum item encontrado nesta pasta.')
    if drive.case == 'keyboard':
        keyboard(page)
        return
    if drive.case != 'renewal':
        check_listing(scenario, drive, status, page.locator('#explorer-refresh'),
                      page.locator('#explorer-files'), ['#explorer-files'] * 2,
                      'Consultando o Google Drive', 'Não foi possível alcançar a API da RHEA')


class MobileDrive(Drive):
    """Model the initial session, Illusts discovery and the selected folder."""

    def __call__(self, action, route, request):
        if action != 'mobile-drive' or request.method != 'GET':
            return False
        self.status_calls += 1
        if self.case == 'disconnected':
            return False
        params = dict(parse_qsl(urlsplit(request.url).query))
        folder = params.get('folder', 'root')
        body = dict(configured=True, connected=True, account='cloud-account', name='Test Drive',
                    folder=dict(id=folder, name={'library': 'Illusts', 'collection': 'Shaft'}.get(folder, folder)), files=[], next='')
        if params.get('search') == 'Illusts':
            body.update(folder=None, files=[dict(id='library', name='Illusts', mimeType=FOLDER, parent='root')])
        elif folder == 'library':
            body['files'] = [dict(id='collection', name='Shaft', mimeType=FOLDER, parent=folder)]
        elif folder in ('root', 'collection'):
            return self.listing(route, body)
        else:
            return False
        route.fulfill(json=body)
        return True

    def result(self, body):
        # Collection listings filter by parent and image eligibility, as in the Shaft smoke.
        file, folder = items()
        parent = body['folder']['id']
        return [dict(file, parent=parent, image=True), dict(folder, parent=parent)]


def explorer(scenario, drive):
    page = scenario.page
    collection = '/iris/acervo' in urlsplit(page.url).path
    if drive.case == 'disconnected':
        visible_text(page.locator('#gd-connect'), 'Autorizar acesso ao Drive completo')
        expect(page.locator('#gd-app')).to_be_hidden()
        expect(page.locator('#gd-retry')).to_be_hidden()
        expect(page.locator('#gd-retry')).to_be_enabled()
        assert drive.status_calls > 0
        return
    expect(page.locator('#gd-app')).to_be_visible()
    if drive.case == 'keyboard':
        tab_to(page, 'nav a[href="/rhea/arquivos"]')
        target = '[data-collection="Shaft"]' if collection else '[data-view="shared"]'
        tab_to(page, '#gd-rail ' + target)
        page.keyboard.press('Enter')
        visible_text(page.locator('#gd-trail'), 'Shaft' if collection else 'Compartilhados comigo')
        visible_text(page.locator('#gd-files'), 'Esta pasta está vazia.')
        return
    if collection:
        page.locator('#gd-folders .gd-open').filter(has_text='Shaft').click()
    check_listing(scenario, drive, page.locator('#gd-status'), page.locator('#gd-refresh'),
                  page.locator('#gd-files'), ['#gd-files', '#gd-folders'],
                  'Carregando…', 'Não foi possível alcançar a RHEA. Confira a conexão.')


def run(harness, routes, check, cases, api=Drive):
    for viewport in VIEWPORTS:
        for path in routes:
            for case in cases:
                name = f'{path} {case}'
                print(viewport, name, flush=True)
                drive = api(case)
                with harness.scenario(name, viewport, api=drive) as scenario:
                    scenario.page.goto(harness.base + path + '/')
                    check(scenario, drive)
                    scenario.assert_clean()


if __name__ == '__main__':
    with sync_playwright() as playwright, Harness(playwright) as harness:
        run(harness, WORKSPACE, workspace, ('disconnected', 'loading', 'error', 'offline', 'renewal', 'keyboard'))
        run(harness, ('/rhea/gdrive', '/rhea/iris/acervo'), explorer,
            ('disconnected', 'loading', 'error', 'offline', 'keyboard'), MobileDrive)
    print('ui-states-smoke passed at 390 and 1200 px')
