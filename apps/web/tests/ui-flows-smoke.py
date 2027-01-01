"""Built Library flows. Run from apps/web after npm run build."""
import re
from contextlib import contextmanager
from datetime import timedelta
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from support.rhea_harness import API, CLOCK, DIST, Harness, VIEWPORTS
from support.ui_helpers import Held, no_horizontal_overflow, offline_listing, tab_to, visible_text


class Library:
    """Only accept the read operations and explicit transitions used by each case."""

    def __init__(self, status='connected'):
        self.status = status
        self.held = Held()
        self.hold = None
        self.messages = []
        self.calls = []
        self.topics = []
        self.forum_posts = [{'id': 501, 'kind': 'document', 'filename': '[Fixture] Kite - 01.mkv', 'sizeBytes': 1000}]
        self.activity = None
        self.activity_unavailable = False
        self.copy_result = None

    @property
    def writes(self):
        return [call for call in self.calls if call[0] in ('stagecopy', 'rebuildcancel')]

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
        if request.method == 'POST' and op == 'forumpage' and self.topics and data == {'topicId': 1, 'cursor': None}:
            body = {'state': 'forum_page', 'forum': {'channelId': '22222', 'next': None, 'topicId': 1,
                    'posts': self.forum_posts}}
        elif request.method == 'POST' and op == 'stagepreview' and data is None and self.copy_result:
            token = 'A' if self.calls.count((op, None)) == 1 else 'B'
            body = {'state': 'stage_preview', 'stage': {
                'approval': token * 43, 'expiresAt': int(CLOCK.timestamp() * 1000) + 300000,
                'source': 'Origin', 'destination': 'Target',
                'posts': [{'id': i, 'caption': f'Sample {i}'} for i in (11, 12, 13)],
            }}
        elif request.method == 'POST' and op == 'stagecopy' and self.copy_result:
            assert data == {'approval': 'B' * 43, 'confirm': True}, 'Expected second preview approval'
            body = {'state': self.copy_result}
            if self.copy_result == 'stage_done':
                body['copies'] = [{'sourceId': i, 'destinationId': i + 40} for i in (11, 12, 13)]
        elif request.method == 'GET' and op == 'rebuildqueue' and self.activity_unavailable:
            body = {'state': 'unavailable'}
        elif request.method == 'GET' and op == 'rebuildqueue' and self.activity:
            body = {'state': 'rebuild_queue', 'activity': self.activity}
        elif request.method == 'POST' and op == 'rebuildcancel' and self.activity:
            assert data == {'job': 'a' * 64, 'confirm': True}, 'Wrong cancellation target'
            self.activity['phase'] = 'cancelling'
            self.activity.pop('retryAt', None)
            body = {'state': 'rebuild_cancel_requested'}
        elif request.method == 'GET' and op in ('rebuildqueue', 'rebuildcheckstatus'):
            return False
        elif request.method == 'GET' and op == 'status':
            if self.status == 'offline':
                route.continue_()
                return True
            body = {'state': self.status}
        elif request.method == 'POST' and op == 'forumtopics' and data == {'cursor': None}:
            body = {'state': 'forum_topics', 'forum': {'channelId': '22222', 'next': None, 'topics': self.topics}}
        elif request.method == 'POST' and op == 'inventory' and data is None:
            body = {'state': 'inventory', 'inventory': {
                'channelId': '22222', 'revision': 'a' * 64, 'complete': True, 'messages': self.messages,
            }}
        else:
            return 'unhandled'
        codes = {'rebuild_cancel_requested': 202, 'unavailable': 503, 'not_allowed': 403, 'access_required': 401}
        status = codes.get(body['state'], 200)
        if op == self.hold:
            self.hold = None
            return self.held.hold(route, status=status, json=body)
        route.fulfill(status=status, json=body)
        return True


def load_library(s, navigate, landing='/olympus/library/'):
    page, harness = s.page, s.harness
    # As in ui-routes, restore may supersede the first check. Require a successful replacement.
    url = harness.base + API + '/telegram-mtproto?op=rebuildcheckstatus'
    abort = (re.escape(url), 'net::ERR_ABORTED')
    s.expected_failures.append(abort)
    with page.expect_event('requestfinished', predicate=lambda r: r.url == url and r.response().ok):
        response = navigate()
    assert response.status == 200 and page.url == harness.base + landing, page.url
    if abort in s.expected_failures:
        s.expected_failures.remove(abort)


@contextmanager
def library(harness, viewport, name, api):
    with harness.scenario('Library ' + name, viewport, api=api) as s:
        page = s.page
        page.set_default_timeout(6000)
        load_library(s, lambda: page.goto(harness.base + '/olympus/library'))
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
        url = harness.base + API + '/telegram-mtproto?op=status'
        assert (url, 'net::ERR_INTERNET_DISCONNECTED') in s.failed
        visible_text(status, 'O leitor de teste está indisponível.')
        s.context.set_offline(False)
        api.status = 'connected'
        retry.click()
        visible_text(status, 'Conta do Telegram conectada')
        expect(retry).to_be_hidden()
        expect(page.locator('#mtproto-inventory')).to_be_enabled()


def telegram_check(harness, viewport):
    base = Library('disconnected')
    checks = []
    held = Held()
    startup = (200, {'state': 'ready'})

    def api(action, route, request):
        if action != 'telegram' or urlsplit(request.url).query:
            return base(action, route, request)
        if request.method == 'GET':
            code, body = startup
            if body is None:
                route.fulfill(status=code, content_type='application/json', body='null')
            else:
                route.fulfill(status=code, json=body)
            return True
        if request.method != 'POST' or request.post_data is not None:
            return 'unhandled'
        checks.append(request.method)
        if len(checks) == 1:
            return held.hold(route, status=429, json={'state': 'rate_limited', 'retryAfter': 2})
        route.fulfill(json={'state': 'verified'})
        return True

    with library(harness, viewport, 'explicit bot check and rate limit', api) as s:
        page = s.page
        button = page.locator('#telegram-check')
        status = page.locator('#telegram-status')
        page.locator('#library-flow-tools').click()
        visible_text(status, 'Ambiente de teste configurado.')
        assert checks == []
        page.clock.pause_at(CLOCK + timedelta(minutes=1))
        tab_to(page, '#telegram-check')
        page.keyboard.press('Enter')
        visible_text(status, 'Conferindo o canal no Telegram.')
        expect(button).to_be_disabled()
        held.release()
        visible_text(status, 'Tente novamente em 2 s.')
        page.clock.run_for(1999)
        expect(button).to_be_disabled()
        assert checks == ['POST']
        page.clock.run_for(1)
        expect(button).to_be_enabled()
        button.click()
        visible_text(status, 'Bot e permissões verificados no canal de teste.')
        assert checks == ['POST', 'POST']

    for startup, message in [
        ((401, {'state': 'access_required'}), 'Entre no Olympus para verificar a conexão.'),
        ((403, {'state': 'not_allowed'}), 'Esta conta não está autorizada a verificar o canal de teste.'),
        ((200, None), 'A verificação está indisponível.'),
    ]:
        with library(harness, viewport, 'bot check unavailable: ' + message, api) as s:
            s.page.locator('#library-flow-tools').click()
            visible_text(s.page.locator('#telegram-status'), message)
            expect(s.page.locator('#telegram-check')).to_be_hidden()
            assert checks == ['POST', 'POST']


def catalog(harness, viewport):
    api = Library()
    api.hold = 'inventory'
    with library(harness, viewport, 'empty, long titles, search and alphabet', api) as s:
        page = s.page
        read = page.locator('#mtproto-inventory')
        status = page.locator('#mtproto-status')
        visible_text(status, 'Conta do Telegram conectada')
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


def catalog_preview_correction(harness, viewport):
    api = Library()
    title = 'Aurora <b>literal</b>'
    api.messages = [{'id': 101, 'caption': f'Series: {title} | S02E01',
                     'filename': 'Aurora S02E01.mkv', 'copyPolicy': 'unknown'}]
    chunk = '**/catalog-cards.*.js'
    with library(harness, viewport, 'catalog renderer, local correction and stale query', api) as s:
        page = s.page
        cards = page.locator('#catalog-items')
        query = page.locator('#library-query')
        expect(page.locator('#mtproto-inventory')).to_be_enabled()
        assert not any('/catalog-cards.' in request['url'] for request in s.requests)
        page.locator('#library-flow-tools').click()

        held = Held()

        def hold_renderer(route):
            path = DIST / urlsplit(route.request.url).path.lstrip('/')
            held.hold(route, content_type='text/javascript', body=path.read_bytes())

        page.route(chunk, hold_renderer)
        with page.expect_request(chunk) as request:
            page.locator('#mtproto-inventory').click()
        expect(page.locator('#catalog-result')).to_have_text('1 séries exibidas')
        query.fill('Sem correspondência')
        expect(page.locator('#catalog-result')).to_have_text('Nenhuma série corresponde à busca.')
        held.release()
        page.evaluate('async url => { await import(url) }', request.value.url)
        expect(cards).to_be_empty()

        query.clear()
        summary = cards.locator('details > summary').first
        expect(summary).to_contain_text(title)
        expect(cards.locator('b')).to_have_count(0)
        summary.press('Enter')
        expect(cards.get_by_role('heading', name='Cobertura · Temporada 2')).to_be_visible()
        expect(cards.get_by_role('button', name='Conferir numeração')).to_be_visible()
        post = cards.locator('#post-101')
        expect(post.get_by_role('link', name='Abrir no Telegram')).to_have_attribute('href', 'https://t.me/c/22222/101')
        post.get_by_role('button', name='Editar no catálogo · Post #101').click()
        expect(page.locator('#correction-series + .rhea-combo-trigger')).to_be_focused()
        expect(page.locator('#correction-id')).to_have_value('101')
        page.locator('#correction-kind').select_option('special')
        page.get_by_role('button', name='Salvar correção').click()
        expect(page.locator('#correction-feedback')).to_contain_text('Salvo neste navegador.')
        assert page.evaluate("""() => JSON.parse(localStorage.getItem('rhea:telegram:catalog:v1:22222:101')).kind""") == 'special'
        expect(cards.locator('#post-101 strong')).to_have_text('Especial 1')
        assert not api.writes


