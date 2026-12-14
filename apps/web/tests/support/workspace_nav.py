"""Independent contract for the two workspace navigation landmarks."""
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


def check_workspace_nav(page, viewport):
    rails = [page.locator('nav.' + name) for name in ('side-nav', 'section-nav')]
    visible = rails[1 if viewport == 'mobile' else 0]
    expect(visible).to_be_visible()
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
        expect(page.locator('#' + view)).to_be_visible()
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
