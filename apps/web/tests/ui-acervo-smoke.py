"""Published Acervo and organized fallback, with a loopback-only collection demo."""

import base64
import os
import socket
import subprocess
from contextlib import contextmanager
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from support.rhea_harness import API, DIST, WEB, Harness, VIEWPORTS
from support.ui_helpers import Held, no_horizontal_overflow, offline_listing, visible_text

CONTRACT = 'rhea-collection-v1'
STATUS = '[data-catalog-status]'
UNAVAILABLE = 'Search is temporarily unavailable.'
LONG = 'Z' * 200


@contextmanager
def demo():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    process = subprocess.Popen(['node', 'convergence/testing/collection-demo.mjs'], cwd=WEB,
                               env={**os.environ, 'RHEA_DEMO_PORT': str(port)}, stdout=subprocess.PIPE, text=True)
    try:
        base = f'http://127.0.0.1:{port}'
        assert base in process.stdout.readline()
        yield base
    finally:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        process.stdout.close()


class Collection:
    def __init__(self, base, mode):
        self.base, self.mode = base, mode
        self.queries = []
        self.held = Held()
        self.fallback = False

    def __call__(self, action, route, request):
        if self.mode == 'cloud_catalog' and action == 'anime-metadata':
            route.fulfill(json=dict(state='candidates', candidates=[]))
            return True
        if request.method != 'GET':
            return 'unhandled'
        query = urlsplit(request.url).query
        if action == 'telegram-cloud':
            if self.mode == 'cloud_catalog' and parse_qs(query) == {'op': ['series'], 'folder': ['7']}:
                route.fulfill(json=dict(state='cloud_series', folder=7, status='ready', topic='Synthetic collection',
                                        checkedAt=1700000000, series=[entry(1, 'Synthetic series', 'synthetic')],
                                        files=[], next=None))
                return True
            if self.mode not in LEGACY or parse_qs(query) != {'op': ['catalog'], 'role': ['organized']}:
                return 'unhandled'
            self.fallback = True
            topic = dict(id=7, title='Synthetic collection', role='organized', link='https://example.invalid/topic/7')
            result = dict(state=self.mode)
            if self.mode == 'cloud_catalog':
                result.update(checkedAt=1700000000, sources=[dict(key='archive', status='ready', topics=[topic])])
            route.fulfill(json=result)
            return True
        if action != 'published-collection':
            return False
        self.queries.append(parse_qs(query))
        if self.mode in LEGACY:
            route.fulfill(status=404, json=dict(contract=CONTRACT, state='unsupported'))
        elif self.mode in ('catalog', 'empty', 'volume'):
            response = route.fetch(url=self.base + API + '/published-collection?' + query,
                                   headers={'Cookie': 'rhea-demo=' + self.mode}, max_redirects=0)
            assert response.ok and response.json()['synthetic']
            route.fulfill(response=response)
        elif self.mode == 'offline':
            route.continue_()
        elif self.mode == 'held':
            item = dict(key='synthetic', workKey='work', title=LONG, category='movie', origin='primary',
                        filename='sample.mp4', identity='confirmed')
            self.held.hold(route, json=dict(contract=CONTRACT, state='ok', items=[item],
                                           synthetic=True, sources=[], next=None))
        else:
            state = {401: 'access_unavailable', 403: 'access_unavailable', 409: 'changed', 503: 'unavailable',
                     200: 'not_indexed'}[self.mode]
            route.fulfill(status=self.mode, json=dict(contract=CONTRACT, state=state, items=[], sources=[], next=None))
        return True


COVER = 'https://cdn.myanimelist.net/images/anime/1/1.jpg'
PIXEL = base64.b64decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')


def entry(number, title, work, **more):
    base = dict(id=number, title=title, work=work, workTitle=title, link=f'https://example.invalid/entry/{number}',
                studios=[], genres=[], aliases=[], fansubs=[], files=2, size=4096, cover=True, unordered=False)
    return {**base, **more}


