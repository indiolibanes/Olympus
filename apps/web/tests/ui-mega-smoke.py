"""Exercise the built MEGA explorer with local encrypted test nodes."""

import re
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from support.rhea_harness import Harness, MEGA_API, VIEWPORTS, fixture
from support.ui_helpers import Held, no_horizontal_overflow, tab_to, visible_text

DATA = fixture('mega.json')
KEY = DATA['mega_key']
LINK = 'https://mega.nz/folder/AAAAAAAA#' + KEY
FAILURE = 'Não foi possível abrir a pasta'
ENDPOINT = MEGA_API + 'cs'
REPLY = {'Access-Control-Allow-Origin': '*'}


class Gateway:
    def __init__(self):
        self.calls = []
        self.mode = 'ok'
        self.held = Held()

    def __call__(self, route):
        request = route.request
        url = urlsplit(request.url)
        query = parse_qs(url.query, keep_blank_values=True)
        assert url.path == '/cs' and set(query) == {'id', 'n'} and query['n'] == ['AAAAAAAA']
        assert request.method == 'POST' and request.post_data_json == [{'a': 'f', 'c': 1, 'ca': 1, 'r': 1}]
        assert 'referer' not in request.headers and 'cookie' not in request.headers
        self.calls.append(self.mode)
        nodes = [dict(n) for n in DATA['mega_nodes']]
        if self.mode == 'empty':
            nodes = nodes[:1]
        elif self.mode == 'many':
            root, _, file = nodes
            nodes = [root, *(dict(file, h=f'FILE{i:04d}', p=root['h']) for i in range(53))]
        elif self.mode == 'long':
            for node, attribute in zip(nodes[1:], DATA['long_attributes']):
                node['a'] = attribute
        elif self.mode == 'error':
            return route.fulfill(json=[-9], headers=REPLY)
        elif self.mode == 'offline':
            # Never continue an external request, including while Chromium is offline.
            return route.abort('internetdisconnected')
        respond = self.held.hold if self.mode == 'held' else None
        if respond:
            return respond(route, json=[{'f': nodes}], headers=REPLY)
        route.fulfill(json=[{'f': nodes}], headers=REPLY)


def sdk_loaded(s):
    return any('/main.browser-es.' in r['url'] for r in s.requests)


def disconnect(s):
    p = s.page
    p.locator('#mega-disconnect').click()
    expect(p.locator('#mega-link')).to_be_focused()
    expect(p.locator('#mega-files li')).to_have_count(0)
    assert p.locator('#mega-open').get_attribute('href') is None
    assert KEY not in p.url and all(KEY not in r['url'] for r in s.requests)
    assert p.evaluate("key => !JSON.stringify(localStorage).includes(key) && "
                      "Object.keys(localStorage).every(k => !k.startsWith('rhea.mega'))", KEY)


