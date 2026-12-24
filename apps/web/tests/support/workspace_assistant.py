"""Exercise the built Assistant with a synthetic MCP API."""

import json
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect

from support.rhea_harness import API
from support.ui_helpers import Held

REQUEST = 'A' * 43
PROOF = 'B' * 43
RENEWED_PROOF = 'C' * 43
DISCARDED_REQUEST = ('O pedido do assistente chegou sem uma conexão preparada e foi descartado. '
                     'Toque em Conectar no assistente desejado e só depois inicie a conexão nele, neste navegador.')
DECISIONS = ('#mcp-approve', '#mcp-allow-propose', '#mcp-allow-organize', '#mcp-allow-upload', '#mcp-deny')


class Assistant:
    def __init__(self, *, consent=False, legacy=False):
        self.consent = consent
        self.legacy = legacy
        self.grants = [dict(id='synthetic-grant', client='ChatGPT', provider='gpt',
                            scope='relay:read' if legacy else 'rhea:read', active=True,
                            persistent=True, expires=1796126400)]
        self.clients = []
        self.posts = []
        self.pending = Held()
        self.hold_grants = False
        self.hold_plans = False
        self.hold_review = False
        self.hold_approval = False
        self.grants_unavailable = False
        self.review_missing = False
        self.review_account = 'Drive sintético'
        self.review_proof = PROOF
        self.approval_status = 200
        self.plan_state = 'PROPOSED'

    def __call__(self, action, route, request):
        if action == 'mcp-grants' and request.method == 'GET':
            if self.grants_unavailable:
                route.fulfill(status=503, json={'error': 'Conexões temporariamente indisponíveis.'})
                return True
            result = dict(endpoint='https://mcp.example.test/mcp', grants=self.grants,
                          namespace='relay' if self.legacy else 'rhea')
            if not self.legacy:
                result.update(mode='private', configured=True, owner=False, subject='synthetic-subject',
                              identities=[], events=[], clients=self.clients, invites=[], drive='connected')
            if self.hold_grants:
                self.hold_grants = False
                return self.pending.hold(route, json=result)
            route.fulfill(json=result)
            return True
        if action == 'mcp-review' and self.consent and request.method == 'GET':
            assert parse_qs(urlsplit(request.url).query) == {'id': [REQUEST]}
            if self.review_missing:
                route.fulfill(status=404, json={'error': 'Solicitação expirada.'})
                return True
            result = dict(id=REQUEST, client='ChatGPT', label='Conexão sintética', account=self.review_account,
                          redirectOrigin='https://assistant.example.test', redirectPath='/callback',
                          canOrganize=True, canPropose=True, canUpload=True, proof=self.review_proof)
            if self.hold_review:
                self.hold_review = False
                return self.pending.hold(route, json=result)
            route.fulfill(json=result)
            return True
        if action == 'mcp-plans' and request.method == 'GET':
            plans = [] if self.consent or self.legacy else [dict(
                id='synthetic-plan', action='rhea_prepare_upload', client='ChatGPT', state=self.plan_state,
                payload=dict(name='Arquivo sintético', destination=dict(path='Raiz sintética'), size=12),
            )]
            if self.hold_plans:
                self.hold_plans = False
                return self.pending.hold(route, json=dict(plans=plans))
            route.fulfill(json=dict(plans=plans))
            return True
        if request.method != 'POST' or not action.startswith('mcp-'):
            return False
        self.posts.append((action, request.post_data_json))
        if action == 'mcp-start':
            route.fulfill(json={'prepared': True})
            return True
        if action == 'mcp-approve' and self.consent:
            result = (dict(callback='/olympus/#assistente') if self.approval_status == 200
                      else dict(error=f'Falha sintética HTTP {self.approval_status}.'))
            if self.hold_approval:
                self.hold_approval = False
                return self.pending.hold(route, status=self.approval_status, json=result)
            route.fulfill(status=self.approval_status, json=result)
            return True
        if action == 'mcp-plan-review':
            self.plan_state = 'USER_REVIEW'
            route.fulfill(json=dict(reviewed=True))
            return True
        if action == 'mcp-plan-execute':
            self.plan_state = 'VERIFIED'
            route.fulfill(json=dict(result=dict(preparationOnly=True, folderId='synthetic-folder')))
            return True
        return 'unhandled'


