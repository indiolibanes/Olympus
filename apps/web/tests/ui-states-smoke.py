"""Exercise synthetic Drive states in built pages. Run after npm run build."""

from urllib.parse import parse_qsl, urlsplit

from playwright.sync_api import expect, sync_playwright

from support.cloud_disclosure import check_disclosure
from support.rhea_harness import Harness, VIEWPORTS
from support.ui_helpers import Held, no_horizontal_overflow, offline_listing, tab_to, visible_text

WORKSPACE = ('/olympus', '/olympus/arquivos')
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

    endpoint = 'files'

    def __init__(self, case):
        self.case = case
        self.status_calls = 0
        self.mode = 'empty'
        self.pending = Held()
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
            return self.pending.hold(route, json={**body, 'files': self.result(body)})
        else:
            route.fulfill(json=body)
        return True

    def result(self, body):
        return items()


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


def check_listing(scenario, drive, status, refresh, empty, names, loading, offline):
    page = scenario.page
    visible_text(empty, 'Esta pasta está vazia.')
    expect(refresh).to_be_visible()
    expect(refresh).to_be_enabled()
    drive.mode = drive.case
    if drive.case == 'offline':
        offline_listing(scenario, drive.endpoint, refresh.click)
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
        drive.pending.release()
        for selector, name in zip(names, NAMES):
            expect(page.locator(selector).get_by_text(name, exact=True)).to_be_visible()
        expect(status).not_to_contain_text(loading)
        no_horizontal_overflow(page)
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
                      'Consultando o Google Drive', 'Não foi possível alcançar a API do Olympus')


class MobileDrive(Drive):
    """Model the initial session, Illusts discovery and the selected folder."""

    endpoint = 'mobile-drive'
    shared = False

    def __call__(self, action, route, request):
        if action != self.endpoint:
            return False
        self.status_calls += 1
        params = dict(parse_qsl(urlsplit(request.url).query, keep_blank_values=True))
        targets = {k: params[k] for k in ('folder', 'view', 'search') if k in params}
        if request.method != 'GET' or len(targets) != 1:
            return 'unhandled'
        if self.case in ('setup', 'disconnected'):
            if targets != {'folder': 'root'}:
                return 'unhandled'
            if self.case == 'disconnected' and self.status_calls == 2:
                return self.pending.hold(route, json=dict(configured=True, connected=False))
            route.fulfill(json=dict(configured=False, connected=False))
            return True
        if self.shared:
            if targets != {'view': 'shared'}:
                return 'unhandled'
            self.events.append('shared')
        elif 'view' in targets or ('search' in targets and targets['search'] != 'Illusts'):
            return 'unhandled'
        folder = params.get('folder', 'root')
        body = dict(configured=True, connected=True, account='cloud-account', name='Test Drive',
                    folder=dict(id=folder, name={'library': 'Illusts', 'collection': 'Shaft', 'art': 'Illusts'}.get(folder, folder)), files=[], next='')
        if self.shared:
            body['folder'] = None
        elif params.get('search') == 'Illusts':
            body.update(folder=None, files=[dict(id='library', name='Illusts', mimeType=FOLDER, parent='root')])
        elif folder == 'library':
            body['files'] = [dict(id='collection', name='Shaft', mimeType=FOLDER, parent=folder)]
        elif folder == 'collection':
            body['files'] = [dict(id='art', name='Illusts', mimeType=FOLDER, parent=folder)]
        elif folder in ('root', 'art'):
            return self.listing(route, body)
        else:
            return 'unhandled'
        route.fulfill(json=body)
        return True

    def result(self, body):
        # Collection listings filter by parent and image eligibility, as in the Shaft smoke.
        file, folder = items()
        parent = body['folder']['id']
        return [dict(file, parent=parent, image=True), dict(folder, parent=parent)]


def open_collection(page):
    for folder in ('Shaft', 'Illusts'):
        page.locator('#gd-folders .gd-open').filter(has_text=folder).click(timeout=5000)


def explorer(scenario, drive):
    page = scenario.page
    collection = '/iris/acervo' in urlsplit(page.url).path
    if drive.case in ('setup', 'disconnected'):
        retry = page.locator('#gd-retry')
        setup = page.locator('#gd-setup')
        visible_text(setup, 'O acesso completo ao Drive precisa ser configurado neste workspace.')
        visible_text(retry, 'Verificar conexão novamente')
        expect(page.locator('#gd-connect')).to_be_hidden()
        if drive.case == 'setup':
            return
        retry.click()
        expect(retry).to_be_disabled()
        expect(setup).to_be_visible()
        drive.pending.release()
        expect(setup).to_have_text('')
        visible_text(page.locator('#gd-connect'), 'Autorizar acesso ao Drive completo')
        expect(page.locator('#gd-app')).to_be_hidden()
        expect(page.locator('#gd-retry')).to_be_hidden()
        expect(page.locator('#gd-retry')).to_be_enabled()
        assert drive.status_calls == 2
        return
    expect(page.locator('#gd-app')).to_be_visible()
    if drive.case == 'keyboard':
        tab_to(page, 'nav a[href="/olympus/arquivos"]')
        target = '[data-collection="Shaft"]' if collection else '[data-view="shared"]'
        tab_to(page, '#gd-rail ' + target)
        drive.shared = not collection
        page.keyboard.press('Enter')
        visible_text(page.locator('#gd-trail'), 'Shaft' if collection else 'Compartilhados comigo')
        if collection:
            tab_to(page, '#gd-folders .gd-open')
            expect(page.locator(':focus')).to_contain_text('Illusts')
            page.keyboard.press('Enter')
        visible_text(page.locator('#gd-files'), 'Esta pasta está vazia.')
        if not collection:
            assert 'shared' in drive.events, 'Expected view=shared'
        return
    if collection:
        open_collection(page)
    check_listing(scenario, drive, page.locator('#gd-status'), page.locator('#gd-refresh'),
                  page.locator('#gd-files'), ['#gd-files', '#gd-folders'],
                  'Carregando…', 'Não foi possível alcançar o Olympus. Confira a conexão.')



