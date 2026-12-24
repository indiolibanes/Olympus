"""Independent contract for the two workspace navigation landmarks."""
from urllib.parse import urlparse

from playwright.sync_api import expect

LINKS = [
    ('#explorador', 'Google Drive', ['drive']),
    ('/olympus/gdrive', 'Meu Drive', ['drive']),
    ('#assistente', 'RHEA', ['gpt', 'claude', 'gemini']),
    ('/olympus/arca', 'Arca', ['arca']),
    ('/olympus/scrinium', 'Scrinium', ['scrinium']),
    ('/olympus/iris', 'Íris', ['iris']),
    ('/olympus/library', 'Telegram', ['telegram']),
    ('/olympus/acervo', 'Nuvem', ['telegram']),
    ('/olympus/mega', 'MEGA', ['mega']),
]
# The other layout's width, used to resize without reloading.
OTHER_WIDTH = {'mobile': 1200, 'desktop': 390}


def check_workspace_nav(page, viewport):
    rails = [page.locator('nav.' + name) for name in ('side-nav', 'section-nav')]
    visible, hidden = (rails[1], rails[0]) if viewport == 'mobile' else (rails[0], rails[1])
    # Only one rail is usable at each width.
    expect(visible).to_be_visible()
    expect(hidden).to_be_hidden()
    path = urlparse(page.url).path
    # The skip link is the first tabbable element and moves focus to the main region.
    # Where Tab starts depends on the browser's focus starting point, so check the order
    # in the document and activate the link from focus.
    first = page.evaluate('''() => [...document.querySelectorAll(
        'a[href], button, input, select, textarea, summary, [tabindex]')].find(
        e => e.tabIndex >= 0 && !e.disabled && e.getClientRects().length)?.getAttribute('href')''')
    assert first == '#conteudo', first
    page.locator('a[href="#conteudo"]').first.focus()
    page.keyboard.press('Enter')
    expect(page.locator('#conteudo')).to_be_focused()
    for rail in rails:
        expect(rail).to_have_attribute('aria-label', 'Navegação do Olympus')
        links = rail.locator('a')
        expect(links).to_have_count(len(LINKS))
        for index, (href, label, brands) in enumerate(LINKS):
            link = links.nth(index)
            expect(link).to_have_attribute('href', href)
            expect(link).to_have_text(label)
            icons = link.locator('img').evaluate_all('items => items.map(i => [i.getAttribute("src"), i.getAttribute("alt")])')
            assert icons == [[f'/rhea-ui/brands/{brand}.svg', ''] for brand in brands], (href, icons)

    def current(view):
        other = 'assistente' if view == 'explorador' else 'explorador'
        expect(page.locator('#' + view)).to_be_visible()
        expect(page.locator('#' + other)).to_be_hidden()
        # Fragment links keep the entry path (/olympus or /olympus/arquivos).
        assert urlparse(page.url).path == path, (path, page.url)
        for rail in rails:
            marker = rail.locator('[aria-current]')
            expect(marker).to_have_count(1)
            expect(marker).to_have_attribute('aria-current', 'location')
            expect(marker).to_have_attribute('href', '#' + view)

    current('explorador')
    visible.get_by_role('link', name='RHEA', exact=True).press('Enter')
    current('assistente')
    page.go_back()
    current('explorador')
    page.go_forward()
    current('assistente')
    visible.get_by_role('link', name='Google Drive', exact=True).click()
    current('explorador')
    # Resizing without a reload swaps the usable rail and keeps the markers.
    size = page.viewport_size
    page.set_viewport_size({'width': OTHER_WIDTH[viewport], 'height': size['height']})
    expect(hidden).to_be_visible()
    expect(visible).to_be_hidden()
    current('explorador')
    page.set_viewport_size(size)
    expect(visible).to_be_visible()
    expect(hidden).to_be_hidden()


def check_lazy_views(scenario, base, entry, dist):
    """Visit the assistant first, then verify mounting and repeat activation."""
    page = scenario.page
    chunks = {}
    for module in ('explorer', 'assistant-connect'):
        chunk, = (dist / '_astro').glob(module + '.*.js')
        chunks[module] = '/_astro/' + chunk.name

    def check(explorer, assistant, events):
        page.wait_for_load_state('networkidle')
        requests = [r['url'] for r in scenario.requests]
        assert requests.count(chunks['explorer']) == explorer, requests
        assert requests.count(chunks['assistant-connect']) == assistant, requests
        assert page.evaluate('window.activations') == events, events

    page.add_init_script("""
        window.activations = [];
        for (const name of ['explorer', 'assistant']) {
            window.addEventListener('rhea-' + name + '-activated', () => window.activations.push(name));
        }
    """)
    with page.expect_request(base + chunks['assistant-connect']):
        page.goto(base + entry + '#mcp-review')
    expect(page.locator('#assistente')).to_be_visible()
    check(0, 1, [])
    with page.expect_request(base + chunks['explorer']):
        page.evaluate("location.hash = '#explorador'")
    expect(page.locator('#explorador')).to_be_visible()
    check(1, 1, [])
    for fragment, view, events in [
        ('#enviar', 'explorador', []),
        ('#assistente', 'assistente', ['assistant']),
        ('#mcp-review', 'assistente', ['assistant']),
        ('#explorador', 'explorador', ['assistant', 'explorer']),
    ]:
        page.evaluate('hash => { location.hash = hash; }', fragment)
        page.wait_for_url(base + entry + '/' + fragment)
        expect(page.locator('#' + view)).to_be_visible()
        if fragment == '#enviar':
            expect(page.locator('details#enviar')).to_have_attribute('open', '')
        page.evaluate("window.dispatchEvent(new PopStateEvent('popstate'))")
        check(1, 1, events)
    scenario.assert_clean()