def duplicate_suggestions(harness, viewport, *, fail_chunk=False):
    api = Library()
    copy = {'caption': 'Series: Aurora | S01E01', 'filename': 'Aurora S01E01.mkv',
            'sizeBytes': 1000, 'providerMediaId': 'fixture-media', 'copyPolicy': 'unknown'}
    duplicates = [dict(copy, id=101, sha256='a' * 64), dict(copy, id=102, sha256='A' * 64)]
    expected = '#101 e #102 · Metadados iguais · Mesma referência de mídia · SHA-256 igual'
    chunk_path = '**/duplicate-rows.*.js'
    name = 'duplicate list with unavailable renderer' if fail_chunk else 'duplicate list with delayed renderer'
    with library(harness, viewport, name, api) as s:
        page = s.page
        read = page.locator('#mtproto-inventory')
        total = page.locator('#duplicate-count')
        items = page.locator('#duplicate-items')
        expect(read).to_be_enabled()
        assert not any(re.search(r'/_astro/(?:duplicate-rows|client)\.', r['url']) for r in s.requests)
        expect(total).to_have_text('0')
        expect(items).to_be_empty()
        page.locator('#library-flow-tools').click()

        held = Held()

        def renderer(route):
            if fail_chunk:
                route.fulfill(content_type='text/javascript', body="throw new Error('Synthetic renderer failure')")
            else:
                path = DIST / urlsplit(route.request.url).path.lstrip('/')
                held.hold(route, content_type='text/javascript', body=path.read_bytes())

        page.route(chunk_path, renderer)
        api.messages = duplicates
        with page.expect_request(chunk_path) as request:
            read.click()
        expect(total).to_have_text('1')

        if not fail_chunk:
            expect(items).to_be_empty()
            # A new inventory resets the evidence before the older import settles.
            api.messages = []
            read.click()
            expect(total).to_have_text('0')
            held.release()
            page.evaluate('async url => { await import(url) }', request.value.url)
            expect(items).to_be_empty()
            api.messages = duplicates
            read.click()

        expect(total).to_have_text('1')
        expect(items.get_by_role('listitem')).to_have_text([expected])
        expect(page.locator('#message-count')).to_have_text('2')
        assert not api.writes
        api.messages = []
        read.click()
        expect(total).to_have_text('0')
        expect(items).to_be_empty()
        api.messages = duplicates
        read.click()
        expect(items.get_by_role('listitem')).to_have_text([expected])
        page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))")
        expect(total).to_have_text('0')
        expect(items).to_be_empty()


def letter_entry(harness, viewport):
    # Characterization of current behaviour, not the intended one. preview.mjs reads a letter from the
    # fragment (/olympus/library#K), but the initial empty snapshot clears it before any series exists, so the
    # catalog opens unfiltered. Recorded as finding L1 in docs/migration/audit/S1-R04.md. A change here must be
    # deliberate and update this test.
    api = Library()
    api.messages = [{'id': n, 'caption': f'Series: {name} | E01', 'copyPolicy': 'unknown'}
                    for n, name in enumerate(['Kite', 'Boreal'], 101)]
    with harness.scenario('Library deep entry #K', viewport, api=api) as s:
        page = s.page
        page.set_default_timeout(6000)
        load_library(s, lambda: page.goto(harness.base + '/olympus/library#K'), '/olympus/library/#K')
        visible_text(page.locator('#mtproto-status'), 'Conta do Telegram conectada')
        page.locator('#mtproto-inventory').click()
        expect(page.locator('#series-count')).to_have_text('2')
        page.locator('#library-flow-tools').click()
        cards = page.locator('#catalog-items')
        visible_text(cards, 'Kite')
        visible_text(cards, 'Boreal')
        expect(page.locator('#catalogo [data-letter="K"]')).to_have_attribute('aria-pressed', 'false')
        assert page.url.endswith('#K')
        no_horizontal_overflow(page)
        s.assert_clean()
        print(viewport, 'deep entry #K (current behaviour: unfiltered)')


def topics(harness, viewport):
    api = Library()
    api.topics = [{'id': 1, 'title': 'Requests'}, {'id': 30, 'title': 'Letter K'}]
    api.forum_posts = [dict(api.forum_posts[0], id=502, albumId='fixture-album'),
                       dict(api.forum_posts[0], id=501, albumId='fixture-album', filename='Kite - 02.mkv')]
    with library(harness, viewport, 'topic navigation', api) as s:
        page = s.page
        nav = page.locator('#library-flow')
        for step in (3, 4):
            expect(nav.locator(f'[data-flow-go="{step}"]')).to_be_disabled()
        tab_to(page, '#library-step-history [data-flow-go="2"]')
        page.keyboard.press('Enter')
        expect(page.locator('#flow-title-2')).to_be_focused()
        expect(nav.locator('[data-flow-go="2"]')).to_have_attribute('aria-current', 'step')
        visible_text(page.locator('#forum-status'), 'Catálogo disponível.')
        items = page.locator('#forum-items')
        album = items.locator('details > summary')
        expect(album).to_have_text('Lote de arquivos · 2 itens nesta lista')
        album.press('Enter')
        expect(items.get_by_role('link', name='Abrir no Telegram')).to_have_count(2)
        expect(items.get_by_role('link', name='Abrir no Telegram').first).to_have_attribute(
            'href', 'https://t.me/c/22222/502')
        page.locator('#forum-query').fill('absent')
        expect(page.locator('#forum-items')).not_to_contain_text('Kite')
        nav.locator('[data-flow-go="1"]').click()
        expect(page.locator('#flow-title-1')).to_be_focused()
        expect(page.locator('#forum-inventory')).to_be_hidden()
        assert ('forumpage', {'topicId': 1, 'cursor': None}) in api.calls


def series_evidence(harness, viewport):
    class SeriesAPI(Library):
        def __call__(self, action, route, request):
            if action == 'telegram-reference' and request.method == 'GET':
                route.fulfill(body='# Animes\n## Kite\n[Fixture] Kite - 01 [1080p]\n', content_type='text/plain')
                return True
            return super().__call__(action, route, request)

    api = SeriesAPI()
    with library(harness, viewport, 'series evidence opens on demand', api) as s:
        page = s.page
        page.locator('#library-flow-tools').click()
        page.locator('#series-library-open').click()
        dialog = page.locator('#series-library')
        summary = dialog.locator('#series-library-items details > summary')
        expect(summary).to_have_text('Kite · 0/1 com link')
        expect(dialog.locator('#series-library-items li')).to_have_count(0)
        summary.press('Enter')
        row = dialog.locator('#series-library-items li')
        expect(row).to_have_attribute('data-status', 'unchecked')
        expect(row).to_contain_text('Kite - 01')
        expect(row).to_contain_text('Aguardando conferência')
        query = dialog.locator('#series-library-search')
        query.fill('Ki')
        expect(dialog.locator('#series-library-items details')).to_have_attribute('open', '')
        expect(row).to_have_count(1)
        query.fill('Outra série')
        expect(summary).to_have_count(0)
        query.clear()
        expect(summary).to_have_count(1)
        expect(row).to_have_count(0)
        page.keyboard.press('Escape')
        expect(dialog).to_be_hidden()
        assert not api.writes


def approval(harness, viewport, result):
    api = Library()
    api.copy_result = result
    with library(harness, viewport, 'approval ' + result, api) as s:
        page = s.page
        visible_text(page.locator('#mtproto-status'), 'Conta do Telegram conectada')
        page.locator('#library-flow-tools').click()
        page.locator('#library-sandbox > summary').click()
        preview = page.locator('#mtproto-stagepreview')
        dialog = page.locator('#mtproto-stage-dialog')
        chunk_path = '**/text-list-rows.*.js'
        held = Held()

        def hold_renderer(route):
            path = DIST / urlsplit(route.request.url).path.lstrip('/')
            held.hold(route, content_type='text/javascript', body=path.read_bytes())

        if result == 'stage_done':
            page.route(chunk_path, hold_renderer)
        for attempt in (1, 2):
            if attempt == 1 and result == 'stage_done':
                with page.expect_request(chunk_path) as requested:
                    preview.click()
            else:
                preview.click()
            expect(dialog).to_be_visible()
            expect(dialog.get_by_role('button', name='Voltar')).to_be_focused()
            visible_text(dialog, 'Origin → Target')
            expect(dialog.locator('li')).to_have_text([f'#{i} · Sample {i}' for i in (11, 12, 13)])
            assert not api.writes
            if attempt == 1:
                page.keyboard.press('Escape')
                expect(dialog).to_be_hidden()
                expect(dialog.locator('li')).to_have_count(0)
                if result == 'stage_done':
                    held.release()
                    page.evaluate('async url => { await import(url) }', requested.value.url)
                    expect(dialog.locator('li')).to_have_count(0)
        api.hold = 'stagecopy'
        tab_to(page, '#mtproto-stage-confirm')
        with page.expect_request(harness.base + API + '/telegram-mtproto?op=stagecopy'):
            page.keyboard.press('Enter')
        expect(dialog).to_be_hidden()
        expect(preview).to_be_disabled()
        assert api.writes == [('stagecopy', {'approval': 'B' * 43, 'confirm': True})], api.writes
        api.held.release()
        status = page.locator('#mtproto-status')
        if result == 'stage_done':
            visible_text(status, 'Os três posts foram copiados em ordem e verificados no destino.')
            visible_text(status, '#11 → #51 · #12 → #52 · #13 → #53')
        else:
            visible_text(status, 'A cópia pode estar incompleta.')
            expect(status).not_to_contain_text('→')
        expect(preview).to_be_enabled()
        assert len(api.writes) == 1


