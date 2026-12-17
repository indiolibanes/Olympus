"""Exercise the built Assistant with a synthetic MCP API."""

import json
import re
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect

from support.rhea_harness import API
from support.ui_helpers import Held

REQUEST = 'A' * 43
PROOF = 'B' * 43


class Assistant:
    def __init__(self, *, consent=False, legacy=False):
        self.consent = consent
        self.legacy = legacy
        self.grants = [dict(id='synthetic-grant', client='ChatGPT', provider='gpt',
                            scope='relay:read' if legacy else 'rhea:read', active=True,
                            persistent=True, expires=1796126400)]
        self.posts = []
        self.pending = Held()
        self.hold_grants = False
        self.hold_plans = False
        self.grants_unavailable = False
        self.review_missing = False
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
                              identities=[], events=[], clients=[], invites=[], drive='connected')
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
            route.fulfill(json=dict(id=REQUEST, client='ChatGPT', label='Conexão sintética', account='Drive sintético',
                                    redirectOrigin='https://assistant.example.test', redirectPath='/callback',
                                    canOrganize=True, canPropose=False, proof=PROOF))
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
        if action == 'mcp-approve' and self.consent:
            route.fulfill(json=dict(callback='/rhea/#assistente'))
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


def providers_and_plans(scenario, base, mock, snapshot=None):
    page = scenario.page
    page.goto(base + '/rhea/#assistente')
    expect(page.locator('#assistant-mcp-state')).to_have_text('MCP autorizado · somente leitura.')
    expect(page.locator('#mcp-revoke-global')).to_be_hidden()
    expect(page.locator('#mcp-endpoint')).to_have_value('https://mcp.example.test/mcp')
    expect(page.locator('#mcp-message-text')).to_have_value(
        re.compile('rhea_connection_status'))
    if snapshot:
        snapshot('read-only', page.locator('#assistente'))
    page.get_by_role('button', name='Claude', exact=True).click()
    expect(page.locator('#assistant-brand-name')).to_have_text('Claude')
    expect(page.locator('#assistant-mcp-state')).to_have_text('Sem autorização MCP nesta sessão.')
    page.get_by_role('button', name='Gemini', exact=True).click()
    expect(page.locator('#assistant-brand-name')).to_have_text('Gemini CLI')
    expect(page.locator('#mcp-cli')).to_be_visible()
    config = json.loads(page.locator('#mcp-cli-json').input_value())
    assert config['mcpServers']['rheaDrive']['oauth']['scopes'] == ['rhea:read']
    expect(page.locator('#mcp-approval')).to_be_hidden()
    page.get_by_role('button', name='Revisar esta proposta').click()
    expect(page.get_by_role('button', name='Confirmar destino')).to_be_visible()
    assert mock.posts == [('mcp-plan-review', {'id': 'synthetic-plan'})]
    page.get_by_role('button', name='Confirmar destino').click()
    link = page.get_by_role('link', name='Abrir pasta e selecionar o arquivo')
    expect(link).to_have_attribute('href', '/rhea/arquivos?folder=synthetic-folder#explorador')
    assert mock.posts[1] == ('mcp-plan-execute', {'id': 'synthetic-plan', 'confirmed': True})
    scenario.assert_clean()


def legacy_namespace(scenario, base):
    page = scenario.page
    page.goto(base + '/rhea/arquivos/#assistente')
    expect(page.locator('#assistant-mcp-state')).to_have_text('MCP autorizado · somente leitura.')
    expect(page.locator('#mcp-security-details')).to_be_hidden()
    page.get_by_role('button', name='Gemini', exact=True).click()
    config = json.loads(page.locator('#mcp-cli-json').input_value())
    assert config['mcpServers']['rheaDrive']['oauth']['scopes'] == ['relay:read']
    scenario.assert_clean()


def consent(scenario, base, mock, *, revalidate=False, accepted=True):
    page = scenario.page
    page.goto(base + '/rhea/?mcp_request=' + REQUEST + '#mcp-review')
    approve = page.locator('#mcp-approve')
    expect(approve).to_be_visible()
    expect(approve).to_be_enabled()
    expect(page.locator('#mcp-consent-text')).to_contain_text('Drive sintético')
    assert REQUEST not in page.url
    assert page.evaluate("sessionStorage.getItem('rhea-mcp-request')") == REQUEST
    assert not mock.posts
    if revalidate:
        mock.hold_grants = True
        with page.expect_request(base + API + '/mcp-grants'):
            page.locator('#mcp-refresh').click()
        expect(approve).to_be_disabled(timeout=1000)
        expect(page.locator('#mcp-allow-organize')).to_be_disabled()
        expect(page.locator('#mcp-deny')).to_be_disabled()
        mock.pending.release()
        expect(approve).to_be_enabled()
    decision = approve if accepted else page.locator('#mcp-deny')
    decision.click()
    page.wait_for_url(base + '/rhea/#assistente')
    assert mock.posts == [('mcp-approve', {'id': REQUEST, 'accepted': accepted, 'proof': PROOF})]
    assert page.evaluate("sessionStorage.getItem('rhea-mcp-request')") is None
    scenario.assert_clean()


def stale_plans(scenario, base, mock):
    page = scenario.page
    mock.hold_plans = True
    with page.expect_request(base + API + '/mcp-plans'):
        page.goto(base + '/rhea/#assistente')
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
    page.goto(base + '/rhea/?mcp_request=' + REQUEST + '#mcp-review')
    expect(page.locator('#mcp-notice')).to_have_text('Solicitação expirada.')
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