def open_advanced(page):
    advanced = page.locator('.assistant-advanced')
    if not advanced.evaluate('element => element.open'):
        advanced.locator(':scope > summary').click()
    expect(page.locator('#mcp-refresh')).to_be_visible()


def providers_and_plans(scenario, base, mock, snapshot=None):
    page = scenario.page
    clients = [('gpt', 'ChatGPT'), ('claude', 'Claude'), ('gemini', 'Gemini'), ('antigravity', 'Antigravity')]
    mock.clients = [dict(id='synthetic-' + key, label=name, provider=key, auth='oauth')
                    for key, name in clients]
    # Capture clipboard writes in this synthetic browser, without accessing the system clipboard.
    page.add_init_script("""
        window.syntheticClipboard = [];
        Object.defineProperty(navigator, 'clipboard', {value: {
            writeText: async text => { window.syntheticClipboard.push(text); }
        }});
    """)
    page.goto(base + '/olympus/#assistente')
    expect(page.locator('#assistant-mcp-state')).to_have_text('MCP autorizado · somente leitura.')
    expect(page.locator('#mcp-revoke-global')).to_be_hidden()
    expect(page.locator('#mcp-endpoint')).to_have_value('https://mcp.example.test/mcp')
    expect(page.locator('#mcp-endpoint')).to_have_attribute('data-namespace', 'rhea')
    expect(page.get_by_role('list', name='Dispositivos conectados a ChatGPT')).to_contain_text('Somente leitura')
    if snapshot:
        snapshot('read-only', page.locator('#assistente'))
    page.get_by_role('button', name='Copiar URL do MCP').click()
    expect(page.locator('#mcp-copy-status')).to_have_text('URL copiada.')
    assert page.evaluate('window.syntheticClipboard') == ['https://mcp.example.test/mcp']
    expect(page.locator('#assistant-brand-tabs')).to_be_hidden()
    expected = []
    for key, name in clients:
        button = page.get_by_role('button', name='Conectar ' + name, exact=True)
        button.focus()
        button.press('Enter')
        expected.append(('mcp-start', {'client': 'synthetic-' + key, 'label': name}))
        expect(page.locator('#mcp-notice')).to_contain_text('Agora inicie a autorização em ' + name)
        assert mock.posts == expected
        expect(page.locator('#mcp-approval')).to_be_hidden()
    expect(page.locator('#mcp-copy-status')).to_contain_text('Configuração do Antigravity copiada')
    config = json.loads(page.evaluate('window.syntheticClipboard.at(-1)'))
    assert config == {'mcpServers': {'olympus': {'serverUrl': 'https://mcp.example.test/mcp',
                                                'oauth': {'clientId': 'synthetic-antigravity'}}}}
    page.get_by_role('button', name='Revisar esta proposta').click()
    expect(page.get_by_role('button', name='Confirmar destino')).to_be_visible()
    expected.append(('mcp-plan-review', {'id': 'synthetic-plan'}))
    assert mock.posts == expected
    page.get_by_role('button', name='Confirmar destino').click()
    link = page.get_by_role('link', name='Abrir pasta e selecionar o arquivo')
    expect(link).to_have_attribute('href', '/olympus/arquivos?folder=synthetic-folder#explorador')
    expected.append(('mcp-plan-execute', {'id': 'synthetic-plan', 'confirmed': True}))
    assert mock.posts == expected
    scenario.assert_clean()


def legacy_namespace(scenario, base):
    page = scenario.page
    page.goto(base + '/olympus/arquivos/#assistente')
    expect(page.locator('#assistant-mcp-state')).to_have_text('MCP autorizado · somente leitura.')
    expect(page.locator('#mcp-endpoint')).to_have_attribute('data-namespace', 'relay')
    expect(page.get_by_role('list', name='Dispositivos conectados a ChatGPT')).to_contain_text('Somente leitura')
    expect(page.locator('#mcp-security-details')).to_be_hidden()
    expect(page.locator('#mcp-revoke-all')).to_be_hidden()
    expect(page.locator('#mcp-revoke-global')).to_be_hidden()
    page.get_by_role('button', name='Gemini', exact=True).click()
    expect(page.locator('#mcp-copy-status')).to_have_text('Gemini ainda não está disponível.')
    assert not scenario.api.posts
    scenario.assert_clean()


