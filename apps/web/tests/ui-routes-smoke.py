"""Stage 1 route test: every build output loads cleanly at 390 and 1200 px.

For every Olympus workspace page, the RHEA home and the site root this checks the HTTP status,
the Content Security Policy, the console, page errors, CSP violations and network containment. It also
covers fragment entry on the workspace and the Cloud redirect.

The policy of each output is compared with tests/support/golden/csp.json, ignoring the hash values
themselves (they change with every build). Inline scripts and styles must be covered by a hash.

Run from apps/web after `npm run build`:
  python3 tests/ui-routes-smoke.py
  RHEA_UPDATE_GOLDEN=1 python3 tests/ui-routes-smoke.py   # rewrite the CSP golden from this build

Environment: RHEA_BROWSER_PATH, RHEA_HARNESS_LOG (see tests/support/rhea_harness.py).
"""

import base64
import hashlib
import html
import json
import os
import re
import sys
from pathlib import Path
from contextlib import contextmanager, nullcontext

sys.path.insert(0, str(Path(__file__).resolve().parent / 'support'))
from playwright.sync_api import sync_playwright, expect  # noqa: E402
from operations_center import check_operations  # noqa: E402
from rhea_harness import API, DIST, Harness  # noqa: E402
from workspace_activity import check_activity  # noqa: E402
from workspace_assistant import check_assistant  # noqa: E402
from workspace_nav import check_workspace_nav, check_lazy_views, check_selection_entries, check_pending_assistant  # noqa: E402
from workspace_face import (  # noqa: E402
    check_appearance_startup, check_face_fallback, check_face_lifecycle,
)

GOLDEN = Path(__file__).resolve().parent / 'support' / 'golden' / 'csp.json'
OUTPUTS = ['/', '/olympus', '/olympus/arquivos', '/olympus/gdrive', '/olympus/mega', '/olympus/cloud', '/olympus/acervo',
           '/olympus/image-catalog', '/olympus/library', '/olympus/iris', '/olympus/iris/acervo', '/olympus/iris/wallpapers', '/olympus/scrinium', '/olympus/arca', '/olympus/rhea']
# Where each output must end up after load (the Python server and Pages both add the trailing slash).
LANDS_ON = {output: (output.rstrip('/') + '/') if output != '/' else '/' for output in OUTPUTS}
LANDS_ON['/olympus/cloud'] = '/olympus/acervo/'
SETTLE_MS = 1200
HASH = re.compile(r"^'sha256-[A-Za-z0-9+/]{43}='$")


# Policy -------------------------------------------------------------------------------------------
def html_for(output):
    return (DIST / output.strip('/') / 'index.html').read_text()


def policy_of(document):
    match = re.search(r'<meta http-equiv="content-security-policy" content="([^"]*)"', document)
    if not match:
        return None
    directives = {}
    for part in html.unescape(match.group(1)).split(';'):
        if part.strip():
            name, *sources = part.split()
            directives[name] = sources
    return directives


def without_hashes(directives):
    return {name: sorted(source for source in sources if not HASH.match(source)) for name, sources in directives.items()}


def check_policy(output, golden):
    document = html_for(output)
    directives = policy_of(document)
    assert directives, f'{output}: no CSP meta'
    for name in ('script-src', 'style-src'):
        for source in directives.get(name, []):
            assert source in ("'self'", "'wasm-unsafe-eval'") or HASH.match(source), f'{output}: {name} allows {source}'
        assert "'unsafe-inline'" not in directives.get(name, []) and "'unsafe-eval'" not in directives.get(name, [])
    # Inline code must be covered by a hash of its exact text.
    inline_scripts = re.findall(r'<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>', document, re.S)
    inline_styles = re.findall(r'<style[^>]*>(.*?)</style>', document, re.S)
    for body in inline_scripts:
        digest = "'sha256-" + base64.b64encode(hashlib.sha256(body.encode()).digest()).decode() + "'"
        assert digest in directives['script-src'], f'{output}: inline script not covered by script-src'
    for body in inline_styles:
        digest = "'sha256-" + base64.b64encode(hashlib.sha256(body.encode()).digest()).decode() + "'"
        assert digest in directives['style-src'], f'{output}: inline style not covered by style-src'
    current = without_hashes(directives)
    if golden is not None:
        assert current == golden.get(output), (f'{output}: policy changed\nexpected {json.dumps(golden.get(output))}\n'
                                               f'found    {json.dumps(current)}')
    return current


