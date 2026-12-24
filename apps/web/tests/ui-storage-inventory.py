"""Observe only databases the application has already created, per fresh browser context."""
import difflib
import os
import json
import re
import sys
from contextlib import redirect_stdout
from pathlib import Path
from runpy import run_path
from types import SimpleNamespace

from playwright.sync_api import expect, sync_playwright

from support.rhea_harness import IRIS_OWNER, STORAGE, Harness
from support.ui_helpers import visible_text

identity = SimpleNamespace(**run_path(str(Path(__file__).with_name('ui-identity-smoke.py'))))
library = identity.smoke('flows')
OWNERS = {'<storage>-' + name: 'src/rhea/' + module + '.mjs' for name, module in {
    'activity': 'activity/journal', 'gdrive': 'gdrive/store',
    'iris-shaft:<actor>': 'iris/shaft-index', 'iris-learning:<actor>': 'iris/learning',
    'iris-zip:<actor>': 'iris/zip-checkpoint', 'iris-downloads:<actor>': 'iris/history', 'uploads': 'upload-queue',
    'iris-activity:<actor>': 'activity/journal'
}.items()}

PROBE = """async () => {
    const listed = await indexedDB.databases();
    const schemas = Object.create(null);
    for (const {name, version} of listed) {
        const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open(name);
            request.onupgradeneeded = () => request.transaction.abort();
            request.onerror = () => reject(request.error);
            request.onsuccess = () => resolve(request.result);
        });
        try {
            if (db.version !== version) throw Error('Changed during inventory: ' + name);
            const stores = Object.create(null);
            for (const id of db.objectStoreNames) {
                const store = db.transaction(id, 'readonly').objectStore(id);
                const indexes = Object.create(null);
                for (const key of store.indexNames) {
                    const {keyPath, unique, multiEntry} = store.index(key);
                    indexes[key] = {keyPath, unique, multiEntry};
                }
                stores[id] = {keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes};
            }
            schemas[name] = {version, stores};
        } finally { db.close(); }
    }
    return {indexedDB: schemas, localStorage: Object.keys(localStorage),
            sessionStorage: Object.keys(sessionStorage)};
}"""


def normalize(key):
    if key == 'rhea-mcp-request' or key.startswith(('rhea.appearance.', 'relay.appearance.')):
        return key
    if key.startswith((STORAGE + '-', STORAGE + ':', STORAGE + '.')):
        key = '<storage>' + key[len(STORAGE):]
    key = key.replace('gallery.invalid/posts', '<gallery>')
    # Distinct placeholders keep the order and role of each identifier visible, so a key that swaps
    # the actor and the account (or drops one of them) no longer normalizes to the same text.
    for value, placeholder in (('synthetic-actor-a', '<actor>'), (IRIS_OWNER, '<actor>'), ('synthetic-account-a', '<account>'),
                               ('synthetic-grant', '<grant>')):
        key = re.sub(re.escape(value) + r'(?=:|$)', placeholder, key)
    return re.sub(r'(?<=:)\d{13}(?=:|$)', '<time>', key)


def observe(s):
    s.assert_clean()
    data = s.page.evaluate(PROBE)
    dbs = data['indexedDB']
    data['indexedDB'] = {normalize(k): v for k, v in dbs.items()}
    assert len(dbs) == len(data['indexedDB']), 'Database name collision'
    for area in ('localStorage', 'sessionStorage'):
        data[area] = sorted(map(normalize, data[area]))
    s.assert_clean()
    return data


class Grants(identity.Workspace):
    def __call__(self, action, route, request):
        # The name cannot be saved on the server here, so this inventory keeps seeing the browser copy that fallback writes.
        if action == 'mcp-label' and request.method == 'POST':
            route.fulfill(status=503, json={})
            return True
        if request.method != 'GET':
            return 'unhandled'
        if action == 'mcp-grants':
            grant = dict(id='synthetic-grant', client='ChatGPT', scope='relay:read', provider='gpt',
                         persistent=True, expires=253402300799)
            route.fulfill(json=dict(endpoint='https://synthetic.invalid/mcp', grants=[grant]))
        elif action == 'mcp-plans':
            route.fulfill(json=dict(plans=[]))
        elif action == 'mcp-review' and request.url.endswith('?id=' + identity.TOKEN):
            route.fulfill(status=503, json={})
        else:
            return super().__call__(action, route, request)
        return True