class SeriesLibrary(Collection):
    letters = {
        7: [entry(10, 'Aurora Academy', 'auroraacademy', malId=1, format='TV', year=2001, studios=['Synthetic Studio']),
            entry(20, 'Aurora Academy 2nd Season', 'auroraacademy', workTitle='Aurora Academy', season=2),
            entry(30, '<b>Amber Gate</b>', 'ambergate')],
        8: [entry(40, 'Blue Tide', 'bluetide')],
    }

    def __init__(self, base):
        super().__init__(base, 'cloud_catalog')
        self.pages = []
        self.lookups = []

    def __call__(self, action, route, request):
        params = parse_qs(urlsplit(request.url).query)
        if action == 'anime-metadata':
            assert request.method == 'POST'
            body = request.post_data_json
            self.lookups.append(body)
            found = [dict(id=1, titles=['Aurora Academy'], cover=COVER, synopsis='A synthetic synopsis.')]
            route.fulfill(json=dict(state='candidates', candidates=found if body.get('malId') == 1 else []))
            return True
        if action != 'telegram-cloud' or params.get('op') not in (['catalog'], ['series']):
            return super().__call__(action, route, request)
        assert request.method == 'GET'
        self.fallback = True
        if params['op'] == ['catalog']:
            topics = [dict(id=folder, title=title, role='organized', link=f'https://example.invalid/topic/{folder}')
                      for folder, title in ((8, 'Letter B [NEW]'), (7, 'Letter A [NEW]'))]
            route.fulfill(json=dict(state='cloud_catalog', checkedAt=1700000000,
                                    sources=[dict(key='archive', status='ready', topics=topics)]))
            return True
        folder = int(params['folder'][0])
        answer = dict(state='cloud_series', folder=folder, status='ready', topic='Letter', checkedAt=1700000000,
                      series=self.letters[folder], files=[], next=None)
        if 'id' in params:
            after = int(params.get('after', ['0'])[0])
            self.pages.append(after)
            answer['series'] = [row for row in self.letters[folder] if row['id'] == int(params['id'][0])]
            answer['files'] = [dict(id=after + 100, name=f'<i>Fixture {after + 1}</i>', size=2048, episode=after + 1,
                                    link=f'https://example.invalid/file/{after + 1}')]
            answer['next'] = None if after else 1
        route.fulfill(json=answer)
        return True


def series_library(harness, base, viewport):
    api = SeriesLibrary(base)
    cover = lambda route: route.fulfill(body=PIXEL, content_type='image/png')
    with harness.scenario('Acervo series by letter with MyAnimeList records', viewport, api=api,
                          mocks={COVER: cover}) as s:
        p = s.page
        p.goto(harness.base + '/olympus/acervo/')
        catalog = p.locator('#tc-catalog')
        cards = catalog.locator('.tc-series-card')
        expect(cards).to_have_count(3)
        expect(cards.locator('.tc-series-title')).to_have_text(['Aurora Academy', '<b>Amber Gate</b>', 'Blue Tide'])
        expect(catalog.locator('b, i')).to_have_count(0)
        expect(cards.first.locator('img')).to_have_attribute('src', COVER)
        expect(catalog.locator('.tc-series-count')).to_have_text('3 séries · 4 temporadas e edições')
        no_horizontal_overflow(p)

        letters = catalog.get_by_role('navigation', name='Filtrar por letra')
        expect(letters.get_by_role('button')).to_have_text(['Todas', 'A', 'B'])
        letters.get_by_role('button', name='B', exact=True).click()
        expect(cards).to_have_count(1)
        assert parse_qs(urlsplit(p.url).query) == {'letra': ['B']}
        expect(catalog.get_by_role('link', name='Ver tópico no Telegram')).to_have_attribute(
            'href', 'https://example.invalid/topic/8')
        letters.get_by_role('button', name='Todas').click()

        search = catalog.get_by_role('searchbox', name='Buscar')
        search.fill('academy 2 temporada')
        expect(cards).to_have_count(1)
        cards.press('Enter')

        back = catalog.get_by_role('button', name='‹ Todas as séries')
        expect(back).to_be_focused()
        entries = catalog.locator('.tc-series-entry')
        expect(entries.locator('.tc-series-label').first).to_have_text('1ª temporada')
        expect(entries).to_have_count(2)
        second = entries.nth(1)
        expect(second.get_by_role('button', name='Fechar ▴')).to_have_attribute('aria-expanded', 'true')
        expect(second.locator('.tc-series-name')).to_have_text('<i>Fixture 1</i>')
        expect(second).to_contain_text('A organizar: sem ficha do MAL')
        second.get_by_role('button', name='Carregar mais arquivos').click()
        expect(second.locator('.tc-series-name')).to_have_text(['<i>Fixture 1</i>', '<i>Fixture 2</i>'])
        expect(second.locator('.tc-series-file').nth(1)).to_have_attribute('href', 'https://example.invalid/file/2')
        entries.first.locator('.tc-series-head').click(position={'x': 30, 'y': 40})
        expect(entries.first.get_by_role('link', name='Abrir no Telegram · Aurora Academy')).to_have_attribute(
            'href', 'https://example.invalid/entry/10')
        expect(entries.first).to_contain_text('A synthetic synopsis.')
        expect(catalog.locator('b, i')).to_have_count(0)
        no_horizontal_overflow(p)

        back.click()
        expect(search).to_have_value('academy 2 temporada')
        expect(cards).to_be_focused()
        assert api.pages == [0, 1, 0], api.pages
        assert {'malId': 1} in api.lookups
        assert any('/series-view.' in r['url'] for r in s.requests)
        s.assert_clean()


