"""Published Acervo and organized fallback, with a loopback-only collection demo."""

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
        if request.method != 'GET':
            return 'unhandled'
        query = urlsplit(request.url).query
        if action == 'telegram-cloud':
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


class OrganizedResults(Collection):
    def __init__(self, base, *, unavailable_page=True):
        super().__init__(base, 'cloud_catalog')
        self.pages = []
        self.unavailable_page = unavailable_page

    def __call__(self, action, route, request):
        params = parse_qs(urlsplit(request.url).query)
        if action != 'telegram-cloud' or params.get('op') != ['entries']:
            return super().__call__(action, route, request)
        assert request.method == 'GET'
        before = params.pop('before', [None])[0]
        assert params == {'op': ['entries'], 'folder': ['7'], 'source': ['archive'], 'role': ['organized']}
        assert before in (None, '20', '9')
        self.pages.append(before)
        if self.unavailable_page and before == '20' and self.pages.count(before) == 1:
            route.fulfill(json=dict(state='cloud_entries', source='archive', status='unavailable', files=[], next=None))
            return True
        key, episode = {None: (21, 1), '20': (18, 2), '9': (8, 3)}[before]
        file = dict(id=key, source='archive', media=f'fixture-{key}', title='Synthetic series', entryType='episode',
                    name=f'<b>Fixture {episode}</b>.mp4', season=1, episode=episode, mime='video/mp4',
                    size=4096, role='organized', link=f'https://example.invalid/entry/{key}')
        other = dict(file, id=99, role='original', title='Outside the organized topic')
        route.fulfill(json=dict(state='cloud_entries', source='archive', status='ready',
                                files=[file, other], next={None: '20', '20': '9', '9': None}[before]))
        return True


def organized_results(harness, base, viewport):
    api = OrganizedResults(base)
    with harness.scenario('Acervo organized results with pagination', viewport, api=api) as s:
        p = s.page
        p.goto(harness.base + '/olympus/acervo/')
        folder = p.locator('#tc-catalog-folder')
        expect(folder).to_be_enabled()
        folder.select_option('7')
        assert parse_qs(urlsplit(p.url).query) == {'topico': ['7']}

        results = p.locator('#tc-catalog-list')
        work = results.locator('details').filter(has=p.get_by_text('Synthetic series', exact=True))
        work.locator('summary').first.press('Enter')
        expect(work).to_have_js_property('open', True)
        season = work.locator('details')
        season.locator('summary').press('Enter')
        expect(season).to_have_js_property('open', True)
        expect(season.locator('.tc-file-name')).to_have_text('<b>Fixture 1</b>.mp4')
        expect(season.locator('b')).to_have_count(0)
        expect(results).not_to_contain_text('Outside the organized topic')

        more = p.locator('#tc-catalog-more')
        more.click()
        expect(p.locator('#tc-catalog-status')).to_contain_text('Não foi possível acessar')
        expect(season.locator('.tc-file-name')).to_have_text('<b>Fixture 1</b>.mp4')
        expect(more).to_be_visible()
        more.click()
        expect(work).to_have_js_property('open', True)
        expect(season).to_have_js_property('open', True)
        expect(season.locator('.tc-file-name')).to_have_text(['<b>Fixture 1</b>.mp4', '<b>Fixture 2</b>.mp4'])
        second_link = season.get_by_role('link', name='Abrir episódio no Telegram · <b>Fixture 2</b>.mp4')
        expect(second_link).to_have_attribute('href', 'https://example.invalid/entry/18')
        expect(more).to_be_visible()
        more.click()
        expect(season.locator('.tc-file-name')).to_have_text(
            ['<b>Fixture 1</b>.mp4', '<b>Fixture 2</b>.mp4', '<b>Fixture 3</b>.mp4'])
        expect(more).to_be_hidden()

        p.locator('#tc-catalog-filters button[type=submit]').click()
        expect(work).to_have_js_property('open', False)
        expect(season).to_have_js_property('open', False)
        expect(p.locator('#tc-catalog-status')).to_have_text('1 arquivo encontrado.')
        assert api.pages == [None, '20', '20', '9', None]
        assert any('/organized-view.' in r['url'] for r in s.requests)
        assert all(r['method'] == 'GET' for r in s.requests if r['url'].startswith(API + '/'))
        s.assert_clean()


def organized_search_replaces_pagination(harness, base, viewport):
    api = OrganizedResults(base, unavailable_page=False)
    with harness.scenario('Acervo fresh search replaces in-flight pagination', viewport, api=api) as s:
        p = s.page
        p.goto(harness.base + '/olympus/acervo/')
        folder = p.locator('#tc-catalog-folder')
        expect(folder).to_be_enabled()
        folder.select_option('7')

        form = p.locator('#tc-catalog-filters')
        more = p.locator('#tc-catalog-more')
        results = p.locator('#tc-catalog-list')
        status = p.locator('#tc-catalog-status')
        expect(status).to_have_text('1 arquivo encontrado.')
        p.evaluate("""() => {
            const fetchOriginal = window.fetch;
            window.fetch = async (input, options) => {
                const response = await fetchOriginal(input, options);
                if (new URL(input, location.href).searchParams.get('before') !== '20') return response;
                const body = await response.text();
                window.organizedPageSignal = options.signal;
                return new Promise(resolve => {
                    window.releaseOrganizedPage = () => resolve(new Response(body, response));
                    document.documentElement.dataset.organizedPageHeld = 'true';
                });
            };
        }""")
        more.click()
        expect(p.locator('html')).to_have_attribute('data-organized-page-held', 'true')
        try:
            form.locator('button[type=submit]').click()
            assert p.evaluate('window.organizedPageSignal.aborted'), 'Fresh search must abort pagination'
            expect(results).to_be_empty()
        finally:
            p.evaluate('window.releaseOrganizedPage()')

        expect(status).to_have_text('1 arquivo encontrado.')
        expect(results.locator('.tc-file-name')).to_have_text('<b>Fixture 1</b>.mp4')
        expect(more).to_be_visible()
        expect(more).to_be_enabled()
        expect(form).not_to_have_attribute('aria-busy', 'true')
        assert api.pages == [None, '20', None]
        s.assert_clean()