def check_selection_entries(scenario, base, entry, dist):
    """Enter through the explorer and the Drive return; count session reads and module fetches.

    Session reads of rhea-mcp-request are counted only where the explorer stays selected, so
    reads by a mounted assistant panel never enter the count.
    """
    page = scenario.page
    chunks = {}
    for module in ('explorer', 'assistant-connect'):
        chunk, = (dist / '_astro').glob(module + '.*.js')
        chunks[module] = '/_astro/' + chunk.name
    page.add_init_script("""
        window.sessionReads = 0;
        const deny = window.name === 'rhea-test-deny-storage';
        const getItem = Storage.prototype.getItem;
        Storage.prototype.getItem = function (key) {
            if (key === 'rhea-mcp-request') {
                window.sessionReads++;
                if (deny) throw new DOMException('Storage denied by the test', 'SecurityError');
            }
            return getItem.call(this, key);
        };
    """)

    def fetched(module):
        return sum(1 for r in scenario.requests if r['url'] == chunks[module])

    def visit(suffix, view, reads=None):
        page.goto(base + entry + suffix, wait_until='load')
        page.wait_for_load_state('networkidle')
        expect(page.locator('#' + view)).to_be_visible()
        expect(page.locator('#' + ('assistente' if view == 'explorador' else 'explorador'))).to_be_hidden()
        if reads is not None:
            assert page.evaluate('window.sessionReads') == reads, (suffix, page.evaluate('window.sessionReads'))

    # Explorer first with a clean cache: no assistant module and no session read.
    visit('', 'explorador', reads=0)
    assert (fetched('explorer'), fetched('assistant-connect')) == (1, 0), scenario.requests
    page.evaluate("sessionStorage.setItem('rhea-mcp-request', 'synthetic')")
    visit('#explorador', 'explorador', reads=0)
    visit('#enviar', 'explorador', reads=0)
    expect(page.locator('details#enviar')).to_have_attribute('open', '')
    assert fetched('assistant-connect') == 0, scenario.requests
    # A connected Drive return reads the pending request exactly once.
    page.evaluate("sessionStorage.removeItem('rhea-mcp-request')")
    visit('?drive=connected#armazenamento', 'explorador', reads=1)
    visit('?drive=failed&drive=connected#armazenamento', 'explorador', reads=0)
    # Denied storage leaves the explorer selected without a page error.
    page.evaluate("window.name = 'rhea-test-deny-storage'")
    visit('?drive=connected#armazenamento', 'explorador', reads=1)
    page.evaluate("window.name = ''")
    page.evaluate("sessionStorage.setItem('rhea-mcp-request', 'synthetic')")
    visit('?drive=connected#armazenamento', 'assistente')
    page.evaluate("sessionStorage.removeItem('rhea-mcp-request')")
    scenario.assert_clean()


def check_pending_assistant(scenario, base, dist):
    """A return to a pending view activates it once, after its listeners exist."""
    page = scenario.page
    chunk, = (dist / '_astro').glob('assistant-connect.*.js')
    url = base + '/_astro/' + chunk.name
    held = []
    page.add_init_script("""
        window.assistantActivations = 0;
        window.addEventListener('rhea-assistant-activated', () => {
            document.documentElement.dataset.assistantActivations = ++window.assistantActivations;
        });
    """)
    page.goto(base + '/olympus/')
    page.wait_for_load_state('networkidle')
    page.route(url, lambda route: held.append(route))
    with page.expect_request(url):
        page.evaluate("location.hash = '#assistente'")
    expect(page.locator('#assistente')).to_be_visible()
    try:
        for _ in range(2):
            page.evaluate("location.hash = '#explorador'")
            expect(page.locator('#explorador')).to_be_visible()
            page.evaluate("location.hash = '#assistente'")
            expect(page.locator('#assistente')).to_be_visible()
        assert page.evaluate('window.assistantActivations') == 0, 'Activation fired before the assistant mounted'
    finally:
        assert len(held) == 1
        held.pop().fulfill(content_type='text/javascript', body=chunk.read_bytes())
    expect(page.locator('html')).to_have_attribute('data-assistant-activations', '1')
    page.wait_for_load_state('networkidle')
    assert page.evaluate('window.assistantActivations') == 1, 'Only the latest return should activate the assistant'
    scenario.assert_clean()
