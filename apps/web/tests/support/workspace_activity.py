"""Synthetic browser fixtures for the real Activity panel and journal reads."""

from pathlib import Path
from runpy import run_path
from urllib.parse import urlsplit

from playwright.sync_api import expect

from support.rhea_harness import STORAGE, iris_storage

A, B = 'synthetic-activity-a', 'synthetic-activity-b'
AT = 1796126400000
DAY = '2026-12-01'


def action(id, label, index=0, kind='move', count=1):
    at = AT + index * 1000
    return dict(id=id, type=kind, at=at, updatedAt=at, label=label, receipts=[
        dict(key=id, at=at, name=label + '.png', result='confirmed', count=count, to='Pasta sintética'),
    ])


def journal(page, scope, account, actions, days=None):
    # Start with the store created by the running application. Only seed the
    # synthetic scope we need and let the panel perform its usual transactions.
    page.evaluate("""({ name, scope, account, value }) => new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onerror = () => reject(request.error);
        request.onupgradeneeded = () => request.transaction.abort();
        request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction('journal', 'readwrite');
            tx.objectStore('journal').put(value, [scope, account]);
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onabort = () => { db.close(); reject(tx.error); };
        };
    })""", dict(name=iris_storage('activity') if scope == 'iris' else STORAGE + '-activity',
              scope=scope, account=account, value=dict(actions=actions, days=days or {})))


def account_event(page, account):
    page.evaluate("""account => document.dispatchEvent(
        new CustomEvent('rhea:activity-account', { detail: { account } }))""", account)


def choose(panel, name, label):
    control = panel.get_by_role('combobox', name=name)
    if control.evaluate('el => el.tagName') == 'SELECT':
        control.select_option(label=label)
    else:
        control.click()
        panel.get_by_role('option', name=label, exact=True).click()


def activity_panel(s, base, path, scope):
    page = s.page
    page.goto(base + path, wait_until='networkidle')
    panel = page.locator(f'[data-activity="{scope}"]')
    if scope == 'drive':
        details = page.locator('#cloud-browser')
        if details.count() and not details.evaluate('el => el.open'):
            details.locator('summary').click()
        if details.count():
            # This status is painted after the initial account notification.
            expect(page.locator('#cloud-status')).to_contain_text('Autorize o acesso ao Meu Drive')
    expect(panel.locator('[data-activity-status]')).to_contain_text('Sem atividades registradas')
    return panel


def actions(s, base, snapshot=None):
    page = s.page
    panel = activity_panel(s, base, '/olympus/arquivos/', 'drive')
    entries = [action(str(i), f'Álbum {i:02d}', i, 'organize' if i == 0 else 'move') for i in range(14)]
    journal(page, 'drive', A, sorted(entries, key=lambda x: x['updatedAt'], reverse=True))
    account_event(page, A)
    expect(panel.locator('[data-activity-page-number]')).to_have_text('Página 1 de 2')
    expect(panel.get_by_role('button', name='Anterior')).to_be_disabled()
    panel.get_by_role('button', name='Próxima').click()
    expect(panel.locator('[data-activity-page-number]')).to_have_text('Página 2 de 2')
    expect(panel.get_by_role('button', name='Próxima')).to_be_disabled()
    panel.get_by_role('button', name='Data e hora').click()
    expect(panel.locator('th[aria-sort]')).to_have_attribute('aria-sort', 'ascending')
    expect(panel.locator('[data-activity-page-number]')).to_have_text('Página 1 de 2')
    first = panel.get_by_role('button', name='Organização por artista')
    expect(panel.locator('[data-activity-list] button').first).to_have_text('Organização por artista ▸')
    choose(panel, 'Tipo de operação', 'Organização por artista')
    expect(panel.locator('[data-activity-list] button')).to_have_count(1)
    search = panel.get_by_role('searchbox', name='Buscar no histórico')
    search.fill('album 13')
    expect(panel.locator('[data-activity-list]')).to_contain_text('Nenhuma atividade corresponde aos filtros.')
    search.fill('album 00')
    first.click()
    expect(first).to_have_attribute('aria-expanded', 'true')
    expect(panel.get_by_text('Álbum 00.png', exact=False)).to_be_visible()
    if snapshot:
        snapshot('actions', panel)
    s.assert_clean()