def exercise(s, gateway):
    p = s.page
    p.goto(s.harness.base + '/olympus/mega/')
    field, submit = p.locator('#mega-link'), p.locator('#mega-load')
    status, heading = p.locator('#mega-status'), p.locator('#mega-folder-name')
    expect(field).to_be_enabled()
    expect(p.locator('#mega-explorer')).to_be_hidden()
    assert not gateway.calls and not sdk_loaded(s)
    field.fill(LINK.replace('mega.nz', 'example.test'))
    submit.click()
    visible_text(status, 'Use o link completo')
    assert not gateway.calls and not sdk_loaded(s)
    field.fill(LINK.replace(KEY, 'A' * 22))
    submit.click()
    visible_text(status, FAILURE)
    assert gateway.calls == ['ok'] and sdk_loaded(s)

    gateway.mode = 'error'
    field.fill(LINK)
    submit.click()
    visible_text(status, FAILURE)
    assert gateway.calls[-1] == 'error'
    gateway.mode = 'held'
    field.focus()
    p.keyboard.press('Tab')
    expect(submit).to_be_focused()
    with p.expect_request(ENDPOINT + '?*'):
        p.keyboard.press('Enter')
    visible_text(status, 'Carregando a pasta compartilhada')
    expect(submit).to_be_disabled()
    gateway.held.release()
    expect(heading).to_have_text('Pasta de teste')
    expect(heading).to_be_focused()
    expect(field).to_have_value('')
    visible_text(p.locator('#mega-files button'), 'Mídia')
    tab_to(p, '#mega-files button')
    p.keyboard.press('Enter')
    expect(heading).to_have_text('Mídia')
    expect(p.locator('#mega-open')).to_have_attribute('href', LINK + '/folder/BBBBBBBB')
    file = p.locator('#mega-files a')
    expect(file).to_have_attribute('href', LINK + '/file/CCCCCCCC')
    visible_text(file, '<b>Vídeo de teste</b>.mp4')
    expect(file.locator('b')).to_have_count(0)
    search = p.locator('#mega-search')
    search.fill('video')
    expect(file).to_be_visible()
    search.fill('ausente')
    visible_text(status, 'Nenhum item encontrado.')
    expect(file).to_have_count(0)
    tab_to(p, '#mega-breadcrumbs button', 'Shift+Tab')
    p.keyboard.press('Enter')
    expect(heading).to_have_text('Pasta de teste')
    disconnect(s)

    gateway.mode = 'empty'
    field.fill(LINK)
    submit.click()
    visible_text(status, 'Nenhum item disponível nesta pasta.')
    expect(p.locator('#mega-files li')).to_have_count(0)
    disconnect(s)

    gateway.mode = 'long'
    field.fill(LINK)
    submit.click()
    folder = p.locator('#mega-files button')
    visible_text(folder, 'D' * 200)
    no_horizontal_overflow(p)
    folder.click()
    visible_text(file, 'F' * 200)
    no_horizontal_overflow(p)
    disconnect(s)

    gateway.mode = 'offline'
    s.expected_failures.append((re.escape(ENDPOINT) + r'[?].+', 'net::ERR_INTERNET_DISCONNECTED'))
    s.context.set_offline(True)
    assert p.evaluate('!navigator.onLine')
    field.fill(LINK)
    submit.click()
    visible_text(status, FAILURE)
    assert gateway.calls == ['ok', 'error', 'held', 'empty', 'long', 'offline']
    assert KEY not in p.url and all(KEY not in r['url'] for r in s.requests)
    s.assert_clean()


def pagination_and_cancellation(s, gateway):
    p = s.page
    p.goto(s.harness.base + '/olympus/mega/')
    field = p.locator('#mega-link')
    submit = p.locator('#mega-load')
    status = p.locator('#mega-status')
    links = p.locator('#mega-files a')
    more = p.locator('#mega-more')

    gateway.mode = 'many'
    field.fill(LINK)
    submit.click()
    expect(links).to_have_count(50)
    expect(status).to_have_text('50 de 53 itens')
    more.press('Enter')
    expect(links).to_have_count(53)
    expect(links.nth(50)).to_be_focused()
    expect(more).to_be_hidden()
    expect(status).to_have_text('53 itens')

    p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))")
    expect(field).to_have_value('')
    expect(links).to_have_count(0)
    assert p.locator('#mega-open').get_attribute('href') is None

    # A response that arrives after cancellation must leave the reset form intact.
    p.evaluate("""() => {
        const fetchOriginal = window.fetch;
        window.fetch = (url, options) => fetchOriginal(url, { ...options, signal: undefined });
    }""")
    gateway.mode = 'held'
    field.fill(LINK)
    with p.expect_request(ENDPOINT + '?*'):
        submit.click()
    expect(p.locator('#mega-cancel')).to_be_visible()
    p.locator('#mega-cancel').click()
    gateway.held.release()
    p.wait_for_load_state('networkidle')
    expect(p.locator('#mega-explorer')).to_be_hidden()
    expect(status).to_be_empty()
    expect(field).to_have_value('')
    expect(field).to_be_focused()
    expect(submit).to_be_enabled()
    assert KEY not in p.content() and all(KEY not in request['url'] for request in s.requests)
    assert p.evaluate("key => !JSON.stringify(localStorage).includes(key) && "
                      "!JSON.stringify(sessionStorage).includes(key)", KEY)
    s.assert_clean()


if __name__ == '__main__':
    with sync_playwright() as pw, Harness(pw) as harness:
        for viewport in VIEWPORTS:
            with harness.scenario('MEGA', viewport, mocks={ENDPOINT + '?': Gateway()}) as scenario:
                exercise(scenario, scenario.mocks[ENDPOINT + '?'])
            with harness.scenario('MEGA pagination and cancellation', viewport,
                                  mocks={ENDPOINT + '?': Gateway()}) as scenario:
                pagination_and_cancellation(scenario, scenario.mocks[ENDPOINT + '?'])
            print(viewport, 'MEGA passed')