def check_headers():
    rules = (DIST / '_headers').read_text()
    block = rules.split('/*', 1)[1].split('\n\n', 1)[0]
    assert "Content-Security-Policy: frame-ancestors 'none'" in block, '_headers lost frame-ancestors for /*'
    assert 'X-Frame-Options: DENY' in block and 'Referrer-Policy: no-referrer' in block


# Browser ------------------------------------------------------------------------------------------
@contextmanager
def library_observer(scenario):
    # Organization restore replaces the initial check observer. Only its superseded
    # read may abort, and a completed replacement must still be observed.
    url = scenario.harness.base + API + '/telegram-mtproto?op=rebuildcheckstatus'
    expected = (re.escape(url), 'net::ERR_ABORTED')
    scenario.expected_failures.append(expected)
    completed = []
    scenario.page.on('requestfinished', lambda r: completed.append(r) if r.url == url else None)
    yield
    if expected in scenario.expected_failures:
        scenario.expected_failures.remove(expected)
    assert completed and completed[-1].response().ok, 'Missing completed Library status check'


def check_motion_marks(page, output, base):
    # Embedded SVG animation has an independent clock. Exercise the actual
    # image selection, including live changes to the browser preference.
    modules = ['iris', 'cloud', 'scrinium', 'arca']
    brands = '/rhea-ui/brands/'
    pairs = [(brands + name + '-animated.svg', brands + name + '.svg') for name in modules]
    marks = {
        '/': pairs + [(brands + 'rhea-animated.svg', '/rhea-ui/rhea-icon.svg'),
                      ('/rhea-ui/olympus-mark-animated.svg', '/rhea-ui/olympus-icon.svg')],
        '/olympus/rhea': pairs,
        '/olympus': [('/rhea-ui/olympus-mark-animated.svg', '/rhea-ui/olympus-icon.svg')],
        '/olympus/arquivos': [('/rhea-ui/olympus-mark-animated.svg', '/rhea-ui/olympus-icon.svg')],
        '/olympus/iris': [pairs[0]],
        '/olympus/iris/wallpapers': [pairs[0]],
        '/olympus/arca': [pairs[3]],
        '/olympus/scrinium': [pairs[2]],
    }.get(output, [])
    if not marks:
        return
    preferences = ('reduce',) if output in ('/olympus', '/olympus/arquivos') else ('reduce', 'no-preference', 'reduce')
    for preference in preferences:
        page.emulate_media(reduced_motion=preference)
        for animated, still in marks:
            instances = page.locator(f'img[src="{animated}"]')
            assert instances.count(), f'{output}: missing mark {animated}'
            for img in instances.all():
                expected = base + (still if preference == 'reduce' else animated)
                source = img.locator('..').locator('source')
                assert source.count() == 1
                if source.locator('..').evaluate('element => getComputedStyle(element).display') == 'contents':
                    assert source.evaluate('element => getComputedStyle(element).display') == 'none'
                expect(img).to_have_js_property('currentSrc', expected)
                expect(img).to_have_js_property('complete', True)
                assert img.evaluate('image => image.naturalWidth > 0'), expected


