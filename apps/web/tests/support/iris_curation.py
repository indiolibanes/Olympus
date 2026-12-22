"""Exercise the manual curation sequence with synthetic Pixiv works."""
from playwright.sync_api import expect

from support.ui_helpers import visible_text


FIRST = 'Céu sintético'
SECOND = 'Cometa sintético'
FIRST_PAGE = 'https://www.pixiv.net/artworks/900000051'
SECOND_PAGE = 'https://www.pixiv.net/artworks/900000052'
CONFIRM = 'Confirmar curadoria'
HEART = 'Confirmei o coração privado'
PENDING = 'Curadoria confirmada · coração privado pendente'
CONFIRMED = 'Coração privado confirmado por você'


class CurationFixture:
    def __init__(self, png):
        self.png = png
        self.originals = []
        self.checks = 0
        self.opened = []

    def __call__(self, action, route, request):
        if action != 'iris' or request.method != 'POST':
            return False
        data = request.post_data_json
        if data.get('mode') == 'scan' and data['url'] == FIRST_PAGE:
            items = []
            for work, offset, title, page in (
                (1, 0, FIRST, FIRST_PAGE), (1, 1, FIRST, FIRST_PAGE), (2, 0, SECOND, SECOND_PAGE),
            ):
                token = f'curation-{work}-{offset}'
                items.append(dict(
                    name=f'Capture-{work}-{offset}.png', title=title, token=token, page=page,
                    historyKey=token, platform='pixiv', adult=False,
                    pixiv=dict(work=page.rsplit('/', 1)[-1], key=f'pixiv-curation-{work}', page=page),
                ))
            route.fulfill(json=dict(platform='pixiv', label='Synthetic Pixiv', next=None, items=items))
        elif data.get('mode') == 'file' and data['token'].startswith('curation-'):
            self.originals.append(data['token'])
            route.fulfill(content_type='image/png', body=self.png)
        elif data.get('mode') == 'archive-check':
            self.checks += 1
            route.fulfill(json={'ready': True})
        else:
            return 'unhandled'
        return True

    def work_page(self, route):
        assert route.request.method == 'GET'
        self.opened.append(route.request.url)
        route.fulfill(content_type='text/html; charset=utf-8', body='<title>Obra sintética do Pixiv</title>')


def open_file_results(p):
    p.get_by_role('link', name='Ver resultado por arquivo').click()
    items = p.locator('#iris-pixiv-curation-list > li')
    expect(items).to_have_count(2)
    return items


def open_curation(s):
    p = s.page
    p.goto(s.harness.base + '/olympus/iris/')
    p.locator('#iris-url').fill(FIRST_PAGE)
    p.locator('#iris-scan').click()
    visible_text(p.locator('#iris-status'), '3 mídias encontradas.')
    p.locator('#iris-select').click()
    p.locator('#iris-rights').check()
    p.locator('#iris-pack').click()
    visible_text(p.locator('#iris-pack-status'), 'ZIP pronto com 3 arquivos.')
    expect(p.locator('#iris-pixiv-curation')).to_have_js_property('hidden', True)
    with p.expect_download():
        p.locator('#iris-download').click()
    return open_file_results(p)


def reopen_curation(p):
    p.reload()
    resume = p.locator('#iris-resume-zip')
    expect(resume).to_have_text('Abrir ZIP guardado')
    resume.click()
    return open_file_results(p)


def open_work(p, row, url):
    link = row.get_by_role('link', name='Abrir obra no Pixiv')
    expect(link).to_have_attribute('href', url)
    expect(link).to_have_attribute('target', '_blank')
    expect(link).to_have_attribute('rel', 'noopener noreferrer')
    with p.expect_popup() as popup:
        link.press('Enter')
    expect(popup.value).to_have_title('Obra sintética do Pixiv')
    popup.value.close()


def pixiv_curation(h, viewport, png):
    fixture = CurationFixture(png)
    mocks = {page: fixture.work_page for page in (FIRST_PAGE, SECOND_PAGE)}
    with h.scenario('Íris manual Pixiv curation and reload', viewport, api=fixture, mocks=mocks) as s:
        p = s.page
        items = open_curation(s)
        first, second = items.first, items.last
        expect(items.locator('p')).to_have_text([f'{FIRST} · Curadoria pendente', f'{SECOND} · Curadoria pendente'])
        expect(items.get_by_role('link')).to_have_count(0)
        for row in (first, second):
            row.get_by_role('button', name=CONFIRM).press('Enter')
            expect(row.locator('p')).to_contain_text(PENDING)
            expect(row.get_by_role('button', name=HEART)).to_be_disabled()

        open_work(p, first, FIRST_PAGE)
        expect(first.get_by_role('button', name=HEART)).to_be_enabled()
        expect(second.get_by_role('button', name=HEART)).to_be_disabled()

        items = reopen_curation(p)
        first, second = items.first, items.last
        for row in (first, second):
            expect(row.locator('p')).to_contain_text(PENDING)
            expect(row.get_by_role('button', name=HEART)).to_be_disabled()

        open_work(p, first, FIRST_PAGE)
        first.get_by_role('button', name=HEART).press('Enter')
        expect(first.locator('p')).to_have_text(f'{FIRST} · {CONFIRMED}')
        expect(first.get_by_role('button')).to_have_count(0)
        expect(first.get_by_role('link')).to_have_count(0)
        expect(second.locator('p')).to_contain_text(PENDING)

        items = reopen_curation(p)
        expect(items.first.locator('p')).to_have_text(f'{FIRST} · {CONFIRMED}')
        expect(items.last.get_by_role('button', name=HEART)).to_be_disabled()
        assert fixture.originals == ['curation-1-0', 'curation-1-1', 'curation-2-0']
        assert fixture.checks == 2 and fixture.opened == [FIRST_PAGE, FIRST_PAGE]
        s.assert_clean()
        print(viewport, 'deduplicated Pixiv curation, per-work confirmation and reload')