def queue(harness, viewport):
    api = Library()
    api.activity = {'job': 'a' * 64, 'phase': 'waiting', 'letter': 'K', 'total': 12,
                    'local': 4, 'backup': 0, 'retryAt': int(CLOCK.timestamp() * 1000) + 60000}
    with library(harness, viewport, 'waiting and cancellation', api) as s:
        page = s.page
        panel = page.locator('#enrich-activity')
        expect(panel).to_have_attribute('data-phase', 'waiting')
        timer = panel.get_by_role('timer')
        visible_text(timer, 'Retomada em')
        before = timer.inner_text()
        page.clock.run_for(2000)
        expect(timer).not_to_have_text(before)
        visible_text(panel.locator('#enrich-activity-local-text'), '4 de 12 verificadas')
        cancel = panel.get_by_role('button', name='Cancelar reconstrução')
        dialog = page.get_by_role('dialog', name='Cancelar a reconstrução da letra K?')
        cancel.click()
        expect(dialog).to_be_visible()
        page.keyboard.press('Escape')
        expect(dialog).to_be_hidden()
        cancel.click()
        expect(dialog).to_be_visible()
        assert not api.writes
        dialog.get_by_role('button', name='Cancelar reconstrução').click()
        visible_text(panel.locator('#enrich-activity-status'), 'Cancelamento solicitado')
        api.activity = {'phase': 'idle'}
        page.clock.run_for(8200)
        expect(panel).to_have_attribute('data-phase', 'idle')
        visible_text(panel.locator('#enrich-activity-feedback'), 'Você já pode iniciar outra reconstrução')
        assert api.writes == [('rebuildcancel', {'job': 'a' * 64, 'confirm': True})], api.writes


def rebuild_target_progress(harness, viewport):
    api = Library()
    api.activity = {'phase': 'idle'}
    with library(harness, viewport, 'deferred rebuild target progress', api) as s:
        page = s.page
        panel = page.locator('#enrich-activity')
        local = panel.locator('#enrich-activity-local-text')
        backup = panel.locator('#enrich-activity-backup-text')
        local_bar = panel.locator('#enrich-activity-local')
        backup_row = backup.locator('..')
        chunk_path = '**/rebuild-target-progress.*.js'
        held = Held()

        def hold_renderer(route):
            path = DIST / urlsplit(route.request.url).path.lstrip('/')
            held.hold(route, content_type='text/javascript', body=path.read_bytes())

        def refresh():
            page.evaluate("window.dispatchEvent(new Event('online'))")

        expect(panel).to_have_attribute('data-phase', 'idle')
        assert not any('/rebuild-target-progress.' in request['url'] for request in s.requests)
        page.route(chunk_path, hold_renderer)
        api.activity = {'job': 'a' * 64, 'phase': 'running', 'letter': 'K', 'total': 12, 'local': 4, 'backup': 0}
        with page.expect_request(chunk_path) as requested:
            refresh()
        try:
            visible_text(local, '4 de 12 verificadas')
            visible_text(backup, '0 de 12 verificadas')
            expect(local.locator('b')).to_have_text(['4', '12'])
            expect(local_bar).to_have_attribute('value', '4')

            api.activity = {**api.activity, 'local': 7}
            del api.activity['backup']
            refresh()
            visible_text(local, '7 de 12 verificadas')
            expect(backup_row).to_be_hidden()
            expect(backup).to_be_empty()
            local.locator('b').first.evaluate("item => item.setAttribute('data-test-native', '')")
        finally:
            held.release()

        page.evaluate('async url => { await import(url) }', requested.value.url)
        expect(local.locator('[data-test-native]')).to_have_count(0)
        visible_text(local, '7 de 12 verificadas')
        expect(backup_row).to_be_hidden()
        expect(backup).to_be_empty()
        api.activity = {**api.activity, 'local': 12, 'backup': 2}
        refresh()
        expect(local.locator('b')).to_have_text(['12', '12'])
        expect(backup_row).to_be_visible()
        expect(backup.locator('b')).to_have_text(['2', '12'])
        expect(local_bar).to_have_attribute('value', '12')
        expect(panel.locator('#enrich-activity-backup')).to_have_attribute('value', '2')
        assert not api.writes


def rebuild_activity_availability(harness, viewport):
    api = Library()
    api.activity_unavailable = True
    with library(harness, viewport, 'reader unavailable preserves verified rebuild progress', api) as s:
        page = s.page
        panel = page.locator('#enrich-activity')
        status = panel.locator('#enrich-activity-status')
        estimate = panel.locator('#enrich-activity-estimate')
        stage = panel.locator('#enrich-activity-stage')
        io = panel.locator('#enrich-activity-io')
        reads = io.locator('#enrich-activity-read-text')
        writes = io.locator('#enrich-activity-write-text')
        counts = panel.locator('#enrich-activity-counts')
        local = panel.locator('#enrich-activity-local-text')
        backup = panel.locator('#enrich-activity-backup-text')
        overall = panel.locator('#enrich-activity-percent')
        suspend = panel.locator('#enrich-activity-suspend')
        resume = panel.locator('#enrich-activity-resume')

        def refresh():
            page.evaluate("window.dispatchEvent(new Event('online'))")

        expect(panel).to_have_attribute('data-phase', 'unavailable')
        expect(status).to_have_attribute('role', 'status')
        visible_text(status, 'Aguardando conexão com o leitor para consultar a reconstrução.')
        expect(counts).to_be_hidden()
        expect(estimate).to_be_hidden()
        expect(io).to_be_hidden()

        api.activity = {'job': 'a' * 64, 'phase': 'running', 'letter': 'K', 'total': 12,
                        'local': 4, 'backup': 2, 'estimate': 74, 'io': {'read': 12345, 'write': 0}}
        api.activity_unavailable = False
        refresh()
        expect(panel).to_have_attribute('data-phase', 'running')
        visible_text(status, 'Letra K · Reconstrução em andamento na nuvem. Pode fechar esta aba.')
        visible_text(estimate, 'Tempo estimado cerca de 2 min')
        expect(estimate.locator(':scope > span')).to_have_text('Tempo estimado')
        expect(estimate.locator(':scope > strong')).to_have_text('cerca de 2 min')
        visible_text(stage, 'Destino atual · [NEW]')
        visible_text(reads, '12.345')
        expect(writes).to_have_text('0')
        visible_text(overall, '25%')
        expect(suspend).to_be_enabled()

        api.activity_unavailable = True
        refresh()
        expect(panel).to_have_attribute('data-phase', 'unavailable')
        visible_text(status, 'Painel desconectado. O progresso abaixo é o último confirmado pelo leitor.')
        expect(counts).to_be_visible()
        visible_text(overall, '25%')
        visible_text(local, '4 de 12 verificadas')
        visible_text(backup, '2 de 12 verificadas')
        expect(panel.locator('#enrich-activity-local')).to_have_attribute('value', '4')
        expect(panel.locator('#enrich-activity-backup')).to_have_attribute('value', '2')
        visible_text(estimate, 'Tempo estimado cerca de 2 min')
        visible_text(stage, 'Destino atual · [NEW]')
        visible_text(reads, '12.345')
        expect(writes).to_have_text('0')
        expect(suspend).to_be_disabled()
        expect(resume).to_be_disabled()

        api.activity = {**api.activity, 'local': 12, 'backup': 3, 'estimate': 42,
                        'io': {'read': 12346, 'write': 4321}}
        api.activity_unavailable = False
        refresh()
        expect(panel).to_have_attribute('data-phase', 'running')
        visible_text(status, 'Letra K · Reconstrução em andamento na nuvem.')
        visible_text(overall, '62%')
        visible_text(local, '12 de 12 verificadas')
        visible_text(backup, '3 de 12 verificadas')
        expect(estimate.locator(':scope > strong')).to_have_text('menos de 1 min')
        visible_text(stage, 'Destino atual · Backup')
        visible_text(reads, '12.346')
        visible_text(writes, '4.321')
        expect(suspend).to_be_enabled()

        api.activity = {**api.activity, 'repairOfTopicId': 31}
        del api.activity['io']
        refresh()
        visible_text(stage, 'Destino atual · Tópico de reparo')
        expect(io).to_be_hidden()
        expect(reads).to_be_empty()
        expect(writes).to_be_empty()

        api.activity = {'phase': 'idle'}
        refresh()
        expect(panel).to_have_attribute('data-phase', 'idle')
        visible_text(status, 'Nenhuma reconstrução em andamento.')
        expect(counts).to_be_hidden()
        expect(estimate).to_be_hidden()
        expect(stage).to_be_hidden()
        expect(local).to_be_empty()
        expect(backup).to_be_empty()

        api.activity_unavailable = True
        refresh()
        expect(panel).to_have_attribute('data-phase', 'unavailable')
        expect(counts).to_be_hidden()
        visible_text(status, 'Painel desconectado. Aguardando conexão com o leitor para consultar a reconstrução.')
        assert not api.writes


