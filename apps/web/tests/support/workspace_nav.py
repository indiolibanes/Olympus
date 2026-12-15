"""Independent contract for the two workspace navigation landmarks."""
from urllib.parse import urlparse

from playwright.sync_api import expect

LINKS = [
    ('#explorador', 'Google Drive', ['drive']),
    ('#assistente', 'Assistente', ['gpt', 'claude', 'gemini']),
    ('/rhea/mega', 'MEGA', ['mega']),
    ('/rhea/iris', 'Íris', ['iris']),
    ('/rhea/library', 'Telegram', ['telegram']),
    ('/rhea/acervo', 'Nuvem', ['telegram']),
    ('/rhea/gdrive', 'Meu Drive', ['drive']),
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
        expect(rail).to_have_attribute('aria-label', 'Navegação da RHEA')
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
        # Fragment links keep the entry path (/rhea or /rhea/arquivos).
        assert urlparse(page.url).path == path, (path, page.url)
        for rail in rails:
            marker = rail.locator('[aria-current]')
            expect(marker).to_have_count(1)
            expect(marker).to_have_attribute('aria-current', 'location')
            expect(marker).to_have_attribute('href', '#' + view)

    current('explorador')
    visible.get_by_role('link', name='Assistente', exact=True).press('Enter')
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
        for module, expected in [('explorer', explorer), ('assistant-connect', assistant)]:
            if expected:
                page.wait_for_function("path => performance.getEntriesByName(location.origin + path).length > 0",
                                       arg=chunks[module], timeout=6000)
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
    page.goto(base + entry + '#mcp-review')
    expect(page.locator('#assistente')).to_be_visible()
    check(0, 1, [])
    for fragment, view, events in [
        ('#explorador', 'explorador', []),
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
