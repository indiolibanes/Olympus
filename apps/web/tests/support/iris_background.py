"""Characterize the observer for a synthetic background Drive job."""
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect

from support.ui_helpers import Held, visible_text


SOURCE = 'https://gallery.invalid/posts?tags=background'
ACCOUNT = 'synthetic-background-account'
TOKENS = ['background-1', 'background-2']


class BackgroundTransfer:
    def __init__(self):
        self.job = None
        self.commands = []
        self.status_unavailable = False
        self.cancellation = Held()

    def __call__(self, action, route, request):
        if action == 'mobile-drive' and request.method == 'GET':
            route.fulfill(json=dict(connected=True, account=ACCOUNT, files=[], next=''))
            return True
        if action != 'iris':
            return False
        query = parse_qs(urlsplit(request.url).query)
        mode = query.get('background', [None])[0]
        if mode == 'status':
            assert request.method == 'GET'
            if self.status_unavailable:
                route.fulfill(status=503, json={'error': 'Consulta sintética indisponível.'})
                return True
            after = int(query['after'][0])
            job = {**self.job, 'receipts': self.job['receipts'][after:]} if self.job else None
            route.fulfill(json=dict(available=True, account=ACCOUNT, job=job))
            return True
        assert request.method == 'POST'
        payload = request.post_data_json
        if mode is None:
            assert payload['mode'] == 'scan' and payload['url'] == SOURCE
            route.fulfill(json=dict(platform='danbooru', label='Synthetic background', next=None, items=[
                dict(token=token, historyKey=token, name=f'Original-{index}.png', title=f'Original {index}',
                     artists=[{'name': 'Artista sintético'}], platform='danbooru',
                     page=f'https://gallery.invalid/posts/{index}', postId=index, adult=False)
                for index, token in enumerate(TOKENS, 1)
            ]))
            return True
        self.commands.append(mode)
        assert request.headers['x-rhea-account'] == ACCOUNT
        if mode == 'start':
            assert payload['tokens'] == TOKENS
            self.job = dict(id=payload['id'], state='running', total=2, next=0, confirmed=0, failed=0, receipts=[])
        elif mode == 'cancel':
            assert payload == {'id': self.job['id']}
            if self.commands.count('cancel') == 1:
                return self.cancellation.hold(route, status=503, json={'error': 'Interrupção sintética indisponível.'})
            self.job['cancelRequested'] = True
        else:
            raise AssertionError(mode)
        route.fulfill(json=dict(available=True, account=ACCOUNT, job=self.job))
        return True


def background_transfer(h, viewport):
    api = BackgroundTransfer()
    with h.scenario('Íris background transfer feedback and interruption', viewport, api=api) as s:
        p = s.page
        with p.expect_response(lambda response: 'background=status' in response.url):
            p.goto(h.base + '/olympus/iris/')
        status = p.locator('#iris-background-status')
        cancel = p.locator('#iris-background-cancel')
        previous = p.locator('#iris-last-transfer')
        start = p.locator('#iris-save-drive')
        for view in (status, cancel, previous):
            expect(view).to_be_hidden()
        p.locator('#iris-url').fill(SOURCE)
        p.locator('#iris-scan').click()
        expect(p.locator('#iris-grid li')).to_have_count(2)
        p.locator('#iris-select').click()
        expect(start).to_be_disabled()
        assert not api.commands
        p.locator('#iris-rights').check()
        start.press('Enter')
        visible_text(status, 'Em segundo plano · Arquivos salvos no Drive: 0 de 2.')
        expect(status).to_have_attribute('role', 'status')
        expect(status).to_have_attribute('aria-atomic', 'true')
        expect(status).to_contain_text('O envio continua com a aba minimizada.')
        expect(previous).to_be_hidden()
        expect(cancel).to_have_text('Interromper envio ao Drive')
        expect(cancel).to_be_enabled()
        status_node = status.element_handle()
        cancel_node = cancel.element_handle()
        for element in ('#iris-progress', '#iris-pack-cancel', '#iris-following-export-status'):
            expect(p.locator(element)).to_be_hidden()

        api.status_unavailable = True
        p.evaluate("window.dispatchEvent(new Event('online'))")
        expect(status).to_have_text('O estado do envio será conferido quando a conexão voltar.', timeout=10_000)
        expect(cancel).to_be_enabled()
        api.status_unavailable = False
        p.evaluate("window.dispatchEvent(new Event('online'))")
        visible_text(status, 'O envio continua com a aba minimizada.')

        with p.expect_request(lambda request: 'background=cancel' in request.url):
            cancel.press('Enter')
        try:
            expect(cancel).to_be_disabled()
        finally:
            api.cancellation.release()
        visible_text(status, 'Interrupção sintética indisponível.')
        expect(cancel).to_be_enabled()
        cancel.press('Enter')
        visible_text(status, 'Encerrando após o arquivo atual…')
        expect(cancel).to_be_disabled()
        expect(status).to_contain_text('0 de 2')
        expect(previous).to_be_hidden()
        assert status.evaluate('(current, previous) => current === previous', status_node)
        assert cancel.evaluate('(current, previous) => current === previous', cancel_node)

        api.job.update(state='canceled', confirmed=1, next=1, receipts=[
            dict(index=0, at=1780000000000, historyKey=TOKENS[0],
                 file={'id': 'synthetic-receipt', 'name': 'Original-1.png'}, path='Illusts/Synthetic')
        ])
        p.reload()
        visible_text(previous.locator('summary'), 'Último lote em segundo plano')
        expect(status).to_be_hidden()
        expect(cancel).to_be_hidden()
        expect(previous.locator('p')).to_be_hidden()
        previous.locator('summary').press('Enter')
        expect(previous.locator('p')).to_have_text(
            'Arquivos salvos no Drive: 1 de 2. 1 pendente. Envio interrompido.')
        p.locator('#iris-url').fill(SOURCE)
        p.locator('#iris-scan').click()
        visible_text(p.locator('#iris-status'), '2 mídias encontradas.')
        p.locator('#iris-gallery-title').press('Enter')
        visible_text(p.locator('#iris-grid li').first, 'Download solicitado em')
        assert api.commands == ['start', 'cancel', 'cancel']
        s.assert_clean()
        print(viewport, 'background status, interruption and durable receipt')