def rebuild_activity_detail(harness, viewport, *, fail_chunk=False):
    api = Library()
    api.activity = {'job': 'a' * 64, 'phase': 'running', 'letter': 'K', 'total': 12,
                    'local': 4, 'backup': 2, 'estimate': 74, 'io': {'read': 12345, 'write': 0}}
    name = 'unavailable activity detail renderer' if fail_chunk else 'delayed activity detail renderer'
    with harness.scenario('Library ' + name, viewport, api=api) as s:
        page = s.page
        chunk_path = '**/rebuild-activity-detail.*.js'
        held = Held()

        def renderer(route):
            if fail_chunk:
                route.fulfill(content_type='text/javascript', body="throw new Error('Synthetic activity detail failure')")
            else:
                path = DIST / urlsplit(route.request.url).path.lstrip('/')
                held.hold(route, content_type='text/javascript', body=path.read_bytes())

        page.route(chunk_path, renderer)
        with page.expect_request(chunk_path) as requested:
            load_library(s, lambda: page.goto(harness.base + '/olympus/library'))
        panel = page.locator('#enrich-activity')
        status = panel.locator('#enrich-activity-status')
        estimate = panel.locator('#enrich-activity-estimate')
        stage = panel.locator('#enrich-activity-stage')
        reads = panel.locator('#enrich-activity-read-text')
        writes = panel.locator('#enrich-activity-write-text')
        try:
            visible_text(status, 'Letra K · Reconstrução em andamento na nuvem.')
            visible_text(estimate, 'Tempo estimado cerca de 2 min')
            visible_text(stage, 'Destino atual · [NEW]')
            visible_text(reads, '12.345')
            expect(writes).to_have_text('0')
            api.activity_unavailable = True
            page.evaluate("window.dispatchEvent(new Event('online'))")
            visible_text(status, 'Painel desconectado. O progresso abaixo é o último confirmado pelo leitor.')
            estimate.locator('strong').evaluate("item => item.setAttribute('data-test-native', '')")
            for element in (stage, reads, writes):
                element.evaluate('item => { item.firstChild.testNative = true }')
        finally:
            if not fail_chunk:
                held.release()

        loaded = page.evaluate('async url => import(url).then(() => true, () => false)', requested.value.url)
        assert loaded is not fail_chunk
        if not fail_chunk:
            expect(estimate.locator('[data-test-native]')).to_have_count(0)
            for element in (stage, reads, writes):
                assert not element.evaluate('item => item.firstChild.testNative === true')
        visible_text(status, 'Painel desconectado. O progresso abaixo é o último confirmado pelo leitor.')
        expect(status).to_have_attribute('role', 'status')
        visible_text(estimate, 'Tempo estimado cerca de 2 min')
        visible_text(stage, 'Destino atual · [NEW]')
        visible_text(reads, '12.345')
        expect(writes).to_have_text('0')

        api.activity_unavailable = False
        api.activity = {**api.activity, 'local': 12, 'backup': 3, 'estimate': 0,
                        'io': {'read': 12346, 'write': 4321}}
        page.evaluate("window.dispatchEvent(new Event('online'))")
        visible_text(status, 'Letra K · Reconstrução em andamento na nuvem.')
        visible_text(panel.locator('#enrich-activity-local-text'), '12 de 12 verificadas')
        visible_text(panel.locator('#enrich-activity-backup-text'), '3 de 12 verificadas')
        expect(estimate).to_be_hidden()
        expect(estimate).to_be_empty()
        visible_text(stage, 'Destino atual · Backup')
        visible_text(reads, '12.346')
        visible_text(writes, '4.321')
        assert not api.writes
        no_horizontal_overflow(page)
        s.assert_clean()
        print(viewport, name)


def rebuild_activity_stop(harness, viewport):
    api = Library()
    api.activity = {'job': 'a' * 64, 'phase': 'waiting', 'letter': 'K', 'total': 12,
                    'local': 12, 'backup': 2, 'estimate': 74, 'io': {'read': 12345, 'write': 6789},
                    'retryAt': int(CLOCK.timestamp() * 1000) + 60000}
    name = 'hiding rebuild activity discards pending views'
    with harness.scenario('Library ' + name, viewport, api=api) as s:
        page = s.page
        detail_path = '**/rebuild-activity-detail.*.js'
        target_path = '**/rebuild-target-progress.*.js'
        detail, target = Held(), Held()

        def hold(route, pending):
            path = DIST / urlsplit(route.request.url).path.lstrip('/')
            pending.hold(route, content_type='text/javascript', body=path.read_bytes())

        page.route(detail_path, lambda route: hold(route, detail))
        page.route(target_path, lambda route: hold(route, target))
        with page.expect_request(detail_path) as detail_request, page.expect_request(target_path) as target_request:
            load_library(s, lambda: page.goto(harness.base + '/olympus/library'))
        root = page.locator('[data-rhea-telegram-library]')
        panel = page.locator('#enrich-activity')
        stage = panel.locator('#enrich-activity-stage')
        reads = panel.locator('#enrich-activity-read-text')
        writes = panel.locator('#enrich-activity-write-text')
        status = panel.locator('#enrich-activity-status')
        estimate = panel.locator('#enrich-activity-estimate')
        local = panel.locator('#enrich-activity-local-text')
        backup = panel.locator('#enrich-activity-backup-text')
        wait = panel.get_by_role('timer', include_hidden=True)
        try:
            visible_text(stage, 'Destino atual · Backup')
            visible_text(reads, '12.345')
            visible_text(writes, '6.789')
            visible_text(local, '12 de 12 verificadas')
            visible_text(backup, '2 de 12 verificadas')
            visible_text(wait, 'Retomada em')
            root.dispatch_event('rhea:telegram-hide')
            expect(panel).to_be_hidden()
        finally:
            detail.release()
            target.release()

        page.evaluate('async urls => { await Promise.all(urls.map(url => import(url))) }',
                      [detail_request.value.url, target_request.value.url])
        for element in (stage, reads, writes, status, estimate, local, backup, wait):
            expect(element).to_be_empty()
        expect(panel).to_be_hidden()

        api.activity = {'job': 'b' * 64, 'phase': 'running', 'letter': 'L', 'total': 5,
                        'local': 1, 'io': {'read': 10, 'write': 0}}
        root.dispatch_event('rhea:telegram-show')
        visible_text(status, 'Letra L · Reconstrução em andamento')
        visible_text(stage, 'Destino atual · [NEW]')
        visible_text(reads, '10')
        expect(writes).to_have_text('0')
        visible_text(local, '1 de 5 verificadas')
        expect(backup).to_be_empty()
        assert not api.writes
        no_horizontal_overflow(page)
        s.assert_clean()
        print(viewport, name)


class Scripted(Library):
    """Allow each extra POST only after its corresponding user action is armed."""

    def __init__(self, status='connected'):
        super().__init__(status)
        self.pending = None

    def allow(self, op, state, data=None, **fields):
        assert self.pending is None, self.pending
        self.pending = ('op=' + op, data, {'state': state, **fields})

    def __call__(self, action, route, request):
        if self.pending and action == 'telegram-mtproto' and request.method == 'POST':
            query, data, body = self.pending
            if urlsplit(request.url).query == query:
                assert request.post_data_json == data
                self.pending = None
                route.fulfill(json=body)
                return True
        return super().__call__(action, route, request)


def metadata_result(harness, viewport):
    class MetadataAPI(Library):
        def __call__(self, action, route, request):
            if action == 'anime-metadata' and request.method == 'POST':
                assert request.post_data_json == {'title': 'Aurora'}, request.post_data_json
                route.fulfill(json={'state': 'candidates', 'candidates': [{
                    'id': 17, 'titles': ['Aurora <b>literal</b>', 'Aurora'], 'format': 'TV',
                    'studios': ['Estúdio sintético'], 'genres': ['Drama'],
                    'url': 'https://example.invalid/anime/17', 'cover': 'https://example.invalid/image.png',
                }]})
                return True
            return super().__call__(action, route, request)

    api = MetadataAPI()
    with library(harness, viewport, 'metadata result and provider reset', api) as s:
        page = s.page
        page.locator('#library-flow-tools').click()
        page.locator('#anime-metadata > summary').click()
        cards = page.locator('#anime-lookup-results')
        submit = page.locator('#anime-lookup-form button[type="submit"]')
        page.locator('#anime-provider').select_option('mal')
        expect(submit).to_have_text('Buscar no MyAnimeList')
        page.locator('#anime-provider').select_option('anilist')
        expect(submit).to_have_text('Buscar no AniList')
        page.locator('#anime-title').fill('Aurora')
        held = Held()
        chunk_path = '**/evidence-cards.*.js'

        def hold_renderer(route):
            file = DIST / urlsplit(route.request.url).path.lstrip('/')
            held.hold(route, content_type='text/javascript', body=file.read_bytes())

        page.route(chunk_path, hold_renderer)
        with page.expect_request(chunk_path) as requested:
            submit.click()
        page.locator('#anime-provider').select_option('mal')
        expect(submit).to_have_text('Buscar no MyAnimeList')
        expect(submit).to_be_enabled()
        held.release()
        page.evaluate('async url => { await import(url) }', requested.value.url)
        expect(cards).to_be_empty()
        page.locator('#anime-provider').select_option('anilist')
        submit.click()
        expect(cards.get_by_role('heading')).to_have_text('Aurora <b>literal</b>')
        expect(cards.locator('b')).to_have_count(0)
        expect(cards.get_by_role('link', name='Ver no AniList')).to_have_attribute('href', 'https://anilist.co/anime/17')
        expect(cards.get_by_role('link', name='Abrir capa')).to_have_count(0)
        page.locator('#anime-provider').select_option('mal')
        expect(cards).to_be_empty()
        assert not api.writes