def provider_select_without_brand_tabs(scenario, base):
    page = scenario.page
    page.goto(base + '/olympus/#explorador')
    page.locator('#assistant-brand-tabs').evaluate('tabs => tabs.remove()')
    page.evaluate("location.hash = '#assistente'")
    expect(page.locator('#assistant-mcp-state')).to_have_text('MCP autorizado · somente leitura.')
    expect(page.get_by_role('list', name='Dispositivos conectados a ChatGPT')).to_contain_text('Somente leitura')
    expect(page.get_by_role('button', name='Copiar URL do MCP')).to_be_visible()
    expect(page.locator('#assistant-provider')).to_be_hidden()
    expect(page.get_by_role('button', name='Revisar esta proposta')).to_be_visible()
    assert not scenario.api.posts
    scenario.assert_clean()


def open_consent(page, base):
    page.goto(base + '/olympus/?mcp_request=' + REQUEST + '#mcp-review')
    for decision in DECISIONS:
        expect(page.locator(decision)).to_be_visible()
        expect(page.locator(decision)).to_be_enabled()
    expect(page.locator('#mcp-consent-text')).to_contain_text('Drive sintético')
    assert REQUEST not in page.url
    assert page.evaluate("sessionStorage.getItem('rhea-mcp-request')") == REQUEST


def decisions_disabled(page):
    for decision in DECISIONS:
        expect(page.locator(decision)).to_be_disabled(timeout=1000)


def consent(scenario, base, mock, *, revalidate=False, accepted=True):
    page = scenario.page
    open_consent(page, base)
    approve = page.locator('#mcp-approve')
    assert not mock.posts
    if revalidate:
        open_advanced(page)
        mock.hold_grants = True
        with page.expect_request(base + API + '/mcp-grants'):
            page.locator('#mcp-refresh').click()
        decisions_disabled(page)
        mock.pending.release()
        expect(approve).to_be_enabled()
    decision = approve if accepted else page.locator('#mcp-deny')
    decision.click()
    page.wait_for_url(base + '/olympus/#assistente')
    assert mock.posts == [('mcp-approve', {'id': REQUEST, 'accepted': accepted, 'proof': PROOF})]
    assert page.evaluate("sessionStorage.getItem('rhea-mcp-request')") is None
    scenario.assert_clean()


def approval_error(scenario, base, mock, status):
    page = scenario.page
    open_consent(page, base)
    mock.approval_status = status
    mock.hold_approval = True
    with page.expect_request(base + API + '/mcp-approve'):
        page.locator('#mcp-allow-propose').click()
    decisions_disabled(page)
    if status == 409:
        # A queued click must not submit another decision while the first is in flight.
        page.locator('#mcp-deny').dispatch_event('click')
        mock.hold_review = True
        mock.review_proof = RENEWED_PROOF
        mock.review_account = 'Outro Drive sintético'
        with page.expect_request(lambda request: '/mcp-review?' in request.url):
            mock.pending.release()
        decisions_disabled(page)
        mock.pending.release()
        expect(page.locator('#mcp-consent-text')).to_contain_text('Outro Drive sintético')
    elif status == 404:
        mock.review_missing = True
        mock.pending.release()
        expect(page.locator('#mcp-notice')).to_have_text(DISCARDED_REQUEST)
        expect(page.locator('#mcp-approval')).to_be_hidden()
        assert page.evaluate("sessionStorage.getItem('rhea-mcp-request')") is None
    else:
        mock.pending.release()
        expect(page.locator('#mcp-notice')).to_have_text('Falha sintética HTTP 503.')
        assert page.evaluate("sessionStorage.getItem('rhea-mcp-request')") == REQUEST
    expected = [('mcp-approve', {'id': REQUEST, 'accepted': True, 'organize': False,
                                'propose': True, 'proof': PROOF})]
    assert mock.posts == expected
    if status != 404:
        mock.approval_status = 200
        for decision in DECISIONS:
            expect(page.locator(decision)).to_be_enabled()
        page.locator('#mcp-approve').click()
        page.wait_for_url(base + '/olympus/#assistente')
        expected.append(('mcp-approve', {'id': REQUEST, 'accepted': True,
                                         'proof': RENEWED_PROOF if status == 409 else PROOF}))
        assert mock.posts == expected
        assert page.evaluate("sessionStorage.getItem('rhea-mcp-request')") is None
    scenario.assert_clean()