def visit(harness, output, viewport):
    with harness.scenario(f'route {output}', viewport=viewport) as scenario:
        page = scenario.page
        with library_observer(scenario) if output == '/olympus/library' else nullcontext():
            response = page.goto(harness.base + output, wait_until='load')
            page.wait_for_timeout(SETTLE_MS)
        assert response and response.status == 200, f'{output}: status {response and response.status}'
        page.wait_for_url(harness.base + LANDS_ON[output])
        assert page.evaluate('document.documentElement.lang') == 'pt-BR' or output == '/', f'{output}: lang'
        assert page.title(), f'{output}: empty title'
        if output in ('/', '/olympus/rhea'):
            expect(page).to_have_title('Olympus' if output == '/' else 'RHEA')
        if output in ('/olympus', '/olympus/arquivos'):
            check_workspace_nav(page, viewport)
        if output == '/olympus/scrinium':
            rail = page.locator('nav.' + ('section-nav' if viewport == 'mobile' else 'side-nav'))
            expect(rail.get_by_role('link', name='Scrinium')).to_have_attribute('aria-current', 'page')
            expect(rail.get_by_role('link', name='Google Drive')).to_have_attribute('href', '/olympus#explorador')
            expect(page.get_by_role('heading', name='Scrinium', exact=True)).to_be_visible()
            expect(page.get_by_role('link', name='Abrir Obsidian')).to_have_attribute('href', 'obsidian://open')
            assert page.locator('.scrinium-hero img').evaluate("img => new URL(img.currentSrc).pathname") == '/rhea-ui/brands/scrinium.svg'
            assert page.evaluate('document.documentElement.scrollWidth === window.innerWidth'), viewport
        if output == '/olympus/arca':
            rail = page.locator('nav.' + ('section-nav' if viewport == 'mobile' else 'side-nav'))
            expect(rail.get_by_role('link', name='Arca')).to_have_attribute('aria-current', 'page')
            expect(page.get_by_role('heading', name='Arca', exact=True)).to_be_visible()
            expect(page.get_by_role('heading', name='Conecte o Drive')).to_be_visible()
            assert page.evaluate('document.documentElement.scrollWidth === window.innerWidth'), viewport
        check_motion_marks(page, output, harness.base)
        scenario.assert_clean()


def fragments(harness, viewport):
    # Workspace views are chosen by the fragment; the Android alpha opens these exact links.
    cases = [
        ('/olympus#assistente', 'assistente'),
        ('/olympus#armazenamento', 'explorador'),
        ('/olympus#enviar', 'explorador'),
        ('/olympus/arquivos#assistente', 'assistente'),
    ]
    for link, view in cases:
        with harness.scenario(f'fragment {link}', viewport=viewport) as scenario:
            page = scenario.page
            page.goto(harness.base + link, wait_until='load')
            expect(page.locator('#' + view)).to_be_visible()
            other = 'explorador' if view == 'assistente' else 'assistente'
            expect(page.locator('#' + other)).to_be_hidden()
            if link.endswith('#enviar'):
                expect(page.locator('details#enviar')).to_have_attribute('open', '')
            page.wait_for_timeout(SETTLE_MS)
            scenario.assert_clean()
    # Old links to the Telegram tab land on the Library page, even with an MCP request.
    for link in ('/olympus#telegram', '/olympus/arquivos?mcp_request=synthetic#telegram'):
        with harness.scenario('fragment ' + link, viewport=viewport) as scenario:
            with library_observer(scenario):
                scenario.page.goto(harness.base + link, wait_until='load')
                scenario.page.wait_for_url(re.compile(re.escape(harness.base) + r'/olympus/library/?$'))
                scenario.page.wait_for_timeout(SETTLE_MS)
            scenario.assert_clean()
    # After load, #telegram replaces its own history entry. A navigation during load is
    # already a replacement in the browser, so only this case shows replace semantics.
    with harness.scenario('fragment change to #telegram', viewport=viewport) as scenario:
        page = scenario.page
        page.goto(harness.base + '/olympus', wait_until='load')
        page.wait_for_load_state('networkidle')
        before = page.evaluate('history.length')
        library = re.compile(re.escape(harness.base) + r'/olympus/library/?$')
        replacements = []
        page.on('request', lambda request: replacements.append(request.url)
                if request.is_navigation_request() and request.url == harness.base + '/olympus/library' else None)
        with library_observer(scenario):
            page.evaluate("setTimeout(() => { location.hash = '#telegram'; }, 0)")
            for _ in range(100):
                if library.match(page.url):
                    break
                page.wait_for_timeout(100)
            assert library.match(page.url), page.url
            page.wait_for_load_state('load')
            page.wait_for_timeout(SETTLE_MS)
        assert page.evaluate('history.length') == before + 1, (before, page.evaluate('history.length'))
        assert len(replacements) == 1, replacements
        scenario.assert_clean()