def recorded_audit(harness, viewport):
    api = Scripted()
    api.topics = [{'id': 1, 'title': 'Requests'}, {'id': 30, 'title': 'Letter K'},
                  {'id': 31, 'title': 'Letter K [NEW]'}]
    with library(harness, viewport, 'recorded audit shows each destination separately', api) as s:
        page = s.page
        page.locator('#library-step-history [data-flow-go="2"]').click()
        form = page.locator('#forum-recorded-audit-form')
        expect(form).to_be_visible()
        topic = form.locator('select')
        topic.select_option('31')
        result = page.locator('#forum-recorded-audit-report')
        api.allow('rebuildinspect', 'rebuild_inspect', {'letter': 'K', 'topicId': 31}, report={
            'expected': 2,
            'local': {'present': 2, 'recorded': 2, 'missing': [], 'extra': 0},
            'backup': {'present': 1, 'recorded': 2, 'missing': [101], 'extra': 0},
        })
        form.get_by_role('button', name='Conferir registros da cópia').click()
        expect(result.get_by_role('heading')).to_have_text(['Tópico organizado', 'Backup'])
        expect(result.locator('section').first).to_contain_text('2 de 2 publicações previstas presentes')
        backup = result.locator('section').last
        expect(backup).to_contain_text('1 de 2 publicações previstas presentes')
        backup.locator('summary').press('Enter')
        expect(backup.locator('details p')).to_have_text('#101')
        topic.select_option('30')
        expect(result).to_be_empty()
        assert api.pending is None and not api.writes


def enrollment(harness, viewport):
    api = Scripted('disconnected')
    with library(harness, viewport, 'synthetic enrollment and disconnect', api) as s:
        page = s.page
        start = page.locator('#mtproto-start')
        code = page.locator('#mtproto-code-input')
        password = page.locator('#mtproto-password-input')
        api.allow('start', 'code')
        start.click()
        expect(code).to_be_visible()
        api.allow('cancel', 'disconnected')
        page.locator('#mtproto-cancel').click()
        expect(code).to_be_hidden()
        api.allow('start', 'code')
        start.click()
        code.fill('00000')
        api.allow('code', 'password', {'code': '00000'})
        code.press('Enter')
        expect(password).to_be_visible()
        expect(code).to_have_value('')
        password.fill('synthetic-only')
        api.allow('password', 'connected', {'password': 'synthetic-only'})
        password.press('Enter')
        visible_text(page.locator('#mtproto-status'), 'Conta do Telegram conectada')
        expect(password).to_have_value('')
        expect(page.locator('#mtproto-inventory')).to_be_visible()
        api.allow('disconnect', 'disconnected')
        page.locator('#mtproto-disconnect').click()
        expect(start).to_be_visible()
        expect(page.locator('#mtproto-inventory')).to_be_hidden()
        assert api.pending is None


def mirror(harness, viewport):
    api = Scripted()
    with library(harness, viewport, 'topic mirror and separate receipts', api) as s:
        page = s.page
        page.locator('#library-flow-tools').click()
        page.locator('#library-sandbox > summary').click()
        page.locator('#mirror-panel > summary').click()
        api.allow('mirrorpreview', 'mirror_preview', mirror={
            'total': 1, 'approval': 'D' * 43, 'expiresAt': int(CLOCK.timestamp() * 1000) + 300000,
            'source': 'Origin', 'localDestination': 'Local', 'destination': 'Backup',
            'posts': [{'id': 11, 'kind': 'document', 'label': 'Synthetic'}],
        })
        page.locator('#mirror-preview').click()
        expect(page.locator('#mirror-dialog')).to_be_visible()
        for key, text in [('source', 'Origin'), ('local', 'Local'), ('destination', 'Backup')]:
            expect(page.locator('#mirror-' + key)).to_have_text(text)
        visible_text(page.locator('#mirror-posts'), 'Synthetic')
        api.allow('mirrorapprove', 'mirror_progress', {'confirm': True, 'approval': 'D' * 43},
                  mirror={'total': 1, 'localCopies': [], 'copies': []})
        page.locator('#mirror-approve').click()
        resume = page.locator('#mirror-continue')
        expect(resume).to_be_visible()
        s.assert_clean()
        api.allow('mirrornext', 'mirror_done', mirror={
            'total': 1, 'localCopies': [{'sourceId': 11, 'destinationId': 41}],
            'copies': [{'sourceId': 11, 'destinationId': 31}],
        })
        resume.click()
        visible_text(page.locator('#mirror-status'), 'Cópia de teste concluída.')
        page.locator('#mirror-receipts summary').click()
        expect(page.locator('#mirror-local-mapping')).to_have_text('#11 → #41')
        expect(page.locator('#mirror-mapping')).to_have_text('#11 → #31')
        assert api.pending is None


class ManualPublication(Library):
    plan = {'sourceTopicId': 1, 'localTopicId': 30, 'backupTopicId': 80, 'letter': 'K', 'ids': [501, 410]}

    def __init__(self, cooldown=False, recovery=False, hold_batch=False):
        super().__init__()
        self.topics = [{'id': 1, 'title': 'Requests'}, {'id': 30, 'title': 'Letter K'}]
        self.forum_posts = [dict(self.forum_posts[0], id=410, filename='[Fixture] Kite - 02.mkv'), self.forum_posts[0]]
        self.cooldown = cooldown
        self.recovery = recovery
        self.pending_batch = Held() if hold_batch else None
        self.preview_requests = self.previews = self.approvals = self.copies = 0

    def __call__(self, action, route, request):
        if action != 'telegram-mtproto' or request.method != 'POST':
            return super().__call__(action, route, request)
        op = urlsplit(request.url).query
        data = request.post_data_json if request.post_data else None
        if op == 'op=forumtopics' and data == {'cursor': None, 'scope': 'backup'}:
            body = {'state': 'forum_topics', 'forum': {'channelId': '11111', 'next': None, 'scope': 'backup',
                    'topics': [{'id': 80, 'title': 'Letra "K"'}]}}
        elif op == 'op=forumpage' and data == {'topicId': 30, 'cursor': None}:
            body = {'state': 'forum_page', 'forum': {'channelId': '22222', 'next': None, 'topicId': 30, 'posts': []}}
        elif op == 'op=organizepreview':
            assert data == self.plan
            self.preview_requests += 1
            if self.cooldown and self.preview_requests == 1:
                route.fulfill(status=429, json={'state': 'rate_limited', 'retryAfter': 5})
                return True
            self.previews += 1
            body = {'state': 'mirror_preview', 'mirror': {
                'approval': str(self.previews) * 43, 'expiresAt': int(CLOCK.timestamp() * 1000) + 300000,
                'localDestination': 'Letter K', 'destination': 'Backup',
                'posts': [{'id': i, 'label': f'Fixture {self.previews} <b>{n}</b>'}
                          for n, i in enumerate(self.plan['ids'], 1)]}}
        elif op == 'op=organizeapprove':
            assert self.previews and data == {**self.plan, 'approval': str(self.previews) * 43, 'confirm': True}
            self.approvals += 1
            body = {'state': 'mirror_progress', 'mirror': {'total': 2, 'copies': [], 'localCopies': []}}
        elif op == 'op=organizenext':
            assert self.approvals == 1 and data == self.plan
            self.copies += 1
            backup, local = ([{'sourceId': i, 'destinationId': start + n} for n, i in enumerate(self.plan['ids'])]
                             for start in (800, 400))
            if self.pending_batch and self.copies == 1:
                return self.pending_batch.hold(route, json={'state': 'mirror_progress',
                    'mirror': {'total': 2, 'copies': [], 'localCopies': local[:1]}})
            if self.recovery:
                route.fulfill(status=409, json={'state': 'mirror_recovery',
                              'mirror': {'total': 2, 'copies': [], 'localCopies': local[:1]},
                              'issue': {'code': 'receipt_unconfirmed', 'side': 'destination', 'postId': 501}})
                return True
            if self.cooldown and self.copies == 1:
                body = {'state': 'mirror_progress', 'mirror': {'total': 2, 'copies': [], 'localCopies': local[:1]}}
            elif self.cooldown and self.copies == 2:
                route.fulfill(status=429, json={'state': 'rate_limited', 'retryAfter': 30})
                return True
            else:
                body = {'state': 'mirror_done', 'mirror': {'total': 2, 'copies': backup, 'localCopies': local}}
        else:
            return super().__call__(action, route, request)
        route.fulfill(json=body)
        return True