class OrganizedSearch(Collection):
    def __init__(self, base):
        super().__init__(base, 'cloud_catalog')
        self.searches = []

    def __call__(self, action, route, request):
        params = parse_qs(urlsplit(request.url).query)
        if action != 'telegram-cloud' or params.get('op') != ['entries']:
            return super().__call__(action, route, request)
        assert request.method == 'GET'
        q = params.pop('q')[0]
        assert params == {'op': ['entries'], 'source': ['archive'], 'role': ['organized']}
        self.searches.append(q)
        file = dict(id=len(self.searches), source='archive', media=q, title=q, entryType='film', role='organized',
                    name=q + '.mp4', mime='video/mp4', size=4096, link='https://example.invalid/entry')
        result = dict(state='cloud_entries', source='archive', status='ready', files=[file], next=None)
        if q in ('Repetida', 'Atual') and self.searches.count(q) == 1:
            return self.held.hold(route, json=result)
        route.fulfill(json=result)
        return True


def organized_search(harness, base, viewport):
    api = OrganizedSearch(base)
    with harness.scenario('Acervo organized search coalesces and supersedes requests', viewport, api=api) as s:
        p = s.page
        p.goto(harness.base + '/olympus/acervo/')
        submit = p.locator('#tc-catalog-filters button[type=submit]')
        query = p.locator('#tc-catalog-query')
        results = p.locator('#tc-catalog-list')
        expect(submit).to_be_enabled()

        query.fill('Repetida')
        with p.expect_request('**/telegram-cloud?*q=Repetida*'):
            submit.click()
        for _ in range(2):
            submit.click()
        api.held.release()
        expect(results).to_contain_text('Repetida')
        assert api.searches == ['Repetida']

        p.evaluate("""() => {
            const fetchOriginal = window.fetch;
            window.fetch = async (input, options) => {
                const response = await fetchOriginal(input, options);
                if (new URL(input, location.href).searchParams.get('q') !== 'Antiga') return response;
                // Hold delivery after the body has arrived to exercise the stale-response guard.
                const body = await response.text();
                return new Promise(resolve => {
                    window.releaseOrganizedSearch = () => resolve(new Response(body, response));
                    document.documentElement.dataset.organizedResponseHeld = 'true';
                });
            };
        }""")
        query.fill('Antiga')
        submit.click()
        expect(p.locator('html')).to_have_attribute('data-organized-response-held', 'true')
        query.fill('Atual')
        submit.click()
        with p.expect_request('**/telegram-cloud?*q=Atual*'):
            p.evaluate("window.releaseOrganizedSearch()")
        p.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
        try:
            expect(results).not_to_contain_text('Antiga')
            expect(results).to_be_empty()
        finally:
            api.held.release()
        expect(results).to_contain_text('Atual')
        expect(results).not_to_contain_text('Antiga')
        expect(p.locator('#tc-catalog-filters')).not_to_have_attribute('aria-busy', 'true')
        assert api.searches == ['Repetida', 'Antiga', 'Atual']
        s.assert_clean()


LEGACY = {'unconfigured': 'A nuvem do Telegram ainda não foi configurada',
          'disconnected': 'O Telegram não está conectado', 'cloud_catalog': 'Escolha um tópico'}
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
            visible_text(p.locator('#tc-catalog-status'), LEGACY[mode])
            if mode == 'cloud_catalog':
                visible_text(p.locator('#tc-catalog-folder'), 'Synthetic collection')
            expect(p.locator('[data-published-collection]')).to_be_hidden()
        else:
            published(s, api)
            assert not any('/organized-view.' in r['url'] for r in s.requests)
        assert any('/published-results.' in r['url'] for r in s.requests) == (mode in ('catalog', 'volume'))
        assert api.queries and api.fallback == (mode in LEGACY)
        assert all(r['method'] == 'GET' for r in s.requests if r['url'].startswith(API + '/'))
        s.assert_clean()


if __name__ == '__main__':
    with demo() as base, sync_playwright() as pw, Harness(pw) as harness:
        for viewport in VIEWPORTS:
            for mode in ('catalog', 'volume', *MESSAGES, *LEGACY):
                print(viewport, mode, flush=True)
                run(harness, base, viewport, mode)
            organized_results(harness, base, viewport)
            organized_search(harness, base, viewport)
            organized_search_replaces_pagination(harness, base, viewport)
            published_results_after_pagehide(harness, base, viewport)
            published_root_lifetime(harness, base, viewport)
            for status_code in (403, 409):
                published_pagination_rejected(harness, base, viewport, status_code)
    print('Acervo passed')