def cloud_redirect(harness, viewport):
    with harness.scenario('cloud redirect keeps query and hash', viewport=viewport) as scenario:
        page = scenario.page
        page.goto(harness.base + '/olympus/cloud?q=synthetic#y', wait_until='load')
        page.wait_for_url('**/olympus/acervo/**')
        page.wait_for_timeout(SETTLE_MS)
        assert page.url.replace(harness.base, '').startswith('/olympus/acervo/?'), page.url
        assert 'q=synthetic' in page.url and page.url.endswith('#y'), page.url
        scenario.assert_clean()


def harness_self_check(harness):
    # The net must catch what it is meant to catch: an inline script, an external image and a console error.
    with harness.scenario('harness self-check', viewport='desktop') as scenario:
        page = scenario.page
        page.goto(harness.base + '/olympus/gdrive', wait_until='load')
        page.evaluate("""() => {
          const script = document.createElement('script');
          script.textContent = 'window.__forbidden = true';
          document.body.append(script);
          const image = document.createElement('img');
          image.src = 'https://blocked.example/pixel.png';
          document.body.append(image);
          console.error('synthetic console error');
        }""")
        page.wait_for_timeout(500)
        found = scenario.problems()
        assert page.evaluate('window.__forbidden') is None, 'an inline script ran'
        assert any(item['directive'] == 'script-src-elem' for item in found.get('csp', [])), found
        assert any('synthetic console error' in text for text in found.get('console', [])), found
        # The image is refused by img-src before it reaches the network; either catch is enough.
        assert any(item['directive'] == 'img-src' for item in found.get('csp', [])) or found.get('unexpected_request'), found


def main():
    update = os.environ.get('RHEA_UPDATE_GOLDEN') == '1'
    golden = None if update else json.loads(GOLDEN.read_text())
    policies = {output: check_policy(output, golden) for output in OUTPUTS}
    check_headers()
    if update:
        GOLDEN.parent.mkdir(parents=True, exist_ok=True)
        GOLDEN.write_text(json.dumps({key: value for key, value in policies.items() if value is not None},
                                     indent=2, sort_keys=True) + '\n')
        print(f'wrote {GOLDEN}')
    with sync_playwright() as playwright, Harness(playwright) as harness:
        harness_self_check(harness)
        for viewport in ('mobile', 'desktop'):
            for output in OUTPUTS:
                visit(harness, output, viewport)
            for entry in ('/olympus', '/olympus/arquivos'):
                with harness.scenario('lazy views ' + entry, viewport=viewport) as scenario:
                    check_lazy_views(scenario, harness.base, entry, DIST)
                with harness.scenario('selection entries ' + entry, viewport=viewport) as scenario:
                    check_selection_entries(scenario, harness.base, entry, DIST)
            with harness.scenario('return to a pending assistant', viewport=viewport) as scenario:
                check_pending_assistant(scenario, harness.base, DIST)
            for entry in ('/olympus', '/olympus/arquivos'):
                with harness.scenario('face lifecycle ' + entry, viewport=viewport) as scenario:
                    check_face_lifecycle(scenario, harness.base, entry)
                with harness.scenario('face SVG fallback ' + entry, viewport=viewport) as scenario:
                    check_face_fallback(scenario, harness.base, entry)
            for case in ('saved', 'malformed', 'denied'):
                with harness.scenario('appearance startup ' + case, viewport=viewport) as scenario:
                    check_appearance_startup(scenario, harness.base, '/olympus', case)
            check_operations(harness, viewport)
            check_activity(harness, viewport)
            check_assistant(harness, viewport)
            fragments(harness, viewport)
            cloud_redirect(harness, viewport)
    print(f'ui-routes-smoke: {len(OUTPUTS)} outputs, fragments and the Cloud redirect passed at 390 and 1200 px')


if __name__ == '__main__':
    main()