def open_manual_publication(page):
    page.get_by_role('button', name='Continuar para os tópicos').click()
    page.locator('#forum-organize').click()
    page.locator('#enrich-use-title').click()
    page.locator('#enrich-check-destinations').click()


def manual_publication(harness, viewport, deferred=True):
    api = ManualPublication()
    with library(harness, viewport, 'manual publication order and approval', api) as s:
        page = s.page
        open_manual_publication(page)
        review = page.locator('#enrich-publish-review')
        dialog = page.locator('#enrich-publish-dialog')
        files = dialog.locator('#enrich-publish-files')
        back = dialog.get_by_role('button', name='Voltar')
        chunk_path = '**/text-list-rows.*.js'
        held = Held()

        def hold_renderer(route):
            path = DIST / urlsplit(route.request.url).path.lstrip('/')
            held.hold(route, content_type='text/javascript', body=path.read_bytes())

        def expect_preview(attempt):
            expect(dialog).to_be_visible()
            expect(back).to_be_focused()
            expect(dialog.locator('#enrich-publish-targets')).to_have_text('Letter K · Backup')
            expect(files.locator('li')).to_have_text([f'#501 · Fixture {attempt} <b>1</b>', f'#410 · Fixture {attempt} <b>2</b>'])
            expect(files.locator('b')).to_have_count(0)
            assert api.previews == attempt and not api.approvals and not api.copies

        assert not any('/text-list-rows.' in request['url'] for request in s.requests)
        if deferred:
            page.route(chunk_path, hold_renderer)
            with page.expect_request(chunk_path) as chunk:
                review.click()
        else:
            review.click()
        try:
            expect_preview(1)
            page.keyboard.press('Escape')
            expect(dialog).to_be_hidden()
            expect(review).to_be_focused()
            if deferred:
                expect(files.locator('li')).to_have_count(0)
            review.click()
            expect_preview(2)
            if deferred:
                files.locator('li').first.evaluate("item => item.setAttribute('data-test-native', '')")
        finally:
            if deferred:
                held.release()
        if deferred:
            page.evaluate('async url => { await import(url) }', chunk.value.url)
            expect(files.locator('[data-test-native]')).to_have_count(0)
            expect_preview(2)
        dialog.get_by_role('button', name='Aprovar cópia').click()
        run = page.locator('#enrich-publish-run')
        expect(run).to_be_focused()
        assert api.approvals == 1 and not api.copies
        run.click()
        visible_text(page.locator('#enrich-publish-status'), 'Cópia concluída e conferida')
        for side in ('local', 'backup'):
            expect(page.locator(f'#enrich-progress-{side}-text')).to_have_text('2 de 2 verificadas · concluído')
        assert api.approvals == api.copies == 1


def manual_publication_recovery(harness, viewport, *, mode='deferred'):
    api = ManualPublication(recovery=True)
    with library(harness, viewport, 'manual publication recovery notice and receipts (' + mode + ')', api) as s:
        page = s.page
        open_manual_publication(page)
        review = page.locator('#enrich-publish-review')
        run = page.locator('#enrich-publish-run')
        notice = page.locator('#enrich-publish-status')
        chunk_path = '**/rebuild-activity-detail.*.js'
        held = Held()

        def intercept_renderer(route):
            if mode == 'failed':
                route.fulfill(content_type='text/javascript', body="throw new Error('Synthetic publication detail failure')")
                return
            path = DIST / urlsplit(route.request.url).path.lstrip('/')
            held.hold(route, content_type='text/javascript', body=path.read_bytes())

        def check_recovery():
            expect(notice).to_have_text('O Olympus não conseguiu confirmar no backup a cópia da publicação de origem #501. '
                                        'Preserve as cópias encontradas até concluir a conferência.')
            expect(notice).to_be_visible()
            expect(notice).to_have_attribute('role', 'status')
            expect(notice).to_have_attribute('tabindex', '-1')
            expect(notice).to_have_attribute('data-test-notice', '')
            expect(run).to_be_hidden()
            for side, count in (('local', 1), ('backup', 0)):
                expect(page.locator(f'#enrich-progress-{side}-text')).to_have_text(f'{count} de 2 verificadas · verificação interrompida')
                expect(page.locator(f'#enrich-progress-{side}')).to_have_attribute('value', str(count))
            assert api.approvals == api.copies == 1

        notice.evaluate("element => element.setAttribute('data-test-notice', '')")
        review.click()
        approve = page.locator('#enrich-publish-approve')
        expect(approve).to_be_visible()
        assert not any('/rebuild-activity-detail.' in request['url'] for request in s.requests)
        if mode != 'native':
            page.route(chunk_path, intercept_renderer)
            with page.expect_request(chunk_path) as chunk:
                approve.click()
        else:
            approve.click()

        def expect_cleared():
            expect(notice).to_be_empty()
            for side in ('local', 'backup'):
                expect(page.locator(f'#enrich-progress-{side}-text')).to_be_empty()

        def clear_notice():
            page.locator('#enrich-check-destinations').click()
            expect(review).to_be_visible()
            expect_cleared()

        try:
            expect(run).to_be_focused()
            run.press('Enter')
            check_recovery()
            if mode == 'reset':
                clear_notice()
            elif mode == 'deferred':
                notice.evaluate('element => { element.firstChild.nativeNotice = true }')
        finally:
            if held.route:
                held.release()
        if mode != 'native':
            loaded = page.evaluate('url => import(url).then(() => true, () => false)', chunk.value.url)
            assert loaded == (mode != 'failed')
            if mode == 'deferred':
                page.wait_for_function("() => !document.getElementById('enrich-publish-status').firstChild?.nativeNotice")
        if mode == 'reset':
            expect_cleared()
        else:
            check_recovery()
            clear_notice()
        assert api.approvals == api.copies == 1


def manual_publication_pause(harness, viewport):
    api = ManualPublication(hold_batch=True)
    with library(harness, viewport, 'manual copy pauses once after an in-flight batch', api) as s:
        page = s.page
        open_manual_publication(page)
        page.locator('#enrich-publish-review').click()
        page.locator('#enrich-publish-approve').click()
        run = page.locator('#enrich-publish-run')
        expect(run).to_be_focused()
        with page.expect_request('**/*?op=organizenext'):
            run.click()
        pause = page.get_by_role('button', name='Pausar após este lote')
        with page.expect_response('**/*?op=organizenext'):
            pause.click()
            api.pending_batch.release()
        notice = page.locator('#enrich-publish-status')
        expect(run).to_be_enabled()
        expect(run).to_be_focused()
        expect(notice).to_have_text('Cópia pausada.')
        for side, count in (('local', 1), ('backup', 0)):
            expect(page.locator(f'#enrich-progress-{side}-text')).to_have_text(f'{count} de 2 verificadas · pausado')
        assert api.approvals == api.copies == 1
        run.press('Enter')
        expect(notice).to_have_text('Cópia concluída e conferida.')
        assert api.approvals == 1 and api.copies == 2


def destination_check_cancel(harness, viewport):
    class CheckAPI(Library):
        check = {'id': 'a' * 64, 'run': 'b' * 64, 'letter': 'K', 'phase': 'checking'}

        def __init__(self):
            super().__init__()
            self.cancel = Held()
            self.attempts = []

        def __call__(self, action, route, request):
            op = urlsplit(request.url).query
            if action == 'telegram-mtproto' and op == 'op=rebuildcheckstatus' and request.method == 'GET':
                route.fulfill(json={'state': 'rebuild_check_status', 'check': self.check})
                return True
            if action == 'telegram-mtproto' and op == 'op=rebuildcheckcancel' and request.method == 'POST':
                body = request.post_data_json
                assert body == {'run': self.check['run'], 'confirm': True}
                self.attempts.append(body)
                if len(self.attempts) == 1:
                    return self.cancel.hold(route, status=409, json={'state': 'rebuild_check_cancel_conflict'})
                self.check = {**self.check, 'phase': 'cancelled'}
                route.fulfill(json={'state': 'rebuild_check_cancelled', 'check': self.check})
                return True
            assert not op.endswith(('approve', 'next'))
            return super().__call__(action, route, request)

    api = CheckAPI()
    with library(harness, viewport, 'destination check cancellation and retry', api) as s:
        page = s.page
        panel = page.locator('#enrich-check')
        summary = panel.locator('#enrich-check-status')
        feedback = panel.locator('#enrich-check-feedback')
        cancel = panel.get_by_role('button', name='Cancelar conferência')
        visible_text(summary, 'Letra K · Em andamento no leitor.')
        expect(summary).to_have_attribute('role', 'status')
        expect(feedback).to_have_attribute('role', 'status')
        with page.expect_request('**/*?op=rebuildcheckcancel'):
            cancel.click()
        visible_text(feedback, 'Cancelando a conferência no leitor…')
        expect(cancel).to_be_disabled()
        api.cancel.release()
        visible_text(feedback, 'A situação da conferência mudou. Consultando o leitor…')
        visible_text(summary, 'Letra K · Em andamento no leitor.')
        expect(cancel).to_be_enabled()
        cancel.click()
        visible_text(summary, 'Letra K · Conferência cancelada.')
        expect(feedback).to_be_empty()
        expect(cancel).to_be_hidden()
        expect(panel.get_by_role('heading')).to_be_focused()
        assert len(api.attempts) == 2
        assert not api.writes