def superseded_review(scenario, base, mock):
    page = scenario.page
    open_consent(page, base)
    open_advanced(page)
    mock.hold_review = True
    with page.expect_request(lambda request: '/mcp-review?' in request.url):
        page.locator('#mcp-refresh').click()
    decisions_disabled(page)
    mock.review_proof = RENEWED_PROOF
    mock.review_account = 'Outro Drive sintético'
    page.locator('#mcp-refresh').click()
    expect(page.locator('#mcp-consent-text')).to_contain_text('Outro Drive sintético')
    mock.pending.release()
    page.wait_for_load_state('networkidle')
    expect(page.locator('#mcp-consent-text')).to_contain_text('Outro Drive sintético')
    assert not mock.posts
    page.locator('#mcp-approve').click()
    page.wait_for_url(base + '/olympus/#assistente')
    assert mock.posts == [('mcp-approve', {'id': REQUEST, 'accepted': True, 'proof': RENEWED_PROOF})]
    scenario.assert_clean()


def stale_plans(scenario, base, mock):
    page = scenario.page
    mock.hold_plans = True
    with page.expect_request(base + API + '/mcp-plans'):
        page.goto(base + '/olympus/#assistente')
    open_advanced(page)
    mock.grants_unavailable = True
    page.locator('#mcp-refresh').click()
    expect(page.locator('#mcp-notice')).to_have_text('Conexões temporariamente indisponíveis.')
    mock.pending.release()
    page.wait_for_load_state('networkidle')
    expect(page.locator('#mcp-proposals')).to_be_hidden()
    assert not mock.posts
    scenario.assert_clean()


def expired_consent(scenario, base, mock):
    mock.review_missing = True
    page = scenario.page
    page.goto(base + '/olympus/?mcp_request=' + REQUEST + '#mcp-review')
    expect(page.locator('#mcp-notice')).to_have_text(DISCARDED_REQUEST)
    expect(page.locator('#mcp-approval')).to_be_hidden()
    assert page.evaluate("sessionStorage.getItem('rhea-mcp-request')") is None
    assert not mock.posts
    scenario.assert_clean()


def check_assistant(harness, viewport, *, revalidate=True, snapshot=None):
    api = Assistant()
    with harness.scenario('Assistant providers and plans', viewport, api=api) as scenario:
        providers_and_plans(scenario, harness.base, api, snapshot)
    with harness.scenario('Assistant legacy namespace', viewport, api=Assistant(legacy=True)) as scenario:
        legacy_namespace(scenario, harness.base)
    api = Assistant(consent=True)
    with harness.scenario('Assistant explicit consent', viewport, api=api) as scenario:
        consent(scenario, harness.base, api, revalidate=revalidate)
    api = Assistant(consent=True)
    with harness.scenario('Assistant consent declined', viewport, api=api) as scenario:
        consent(scenario, harness.base, api, accepted=False)
    api = Assistant(consent=True)
    with harness.scenario('Assistant consent expired', viewport, api=api) as scenario:
        expired_consent(scenario, harness.base, api)
    if revalidate:
        api = Assistant()
        with harness.scenario('Assistant superseded proposal response', viewport, api=api) as scenario:
            stale_plans(scenario, harness.base, api)
        with harness.scenario('Assistant without optional brand tabs', viewport, api=Assistant()) as scenario:
            provider_select_without_brand_tabs(scenario, harness.base)
        for status in (409, 404, 503):
            api = Assistant(consent=True)
            with harness.scenario(f'Assistant approval HTTP {status}', viewport, api=api) as scenario:
                approval_error(scenario, harness.base, api, status)
        api = Assistant(consent=True)
        with harness.scenario('Assistant superseded consent review', viewport, api=api) as scenario:
            superseded_review(scenario, harness.base, api)