def reports(s, base, snapshot=None):
    page = s.page
    panel = activity_panel(s, base, '/olympus/iris/', 'iris')
    journal(page, 'iris', '', [action('zip', 'Lote local', kind='zip')])
    journal(page, 'iris', A, [action('confirmed', 'Ilustrações A', kind='iris-drive', count=2)], {DAY: 2})
    account_event(page, A)
    expect(panel.get_by_role('button', name='Download do ZIP solicitado')).to_be_visible()
    expect(panel.get_by_role('button', name='Ilustrações no Meu Drive')).to_be_visible()
    panel.get_by_role('button', name='Resumo diário').click()
    expect(panel.locator('[data-activity-total]')).to_have_text('2')
    choose(panel, 'Período', 'Mês')
    expect(panel.locator('[data-activity-total]')).to_have_text('2')
    with page.expect_download() as download:
        panel.get_by_role('button', name='Baixar CSV').click()
    csv = download.value.path().read_bytes()
    assert download.value.suggested_filename.startswith('iris-mensal-')
    assert csv.startswith(b'\xef\xbb\xbf') and csv.endswith(b'2026-12-01;2')
    assert b'\r\n' in csv
    if snapshot:
        snapshot('daily', panel)
    s.assert_clean()


def collection_history(s, base):
    page = s.page
    panel = activity_panel(s, base, '/olympus/iris/acervo/', 'drive')
    expect(page.locator('#gd-account')).to_have_text('Test Drive')
    scoped = dict(action('scoped', 'Ilustração do acervo', 1), area='iris-collection')
    journal(page, 'drive', 'cloud-account', [scoped, action('general', 'Arquivo de fora')])
    page.evaluate("""() => document.dispatchEvent(new CustomEvent('rhea:activity-changed', {
        detail: { scope: 'drive', account: 'cloud-account' }
    }))""")
    expect(panel.locator('[data-activity-list] button')).to_have_count(1)
    panel.get_by_role('button', name='Movimentação no Meu Drive').click()
    expect(panel.get_by_text('Ilustração do acervo.png', exact=False)).to_be_visible()
    expect(panel.get_by_text('Arquivo de fora.png', exact=False)).to_have_count(0)
    s.assert_clean()


def storage_switch(s, base):
    page = s.page
    panel = activity_panel(s, base, '/olympus/iris/', 'iris')
    journal(page, 'iris', '', [action('zip', 'Lote local', kind='zip')])
    journal(page, 'iris', A, [action('a', 'Arquivo da conta A', kind='iris-drive')], {DAY: 2})
    journal(page, 'iris', B, [action('b', 'Arquivo da conta B', kind='iris-drive')], {DAY: 7})
    account_event(page, A)
    panel.get_by_role('button', name='Ilustrações no Meu Drive').click()
    expect(panel.get_by_text('Arquivo da conta A.png', exact=False)).to_be_visible()
    panel.get_by_role('button', name='Resumo diário').click()
    expect(panel.locator('[data-activity-total]')).to_have_text('2')
    page.evaluate("""({ account, name }) => {
        const transaction = IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction = function (store, mode, ...args) {
            if (this.name === name && store === 'journal' && mode === 'readonly') {
                throw new DOMException('Synthetic storage failure', 'UnknownError');
            }
            return transaction.call(this, store, mode, ...args);
        };
        window.recoverStorage = () => { IDBDatabase.prototype.transaction = transaction; };
        document.dispatchEvent(new CustomEvent('rhea:activity-account', { detail: { account } }));
    }""", dict(account=B, name=iris_storage('activity')))
    expect(panel.locator('[data-activity-status]')).to_contain_text('Não foi possível ler')
    expect(panel.get_by_role('button', name='Baixar CSV')).to_be_disabled(timeout=1000)
    expect(panel.get_by_text('Arquivo da conta A.png', exact=False)).to_have_count(0)
    panel.get_by_role('button', name='Atividades', exact=True).click()
    page.evaluate("""({ account }) => {
        recoverStorage();
        document.dispatchEvent(new CustomEvent('rhea:activity-changed', { detail: { scope: 'iris', account } }));
    }""", dict(account=B))
    panel.get_by_role('button', name='Ilustrações no Meu Drive').click()
    expect(panel.get_by_text('Arquivo da conta B.png', exact=False)).to_be_visible()
    expect(panel.get_by_role('button', name='Download do ZIP solicitado')).to_be_visible()
    panel.get_by_role('button', name='Resumo diário').click()
    expect(panel.locator('[data-activity-total]')).to_have_text('7')
    account_event(page, '')
    expect(panel.get_by_role('button', name='Baixar CSV')).to_be_disabled()
    s.assert_clean()