def manual_publication_cooldown(harness, viewport, deferred=True):
    api = ManualPublication(cooldown=True)
    with library(harness, viewport, 'manual copy pauses and reopens after cooldown', api) as s:
        page = s.page
        open_manual_publication(page)
        review = page.locator('#enrich-publish-review')
        run = page.locator('#enrich-publish-run')
        pause = page.locator('#enrich-publish-pause')
        reopen = page.locator('#enrich-publish-reopen')
        feedback = page.locator('#enrich-publish-status')
        storage_key = 'rhea:telegram:copy:v1:' + API + '/telegram-mtproto'

        review.click()
        expect(review).to_have_text(re.compile(r'^Aguarde \d+ s$'))
        expect(review).to_be_disabled()
        page.clock.run_for(6_000)
        expect(review).to_have_text('Revisar publicação')
        expect(review).to_be_enabled()
        assert api.preview_requests == 1 and not api.approvals

        review.click()
        page.locator('#enrich-publish-approve').click()
        expect(run).to_be_focused()
        run.click()
        expect(pause).to_have_text('Pausar retomada automática')
        expect(pause).to_be_visible()
        expect(run).to_have_text(re.compile(r'^Aguarde \d+ s$'))
        expect(run).to_be_disabled()
        for side, count in (('local', 1), ('backup', 0)):
            expect(page.locator(f'#enrich-progress-{side}-text')).to_have_text(f'{count} de 2 verificadas · pausado')
            expect(page.locator(f'#enrich-progress-{side}')).to_have_attribute('value', str(count))
        pause.click()
        visible_text(feedback, 'Retomada automática pausada.')
        expect(pause).to_be_hidden()
        saved = page.evaluate('key => JSON.parse(localStorage.getItem(key))', storage_key)
        assert saved['selection'] == api.plan and saved['automatic'] is False
        assert api.approvals == 1 and api.copies == 2

        chunk_path = '**/rebuild-activity-detail.*.js'
        held = Held()

        def hold_renderer(route):
            path = DIST / urlsplit(route.request.url).path.lstrip('/')
            held.hold(route, content_type='text/javascript', body=path.read_bytes())

        if deferred:
            page.route(chunk_path, hold_renderer)
            with page.expect_request(chunk_path) as chunk:
                load_library(s, page.reload)
        else:
            load_library(s, page.reload)
        try:
            expect(reopen).to_be_visible()
            expect(run).to_have_text(re.compile(r'^Aguarde \d+ s$'))
            expect(run).to_be_disabled()
            visible_text(feedback, 'Reabra a cópia salva para continuar.')
            assert api.copies == 2

            page.clock.run_for(31_000)
            expect(run).to_be_hidden()
            expect(reopen).to_be_visible()
            assert api.copies == 2
            reopen.click()
            expect(reopen).to_be_hidden()
            expect(run).to_have_text('Retomar cópia')
            expect(run).to_be_focused()
            assert api.copies == 2
            if deferred:
                run.evaluate('button => { button.firstChild.nativeLabel = true }')
        finally:
            if deferred:
                held.release()
        if deferred:
            page.evaluate('async url => { await import(url) }', chunk.value.url)
            page.wait_for_function("() => !document.getElementById('enrich-publish-run').firstChild?.nativeLabel")
            expect(run).to_have_text('Retomar cópia')
            expect(run).to_be_focused()

        run.press('Enter')
        visible_text(feedback, 'Cópia concluída e conferida.')
        for side in ('local', 'backup'):
            expect(page.locator(f'#enrich-progress-{side}-text')).to_have_text('2 de 2 verificadas · concluído')
        assert api.approvals == 1 and api.copies == 3
        assert page.evaluate('key => localStorage.getItem(key)', storage_key) is None


class Rebuild(Library):
    """Two episodes and one inserted cover. No write is accepted before the UI is ready."""

    order = (2147483647, 501, 601)

    def __init__(self):
        super().__init__()
        self.topics = [{'id': 1, 'title': 'Requests'}, {'id': 30, 'title': 'Letter K'},
                       {'id': 31, 'title': 'Letter K [NEW]'}]
        self.plan = None
        self.authorizing = False
        self.approvals = 0
        self.polls = 0

    def receipts(self, start):
        return [{'sourceId': i, 'destinationId': start + n} for n, i in enumerate(self.order)]

    def __call__(self, action, route, request):
        query = urlsplit(request.url).query
        data = request.post_data_json if request.post_data else None
        status = 200
        if action == 'telegram-reference' and request.method == 'GET' and not query:
            route.fulfill(body='# Animes\n## Kite\n[Fixture] Kite - 01 [1080p]\n', content_type='text/plain')
            return True
        if action == 'anime-metadata' and not query:
            if request.method == 'GET':
                body = {'malConfigured': True}
            elif request.method == 'POST' and data == {'title': 'Kite', 'provider': 'mal'}:
                body = {'state': 'candidates', 'candidates': [
                    {'id': 9001, 'provider': 'mal', 'titles': ['Kite'], 'format': 'TV', 'year': 2020,
                     'episodes': 12, 'studios': ['Studio'], 'genres': ['Drama']}]}
            elif request.method == 'POST' and data == {'malId': 9001}:
                body = {'state': 'candidates', 'candidates': [{'id': 9001, 'provider': 'mal', 'relations': []}]}
            else:
                return 'unhandled'
        elif action != 'telegram-mtproto' or request.method != 'POST':
            return super().__call__(action, route, request)
        elif query == 'op=forumtopics' and data == {'cursor': None, 'scope': 'backup'}:
            body = {'state': 'forum_topics', 'forum': {'channelId': '11111', 'next': None, 'scope': 'backup',
                    'topics': [{'id': 80, 'title': 'Letra "K"'}]}}
        elif query == 'op=forumpage' and data == {'topicId': 30, 'cursor': None}:
            body = {'state': 'forum_page', 'forum': {'channelId': '22222', 'next': None, 'topicId': 30,
                    'posts': [{'id': 601, 'kind': 'document', 'filename': '[Fixture] Kite - 02 [1080p].mkv',
                               'sizeBytes': 2000}]}}
        elif query == 'op=rebuildcheck' and not self.plan:
            plan = data['selection']
            assert data == {'selection': plan}
            assert plan == {'currentTopicId': 30, 'replacementTopicId': 31, 'sourceTopicId': 1,
                            'backupTopicId': 80, 'letter': 'K', 'beforeId': None, 'ids': [501],
                            'order': [501, 601], 'blockIds': [501, 601], 'publications': plan['publications']}
            cover, = plan['publications']
            assert cover == {'id': 501, 'kind': 'insert', 'text': cover['text'], 'bold': 4}
            assert cover['text'].startswith('Kite [2,93 KiB]')
            self.plan = plan
            body = {'state': 'mirror_preview', 'mirror': {
                'approval': 'C' * 43, 'expiresAt': int(CLOCK.timestamp() * 1000) + 300000,
                'source': 'Origin', 'destination': 'Backup', 'localDestination': 'Letter K [NEW]',
                'total': 3, 'posts': [{'id': i, 'label': 'Sample', 'kind': 'text' if n == 0 else 'document'}
                                      for n, i in enumerate(self.order)]}}
        elif query == 'op=rebuildapprove':
            self.approvals += 1
            assert self.authorizing and self.approvals == 1 and self.plan
            assert data == {**self.plan, 'approval': 'C' * 43, 'confirm': True}, 'Rebuild approval mismatch'
            # Different local and backup counts: a panel that reads one receipt list for both sides fails.
            body = {'state': 'mirror_progress', 'queued': True,
                    'mirror': {'total': 3, 'copies': self.receipts(800)[:1], 'localCopies': self.receipts(400)[:2]}}
        elif query == 'op=rebuildstatus':
            assert self.approvals == 1 and data == self.plan
            self.polls += 1
            if self.polls == 1:
                status, body = 429, {'state': 'rate_limited', 'retryAfter': 30}
            else:
                body = {'state': 'mirror_done', 'mirror': {
                    'total': 3, 'copies': self.receipts(800), 'localCopies': self.receipts(400)}}
        else:
            return super().__call__(action, route, request)
        route.fulfill(status=status, json=body)
        return True


