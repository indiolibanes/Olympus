"""Synthetic built-page Íris checks. Run from apps/web after npm run build."""
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from support.rhea_harness import API, Harness, VIEWPORTS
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
        self.held = Held()
        self.scans = []

    def __call__(self, action, route, request):
        query = urlsplit(request.url).query
        if request.method == 'GET' and (action, query) in {
            ('mobile-drive', 'list=&folder=root'), ('operations', ''),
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
    response = p.goto(s.harness.base + '/rhea/iris/')
    assert response.status == 200
    expect(p.locator('#iris-url')).to_be_enabled()
    expect(p.locator('#iris-shaft-title')).to_be_visible()
    return p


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
                label = p.locator('#iris-grid .iris-file')
                expect(label).to_have_text(LONG[:10] + '…' + LONG[-16:])
                expect(label).to_have_attribute('title', LONG)
                expect(p.get_by_role('textbox', name='Nome no ZIP para ' + LONG, exact=True)).to_be_visible()
                tab_to(p, '#iris-select')
                p.keyboard.press('Space')
                expect(p.locator('#iris-grid input[type=checkbox]')).to_be_checked()
                tab_to(p, '#iris-grid input[type=text]')
                p.keyboard.insert_text('Synthetic')
                expect(p.locator('#iris-grid input[type=text]')).to_have_value('Synthetic')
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


if __name__ == '__main__':
    with sync_playwright() as pw, Harness(pw) as harness:
        for viewport in VIEWPORTS:
            states(harness, viewport)