def workspace(h):
    with h.scenario('workspace inventory', 'desktop', api=identity.Workspace()) as s:
        p = identity.begin(s)
        identity.finish(s)
        visible_text(p.locator('.rhea-upload-row'), 'SINCRONIZADO')
        p.locator('#explorer-default-destination').click()
        visible_text(p.locator('#explorer-status'), 'Pasta definida')
        return observe(s)


def explorer(h, path):
    with h.scenario(path, 'desktop', api=identity.Explorer()) as s:
        identity.drive(s, path, identity.A)
        p = s.page
        p.locator('#gd-layout-grid').click()
        with p.expect_response(lambda r: 'order=modified' in r.url):
            p.locator('#gd-order').select_option('modified')
        visible_text(p.locator('#gd-files'), identity.A + '.jpg')
        return observe(s)


def rebuild(h):
    api = library.Rebuild()
    with library.library(h, 'desktop', 'pending plan inventory', api) as s:
        p = s.page
        p.get_by_role('button', name='Continuar para os tópicos').click()
        p.locator('#forum-organize').click()
        p.get_by_role('button', name='Organizar letra K').click()
        authorize = p.get_by_role('button', name='Autorizar escrita', exact=True)
        expect(authorize).to_be_enabled(timeout=12000)
        api.authorizing = True
        authorize.click()
        visible_text(p.locator('#enrich-progress-backup-text'), '1 de 3 verificadas')
        p.clock.run_for(2500)
        expect(p.locator('#enrich-publish-wait')).to_be_visible()
        assert api.plan and api.approvals == api.polls == 1
        return observe(s)


def inventory(h):
    flows = {'workspace-upload': workspace(h), 'drive': explorer(h, '/olympus/gdrive/'),
             'iris-acervo': explorer(h, '/olympus/iris/acervo/')}
    for name, run in [('iris-search', identity.iris.pagination), ('iris-zip', identity.iris.resume_zip),
                      ('iris-lesson', identity.iris.lesson)]:
        with h.scenario(name, 'desktop') as s:
            run(identity.SameTab(s), 'desktop')
            flows[name] = observe(s)
    flows['library-plan'] = rebuild(h)
    with h.scenario('MCP inventory', 'desktop', api=Grants()) as s:
        identity.pending_mcp(s)
        p = s.page
        p.locator('#mcp-grants button[aria-label^="Renomear"]').click(timeout=5000)
        field = p.get_by_label('Nome desta conexão')
        field.fill('Synthetic label')
        field.press('Enter')
        visible_text(p.locator('#mcp-grants'), 'Synthetic label')
        flows['mcp'] = observe(s)
    for key, preset, tone in [(None, {}, None), ('relay.appearance.v2', {'tone': 'marfim'}, 'marfim'),
                              ('rhea.appearance.v1', {'theme': 'light'}, 'marfim')]:
        with h.scenario('appearance inventory', 'desktop', api=identity.Workspace()) as s:
            if key:
                s.page.add_init_script(f'localStorage.setItem("{key}", JSON.stringify({json.dumps(preset)}))')
            p = identity.upload.workspace(s)
            identity.listing(p, identity.A)
            if tone:
                expect(p.locator('html')).to_have_attribute('data-tone', tone)
            p.locator('[data-select-tone=terra]:visible').first.click()
            expect(p.locator('html')).to_have_attribute('data-tone', 'terra')
            flows['appearance-' + key if key else 'appearance'] = observe(s)
    return dict(flows=flows, owners=OWNERS)


GOLDEN = Path(__file__).with_name('support') / 'golden' / 'storage.json'


def render(value):
    return json.dumps(value, indent=2, sort_keys=True, ensure_ascii=False) + '\n'


def compare(expected, actual):
    for section in ('flows', 'owners'):
        for key in sorted(expected[section].keys() | actual[section].keys()):
            before = render(expected[section].get(key))
            after = render(actual[section].get(key))
            if before != after:
                label = section + '/' + key
                sys.stderr.writelines(difflib.unified_diff(before.splitlines(True), after.splitlines(True),
                                                          'golden/' + label, 'observed/' + label))
    assert expected == actual, 'Storage inventory changed'


if __name__ == '__main__':
    with sync_playwright() as pw, Harness(pw) as harness, redirect_stdout(sys.stderr):
        actual = inventory(harness)
    if os.environ.get('RHEA_UPDATE_GOLDEN') == '1':
        GOLDEN.write_text(render(actual), encoding='utf-8')
        print('Updated', GOLDEN)
    else:
        compare(json.loads(GOLDEN.read_text(encoding='utf-8')), actual)
        print(len(actual['flows']), 'storage flows matched')