def rebuild(harness, viewport):
    api = Rebuild()
    with library(harness, viewport, 'letter approval, reload and receipts', api) as s:
        page = s.page
        chunk_path = '**/operation-figures.*.js'
        held = Held()

        def hold_figures(route):
            path = DIST / urlsplit(route.request.url).path.lstrip('/')
            held.hold(route, content_type='text/javascript', body=path.read_bytes())

        def copy_progress(local, backup, state):
            for side, count, name in (('local', local, 'Tópico [NEW]'), ('backup', backup, 'Backup')):
                expect(page.locator(f'#enrich-progress-{side}-text')).to_have_text(f'{count} de 3 verificadas · {state}')
                bar = page.get_by_role('progressbar', name=name, exact=True)
                expect(bar).to_be_visible()
                expect(bar).to_have_attribute('value', str(count))
                expect(bar).to_have_attribute('max', '3')

        page.get_by_role('button', name='Continuar para os tópicos').click()
        page.locator('#forum-organize').click()
        expect(page.locator('#enrich-letter-title')).to_be_focused()
        assert not any('/operation-figures.' in request['url'] for request in s.requests)
        page.route(chunk_path, hold_figures)
        with page.expect_request(chunk_path) as chunk:
            page.get_by_role('button', name='Organizar letra K').click()

        expect(page.locator('#enrich-rebuild-title')).to_be_focused()
        authorize = page.get_by_role('button', name='Autorizar escrita', exact=True)
        counts = page.locator('#enrich-plan-counts')
        enrichment = page.locator('#enrich-plan-enrichment')
        try:
            expect(authorize).to_be_enabled(timeout=12000)
            visible_text(page.locator('#enrich-op-state'), 'Pronta para autorizar')
            expect(counts).to_be_visible()
            expect(counts.locator('li')).to_have_text(['2 blocos de obras', '2 publicações'])
            expect(enrichment.locator('li')).to_have_text(['1 ficha'])
            counts.locator('li').first.evaluate("item => item.setAttribute('data-test-native', '')")
            assert api.plan and not api.approvals
        finally:
            held.release()

        page.evaluate('async url => { await import(url) }', chunk.value.url)
        expect(counts.locator('[data-test-native]')).to_have_count(0)
        expect(counts.locator('li')).to_have_text(['2 blocos de obras', '2 publicações'])
        expect(counts.locator('li > b')).to_have_text(['2', '2'])
        expect(enrichment.locator('li')).to_have_text(['1 ficha'])
        assert not api.approvals
        expect(page.locator('#enrich-progress')).to_be_hidden()
        assert not any('/rebuild-activity-detail.' in request['url'] for request in s.requests)
        progress_held = Held()
        progress_path = '**/rebuild-activity-detail.*.js'

        def hold_progress(route):
            path = DIST / urlsplit(route.request.url).path.lstrip('/')
            progress_held.hold(route, content_type='text/javascript', body=path.read_bytes())

        page.route(progress_path, hold_progress)
        api.authorizing = True
        with page.expect_request(progress_path) as progress_chunk:
            authorize.click()
        wait = page.locator('#enrich-publish-wait')
        receipt_labels = '#enrich-progress strong'
        try:
            expect(authorize).to_be_disabled()
            copy_progress(2, 1, 'pausado')
            page.clock.run_for(2500)
            expect(wait).to_be_visible()
            copy_progress(2, 1, 'pausado')
            assert api.approvals == api.polls == 1
            page.locator(receipt_labels).evaluate_all('labels => labels.forEach(label => { label.firstChild.nativeReceipt = true })')
        finally:
            progress_held.release()
        page.evaluate('async url => { await import(url) }', progress_chunk.value.url)
        page.wait_for_function("""selector => [...document.querySelectorAll(selector)].every(
            label => label.firstChild && !label.firstChild.nativeReceipt)""", arg=receipt_labels)
        copy_progress(2, 1, 'pausado')
        assert api.approvals == api.polls == 1
        page.unroute(progress_path, hold_progress)

        api.authorizing = False
        load_library(s, page.reload)
        expect(wait).to_be_visible()
        page.clock.run_for(5000)
        assert api.polls == 1
        page.clock.run_for(30000)
        visible_text(page.locator('#enrich-publish-status'), 'Cópia concluída')
        copy_progress(3, 3, 'concluído')
        assert api.approvals == 1 and api.polls == 2



class RebuildWithoutIntake(Rebuild):
    """An existing letter must still have two destinations when Requests has no files for it."""

    order = (601,)

    def __init__(self, backup_mode):
        super().__init__()
        self.backup_mode = backup_mode
        self.forum_posts = [{'id': 501, 'kind': 'document', 'filename': '[Fixture] Tapestry - 01.mkv', 'sizeBytes': 1000}]
        self.created_backup = 0

    def __call__(self, action, route, request):
        query = urlsplit(request.url).query
        data = request.post_data_json if request.post_data else None
        if action == 'anime-metadata' and request.method == 'POST':
            raise AssertionError('Reordering existing files must preserve their sheets')
        if action != 'telegram-mtproto' or request.method != 'POST':
            return super().__call__(action, route, request)
        if query == 'op=forumtopics' and data == {'cursor': None, 'scope': 'backup'}:
            topics = [{'id': 80, 'title': 'Letra "K"', 'hasPublications': False}] if self.backup_mode == 'found' else []
            body = {'state': 'forum_topics', 'forum': {'channelId': '11111', 'next': None, 'scope': 'backup', 'topics': topics}}
        elif query == 'op=rebuilddestinations':
            assert data == {'letter': 'K', 'target': 'backup'} and self.backup_mode != 'found'
            self.created_backup += 1
            if self.backup_mode == 'blocked':
                route.fulfill(status=409, json={'state': 'rebuild_topic_blocked', 'reason': 'permission'})
                return True
            body = {'state': 'rebuild_topic_ready', 'channelId': '11111', 'topic': {'id': 80, 'title': 'Letter K'}}
        elif query == 'op=rebuildcheck':
            plan = data['selection']
            assert data == {'selection': plan}
            assert plan['currentTopicId'] == 30 and plan['replacementTopicId'] == 31 and plan['backupTopicId'] == 80
            assert plan['sourceTopicId'] == 1 and plan['letter'] == 'K' and plan['ids'] == []
            assert plan['order'] == list(self.order) and not plan.get('publications')
            self.plan = plan
            body = {'state': 'mirror_preview', 'mirror': {
                'approval': 'C' * 43, 'expiresAt': int(CLOCK.timestamp() * 1000) + 300000,
                'source': 'Origin', 'destination': 'Backup', 'localDestination': 'Letter K [NEW]',
                'total': 1, 'posts': [{'id': 601, 'label': 'Sample', 'kind': 'document'}]}}
        elif query == 'op=rebuildapprove':
            assert self.authorizing and self.plan and not self.approvals
            assert data == {**self.plan, 'approval': 'C' * 43, 'confirm': True}
            self.approvals += 1
            body = {'state': 'mirror_done', 'mirror': {
                'total': 1, 'copies': self.receipts(800), 'localCopies': self.receipts(400)}}
        else:
            return super().__call__(action, route, request)
        route.fulfill(json=body)
        return True


def rebuild_without_intake(harness, viewport):
    for backup_mode in ('found', 'missing', 'blocked'):
        api = RebuildWithoutIntake(backup_mode)
        with library(harness, viewport, 'existing letter with ' + backup_mode + ' backup', api) as s:
            page = s.page
            page.get_by_role('button', name='Continuar para os tópicos').click()
            page.locator('#forum-organize').click()
            page.get_by_role('button', name='Organizar letra K').click()
            authorize = page.get_by_role('button', name='Autorizar escrita', exact=True)
            expect(page.locator('#enrich-stage-sheets')).to_contain_text('Preservadas')
            expect(page.locator('#enrich-backup')).to_be_visible()
            if backup_mode == 'blocked':
                expect(page.locator('#enrich-backup-status')).to_contain_text('permissão')
                # Without a validated backup the panel withdraws the whole write action.
                expect(authorize).to_be_hidden()
                expect(page.locator('#enrich-write-authorize')).to_be_disabled()
                assert api.created_backup == 1 and not api.plan and not api.approvals
                continue
            expect(page.locator('#enrich-review-backup-topic li')).to_have_count(1)
            expect(authorize).to_be_enabled(timeout=12000)
            assert api.plan and api.approvals == 0 and api.created_backup == (backup_mode == 'missing')
            api.authorizing = True
            authorize.click()
            visible_text(page.locator('#enrich-publish-status'), 'Cópia concluída')
            for side in ('local', 'backup'):
                expect(page.locator(f'#enrich-progress-{side}-text')).to_have_text('1 de 1 verificadas · concluído')
            assert api.approvals == 1


if __name__ == '__main__':
    with sync_playwright() as pw, Harness(pw) as harness:
        for viewport in VIEWPORTS:
            reader(harness, viewport)
            telegram_check(harness, viewport)
            catalog(harness, viewport)
            catalog_preview_correction(harness, viewport)
            duplicate_suggestions(harness, viewport)
            duplicate_suggestions(harness, viewport, fail_chunk=True)
            letter_entry(harness, viewport)
            topics(harness, viewport)
            series_evidence(harness, viewport)
            approval(harness, viewport, 'stage_done')
            approval(harness, viewport, 'unavailable')
            queue(harness, viewport)
            rebuild_target_progress(harness, viewport)
            rebuild_activity_availability(harness, viewport)
            rebuild_activity_detail(harness, viewport)
            rebuild_activity_detail(harness, viewport, fail_chunk=True)
            rebuild_activity_stop(harness, viewport)
            manual_publication(harness, viewport)
            manual_publication_cooldown(harness, viewport)
            manual_publication_recovery(harness, viewport)
            manual_publication_recovery(harness, viewport, mode='failed')
            manual_publication_recovery(harness, viewport, mode='reset')
            manual_publication_pause(harness, viewport)
            destination_check_cancel(harness, viewport)
            rebuild(harness, viewport)
            rebuild_without_intake(harness, viewport)
            metadata_result(harness, viewport)
            recorded_audit(harness, viewport)
            enrollment(harness, viewport)
            mirror(harness, viewport)