class MetadataDrive(MobileDrive):
    def __init__(self, case):
        super().__init__(case)
        self.previewed = []
        self.applied = []
        self.paused_once = False

    def __call__(self, action, route, request):
        if action != 'mobile-drive-illustration-metadata':
            if action == 'mobile-drive' and dict(parse_qsl(urlsplit(request.url).query)).get('folder') == 'artist-subfolder':
                route.fulfill(json=dict(connected=True, account='cloud-account', next='', files=[
                    dict(id='work-danbooru', name='Danbooru 246.png', image=True, mimeType='image/png',
                         parent='artist-subfolder', version='10')]))
                return True
            return super().__call__(action, route, request)
        data = request.post_data_json
        file_id = data['fileId']
        expected_folder = 'art' if file_id == 'work-pixiv' else 'artist-subfolder'
        assert (data['account'], data['root'], data['folder'], data['version']) == ('cloud-account', 'library', expected_folder, '10')
        if self.case == 'paused-metadata' and file_id == 'work-danbooru' and not self.paused_once:
            self.paused_once = True
            route.fulfill(status=429, json=dict(error='A fonte pediu uma pausa.'))
            return True
        if data['mode'] == 'apply':
            assert data['token'] == file_id + '-review'
            self.applied.append(file_id)
            route.fulfill(json=dict(state='updated', file=dict(id=file_id)))
        else:
            self.previewed.append(file_id)
            pixiv = file_id == 'work-pixiv'
            source = 'https://www.pixiv.net/artworks/1234' if pixiv else 'https://danbooru.donmai.us/posts/246'
            route.fulfill(json=dict(id=file_id, version='10', state='ready', token=file_id + '-review',
                                    name='1234_p1.png' if pixiv else 'Danbooru 246.png',
                                    newName='Lua 1234_p1.png' if pixiv else 'Céu [246].png',
                                    details=dict(source=source, title='Lua' if pixiv else 'Céu', artist='Artista fictício')))
        return True

    def listing(self, route, body):
        if body['folder']['id'] != 'art':
            return super().listing(route, body)
        route.fulfill(json={**body, 'files': self.result(body)})
        return True

    def result(self, body):
        return [dict(id='work-pixiv', name='1234_p1.png', image=True, mimeType='image/png', parent='art', version='10'),
                dict(id='artist-subfolder', name='Artista fictício', mimeType=FOLDER, parent='art')]


def metadata_review(scenario, api):
    page = scenario.page
    trigger = page.get_by_role('button', name='Revisar nomes e metadados')
    expect(trigger).to_be_disabled()
    open_collection(page)
    trigger.click()
    dialog = page.get_by_role('dialog')
    if api.case == 'paused-metadata':
        expect(dialog).to_contain_text('Consulta parcial · 1 de 2')
        assert api.previewed == ['work-pixiv'] and not api.applied
        dialog.get_by_role('button', name='Cancelar').click()
        trigger.click()
    expect(dialog).to_contain_text('Lua 1234_p1.png')
    expect(dialog).to_contain_text('Céu [246].png')
    expect(dialog).to_contain_text('Illusts/Shaft/Illusts/Artista fictício')
    assert api.previewed == ['work-pixiv', 'work-danbooru'] and not api.applied
    dialog.get_by_role('checkbox', name='Danbooru 246.png → Céu [246].png').uncheck()
    dialog.get_by_role('button', name='Aplicar aos selecionados').click()
    visible_text(page.locator('#gd-recog-status'), '1 arquivo atualizado.')
    assert api.applied == ['work-pixiv']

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
        check_disclosure(harness)
        run(harness, WORKSPACE, workspace, ('disconnected', 'loading', 'error', 'offline', 'renewal', 'keyboard'))
        run(harness, ('/olympus/gdrive', '/olympus/iris/acervo'), explorer,
            ('setup', 'disconnected', 'loading', 'error', 'offline', 'keyboard'), MobileDrive)
        run(harness, ('/olympus/iris/acervo',), metadata_review, ('metadata', 'paused-metadata'), MetadataDrive)
    print('ui-states-smoke passed at 390 and 1200 px')