class IrisSession:
    def __init__(self):
        self.account = A

    def __call__(self, action, route, request):
        if action != 'mobile-drive' or urlsplit(request.url).query != 'list=&folder=root':
            return False
        route.fulfill(json=dict(configured=True, connected=True, account=self.account, files=[],
                                folder=dict(id='root', name='Meu Drive')))
        return True


def late_session(s, base, session):
    page = s.page
    page.add_init_script("""(() => {
        const fetcher = window.fetch;
        const pending = [];
        let holding = true;
        window.releaseActivitySession = () => {
            holding = false;
            for (const release of pending) release();
        };
        window.fetch = async (url, options) => {
            const response = await fetcher(url, options);
            if (!holding || !String(url).includes('/mobile-drive?list=&folder=root')) return response;
            const data = await response.json();
            return new Promise(resolve => {
                pending.push(() => resolve(Response.json(data)));
                document.documentElement.dataset.activityHeld = 'true';
            });
        };
    })();""")
    panel = activity_panel(s, base, '/olympus/iris/', 'iris')
    expect(page.locator('html')).to_have_attribute('data-activity-held', 'true')
    journal(page, 'iris', A, [action('a', 'Conta anterior', kind='iris-drive')], {DAY: 2})
    journal(page, 'iris', B, [action('b', 'Conta atual', kind='iris-drive')], {DAY: 7})
    account_event(page, B)
    panel.get_by_role('button', name='Resumo diário').click()
    expect(panel.locator('[data-activity-total]')).to_have_text('7')
    page.evaluate("releaseActivitySession()")
    page.wait_for_timeout(150)
    assert panel.locator('[data-activity-total]').text_content() == '7'
    session.account = A
    page.evaluate("""() => {
        dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
        dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    }""")
    expect(panel.locator('[data-activity-total]')).to_have_text('2')
    session.account = B
    page.evaluate("dispatchEvent(new Event('online'))")
    expect(panel.locator('[data-activity-total]')).to_have_text('7')
    s.assert_clean()


def check_activity(harness, viewport, *, lifecycle=True, snapshot=None):
    for check in (actions, reports):
        with harness.scenario('Activity ' + check.__name__, viewport) as scenario:
            check(scenario, harness.base, snapshot)
    mobile_drive = run_path(str(Path(__file__).resolve().parents[1] / 'ui-states-smoke.py'))['MobileDrive']
    with harness.scenario('Activity collection filter', viewport, api=mobile_drive('empty')) as scenario:
        collection_history(scenario, harness.base)
    if lifecycle:
        with harness.scenario('Activity storage switch', viewport) as scenario:
            storage_switch(scenario, harness.base)
        session = IrisSession()
        with harness.scenario('Activity late session', viewport, api=session) as scenario:
            late_session(scenario, harness.base, session)