LEGACY = {'unconfigured': 'A nuvem do Telegram ainda não foi configurada',
          'disconnected': 'O Telegram não está conectado', 'cloud_catalog': ''}
MESSAGES = {401: 'Collection access is unavailable.', 403: 'Collection access is unavailable.',
            503: UNAVAILABLE, 200: 'No authorized source has been indexed yet.', 'empty': 'No results for these filters.'}


def published(s, api):
    p = s.page
    status = p.locator(STATUS)
    section = p.locator('[data-published-collection]')
    expect(section).to_have_attribute('lang', 'en')
    expect(p.locator('header[lang="en"] [data-cloud-label]')).to_contain_text('Cloud')
    visible_text(section.locator('h2'), 'Organized collection')
    if api.mode in MESSAGES:
        visible_text(status, MESSAGES[api.mode])
        expect(p.locator('[data-catalog-results] li')).to_have_count(0)
        restart = section.locator('[data-catalog-restart]')
        if api.mode == 503:
            expect(restart).to_be_visible()
        else:
            expect(restart).to_be_hidden()
        return
    more = section.get_by_role('button', name='Load more')
    if api.mode == 'volume':
        visible_text(status, '24 authorized occurrences loaded')
        first = section.locator('[data-catalog-results] > li > button').first
        first.press('Enter')
        expect(first).to_have_attribute('aria-expanded', 'true')
        panel_id = first.get_attribute('aria-controls')
        more.click()
        visible_text(status, '48 authorized occurrences loaded')
        expect(first).to_have_attribute('aria-controls', panel_id)
        expect(first).to_have_attribute('aria-expanded', 'true')
        assert api.queries[-1]['cursor']
        return
    first = section.get_by_role('button', name='Amber Observatory', exact=True)
    expect(first).to_be_visible()
    first.press('Enter')
    expect(first).to_be_focused()
    expect(first).to_have_attribute('aria-expanded', 'true')
    expect(section.get_by_role('button', name='Season 2', exact=True)).to_be_visible()
    search = section.get_by_role('searchbox', name='Search titles')
    search.fill('Amber')
    section.locator('[name=category]').select_option('series')
    section.locator('[name=origin]').select_option('primary')
    search.press('Enter')
    expect(section.get_by_role('button', name='Blue Tide')).to_have_count(0)
    expect(first).to_be_visible()
    filters = {'category': ['series'], 'origin': ['primary']}
    assert api.queries[-1] == dict(filters, q=['Amber']), api.queries
    # The current application intentionally omits free text from browser history.
    assert parse_qs(urlsplit(p.url).query) == {'collection-' + k: v for k, v in filters.items()}, p.url
    api.mode = 'held'
    with p.expect_request('**/published-collection?*'):
        search.press('Enter')
    visible_text(status, 'Searching the authorized collection')
    api.held.release()
    expect(section.get_by_role('button', name=LONG)).to_be_visible()
    no_horizontal_overflow(p)
    api.mode = 'offline'
    offline_listing(s, 'published-collection', lambda: search.press('Enter'))
    visible_text(status, UNAVAILABLE)
    expect(section.get_by_role('button', name='Restart search')).to_be_visible()


def published_results_after_pagehide(harness, base, viewport):
    api = Collection(base, 'catalog')
    with harness.scenario('Acervo ignores a renderer arriving after pagehide', viewport, api=api) as s:
        p = s.page
        held = Held()
        chunk_path = '**/published-results.*.js'

        def hold_chunk(route):
            file = (DIST / urlsplit(route.request.url).path.lstrip('/'))
            held.hold(route, content_type='text/javascript', body=file.read_bytes())

        p.route(chunk_path, hold_chunk)
        with p.expect_request(chunk_path) as chunk:
            p.goto(harness.base + '/olympus/acervo/', wait_until='domcontentloaded')
        status = p.locator(STATUS)
        results = p.locator('[data-catalog-results]')
        try:
            expect(status).to_have_text('Searching the authorized collection…')
            p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))")
        finally:
            held.release()
        p.evaluate('async url => { await import(url) }', chunk.value.url)
        expect(results).to_be_empty()
        expect(status).to_be_empty()

        p.evaluate("dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))")
        expect(results).to_contain_text('Amber Observatory')
        assert api.queries == [{}, {}]
        s.assert_clean()


