"""Built Library flows. Run from apps/web after npm run build."""
import re
from contextlib import contextmanager
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from support.rhea_harness import API, Harness, VIEWPORTS
from support.ui_helpers import Held, no_horizontal_overflow, offline_listing, tab_to, visible_text


class Library:
    """Only accept the read operations and explicit transitions used by each case."""

    def __init__(self, status='connected'):
        self.status = status
        self.held = Held()
        self.hold = None
        self.messages = []
        self.calls = []

    def __call__(self, action, route, request):
        query = urlsplit(request.url).query
        if action != 'telegram-mtproto':
            if request.method == 'GET' and (action, query) in {
                ('telegram', ''), ('telegram-reference', ''), ('infoanime', 'op=fansubs'),
                ('anime-metadata', ''), ('operations', ''),
            }:
                return False
            return 'unhandled'
        op = query.removeprefix('op=')
        if query != 'op=' + op:
            return 'unhandled'
        data = request.post_data_json if request.post_data else None
        self.calls.append((op, data))
        if request.method == 'GET' and op in ('rebuildqueue', 'rebuildcheckstatus'):
            return False
        if request.method == 'GET' and op == 'status':
            if self.status == 'offline':
                route.continue_()
                return True
            body = {'state': self.status}
        elif request.method == 'POST' and op == 'forumtopics' and data == {'cursor': None}:
            body = {'state': 'forum_topics', 'forum': {'channelId': '22222', 'next': None, 'topics': []}}
        elif request.method == 'POST' and op == 'inventory' and data is None:
            body = {'state': 'inventory', 'inventory': {
                'channelId': '22222', 'revision': 'a' * 64, 'complete': True, 'messages': self.messages,
            }}
        else:
            return 'unhandled'
        status = {'unavailable': 503, 'not_allowed': 403, 'access_required': 401}.get(body['state'], 200)
        if op == self.hold:
            self.hold = None
            return self.held.hold(route, status=status, json=body)
        route.fulfill(status=status, json=body)
        return True


@contextmanager
def library(harness, viewport, name, api):
    with harness.scenario('Library ' + name, viewport, api=api) as s:
        page = s.page
        page.set_default_timeout(6000)
        # As in ui-routes, restore may supersede the first check. Require a successful replacement.
        url = harness.base + API + '/telegram-mtproto?op=rebuildcheckstatus'
        abort = (re.escape(url), 'net::ERR_ABORTED')
        s.expected_failures.append(abort)
        with page.expect_event('requestfinished', predicate=lambda r: r.url == url and r.response().ok):
            response = page.goto(harness.base + '/rhea/library')
        assert response.status == 200 and page.url == harness.base + '/rhea/library/'
        if abort in s.expected_failures:
            s.expected_failures.remove(abort)
        expect(page.locator('html')).to_have_attribute('lang', 'pt-BR')
        expect(page.get_by_role('heading', level=1, name='Telegram')).to_be_visible()
        expect(page.locator('#library-flow [data-flow-go="1"]')).to_have_attribute('aria-current', 'step')
        yield s
        no_horizontal_overflow(page)
        s.assert_clean()
        print(viewport, name)


def reader(harness, viewport):
    for state, text in [
        ('disconnected', 'Conecte a conta de teste'),
        ('unconfigured', 'Leitor do Telegram ainda não configurado'),
        ('access_required', 'Entre no ambiente de teste'),
        ('not_allowed', 'não tem acesso ao leitor'),
    ]:
        api = Library(state)
        api.hold = 'status'
        with library(harness, viewport, state, api) as s:
            page = s.page
            status = page.locator('#mtproto-status')
            visible_text(status, 'Consultando o leitor de teste')
            expect(page.locator('#mtproto-inventory')).to_be_hidden()
            api.held.release()
            visible_text(status, text)
            expect(page.locator('#mtproto-start')).to_be_visible(visible=state == 'disconnected')
            expect(page.locator('#mtproto-inventory')).to_be_hidden()

    api = Library('unavailable')
    with library(harness, viewport, '503, offline, recovery', api) as s:
        page = s.page
        retry = page.locator('#mtproto-retry')
        status = page.locator('#mtproto-status')
        visible_text(status, 'O leitor de teste está indisponível.')
        expect(retry).to_be_visible()
        api.status = 'offline'
        offline_listing(s, 'telegram-mtproto', retry.click)
        assert s.failed[-1:] == [(harness.base + API + '/telegram-mtproto?op=status',
                             'net::ERR_INTERNET_DISCONNECTED')]
        visible_text(status, 'O leitor de teste está indisponível.')
        s.context.set_offline(False)
        api.status = 'connected'
        retry.click()
        visible_text(status, 'Conta de teste conectada')
        expect(retry).to_be_hidden()
        expect(page.locator('#mtproto-inventory')).to_be_enabled()


def catalog(harness, viewport):
    api = Library()
    api.hold = 'inventory'
    with library(harness, viewport, 'empty, long titles, search and alphabet', api) as s:
        page = s.page
        read = page.locator('#mtproto-inventory')
        status = page.locator('#mtproto-status')
        visible_text(status, 'Conta de teste conectada')
        tab_to(page, '#mtproto-inventory')
        page.keyboard.press('Enter')
        visible_text(status, 'Lendo o histórico do Telegram…')
        expect(read).to_be_disabled()
        api.held.release()
        visible_text(status, 'Histórico do canal de teste atualizado.')
        page.locator('#library-flow-tools').click()
        visible_text(page.locator('#inventory-source'), 'Histórico consultado no Telegram.')
        expect(page.locator('#message-count')).to_have_text('0')
        visible_text(page.locator('#catalog-result'), 'Nenhuma série corresponde à busca.')
        title = 'Aurora ' + 'Z' * 110
        api.messages = [{'id': n, 'caption': f'Series: {name} | E01', 'copyPolicy': 'unknown'}
                        for n, name in enumerate([title, 'Boreal'], 101)]
        read.click()
        expect(page.locator('#message-count')).to_have_text('2')
        expect(page.locator('#series-count')).to_have_text('2')
        cards = page.locator('#catalog-items')
        visible_text(cards, title)
        visible_text(cards, 'Boreal')
        no_horizontal_overflow(page)
        query = page.locator('#library-query')
        query.fill('boreal')
        visible_text(cards, 'Boreal')
        expect(cards).not_to_contain_text(title)
        query.fill('absent')
        expect(cards).to_be_empty()
        query.clear()
        page.locator('#catalogo [data-letter="A"]').click()
        visible_text(cards, title)
        expect(cards).not_to_contain_text('Boreal')
        assert api.calls.count(('inventory', None)) == 2


if __name__ == '__main__':
    with sync_playwright() as pw, Harness(pw) as harness:
        for viewport in VIEWPORTS:
            reader(harness, viewport)
            catalog(harness, viewport)