def published_root_lifetime(harness, base, viewport):
    api = Collection(base, 'catalog')
    with harness.scenario('Acervo retains a persisted React root and disposes a final one', viewport, api=api) as s:
        p = s.page
        p.goto(harness.base + '/olympus/acervo/')
        results = p.locator('[data-catalog-results]')
        expect(results).to_contain_text('Amber Observatory')
        # An empty DOM alone cannot distinguish render(null) from root.unmount().
        mounted = """el => Object.keys(el).some(key => key.startsWith('__reactContainer$') && el[key])"""
        assert results.evaluate(mounted) is True
        p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))")
        expect(results).to_be_empty()
        assert results.evaluate(mounted) is True

        p.evaluate("dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))")
        expect(results).to_contain_text('Amber Observatory')
        assert api.queries == [{}, {}]
        p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))")
        expect(results).to_be_empty()
        assert results.evaluate(mounted) is False, 'React root survived final pagehide'
        s.assert_clean()


def published_pagination_rejected(harness, base, viewport, status_code):
    api = Collection(base, 'volume')
    with harness.scenario(f'Acervo clears published results after pagination returns {status_code}',
                          viewport, api=api) as s:
        p = s.page
        p.goto(harness.base + '/olympus/acervo/')
        status = p.locator(STATUS)
        results = p.locator('[data-catalog-results]')
        sources = p.locator('[data-catalog-source-details]')
        origin = p.locator('[data-catalog-form] select[name=origin] option[value=primary]')
        more = p.locator('[data-catalog-more]')
        restart = p.locator('[data-catalog-restart]')
        loaded = '24 authorized occurrences loaded. Results are partial.'
        expect(status).to_have_text(loaded)
        expect(results).not_to_be_empty()
        expect(sources).to_be_visible()
        expect(origin).to_have_js_property('disabled', False)

        api.mode = status_code
        more.click()
        message = (MESSAGES[403] if status_code == 403
                   else 'The published view or your access changed. Restart the search.')
        expect(status).to_have_text(message)
        expect(results).to_be_empty()
        expect(sources).to_be_hidden()
        expect(origin).to_have_js_property('disabled', True)
        expect(origin).to_have_js_property('hidden', True)
        expect(p.locator('[data-published-operations]')).to_be_hidden()
        expect(more).to_be_hidden()
        assert api.queries[-1]['cursor']
        assert not api.fallback

        if status_code == 403:
            expect(restart).to_be_hidden()
        else:
            expect(restart).to_be_focused()
            api.mode = 'volume'
            restart.press('Enter')
            expect(p.get_by_role('searchbox', name='Search titles')).to_be_focused()
            expect(status).to_have_text(loaded)
            assert api.queries[-1] == {}
        s.assert_clean()


def run(harness, base, viewport, mode):
    api = Collection(base, mode)
    with harness.scenario(f'Acervo {mode}', viewport, api=api) as s:
        p = s.page
        if mode == 'unconfigured':
            p.goto(harness.base + '/olympus/cloud?q=synthetic#y')
            p.wait_for_url(harness.base + '/olympus/acervo/?q=synthetic#y')
        else:
            p.goto(harness.base + '/olympus/acervo/')
        if mode in LEGACY:
            if mode == 'cloud_catalog':
                expect(p.locator('#tc-catalog .tc-series-card')).to_have_count(1)
            else:
                visible_text(p.locator('#tc-catalog [role=status]'), LEGACY[mode])
            expect(p.locator('[data-published-collection]')).to_be_hidden()
        else:
            published(s, api)
            assert not any('/series-view.' in r['url'] for r in s.requests)
        assert any('/published-results.' in r['url'] for r in s.requests) == (mode in ('catalog', 'volume'))
        assert api.queries and api.fallback == (mode in LEGACY)
        assert all(r['method'] == 'GET' or r['url'] == API + '/anime-metadata'
                   for r in s.requests if r['url'].startswith(API + '/'))
        s.assert_clean()


if __name__ == '__main__':
    with demo() as base, sync_playwright() as pw, Harness(pw) as harness:
        for viewport in VIEWPORTS:
            for mode in ('catalog', 'volume', *MESSAGES, *LEGACY):
                print(viewport, mode, flush=True)
                run(harness, base, viewport, mode)
            series_library(harness, base, viewport)
            published_results_after_pagehide(harness, base, viewport)
            published_root_lifetime(harness, base, viewport)
            for status_code in (403, 409):
                published_pagination_rejected(harness, base, viewport, status_code)
    print('Acervo passed')
