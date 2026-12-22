"""Characterize the built Íris gallery with synthetic pages and saved history."""
from playwright.sync_api import expect

from support.rhea_harness import API, iris_storage
from support.ui_helpers import Held, no_horizontal_overflow, visible_text


SOURCE = 'https://gallery.invalid/synthetic-media'
PREVIEW = 'https://cdn.donmai.us/synthetic/media-card.svg'
STAMP = 1730000000000
LONG_NAME = 'A' * 60 + '.png'


def media(index, **fields):
    return {**dict(name=f'Sample-{index}.png', token=f'media-{index}', historyKey=f'media-history-{index}',
                   page=f'{SOURCE}/{index}', postId=index, adult=False), **fields}


class MediaPages:
    def __init__(self, png):
        self.png = png
        self.held = Held()
        self.scans = []
        self.downloads = []
        self.checks = 0

    def __call__(self, action, route, request):
        if action != 'iris' or request.method != 'POST':
            return False
        data = request.post_data_json
        if data['mode'] == 'scan' and data['url'] == SOURCE:
            cursor = data['before']
            self.scans.append(cursor)
            if cursor is None:
                route.fulfill(json=dict(platform='danbooru', label='Synthetic Media', next=4, items=[
                    media(1, preview=PREVIEW, credit='Artista sintético'), media(2),
                    media(3, name=LONG_NAME, token=None), media(4, sourceDeleted=True, ai=True),
                ]))
            elif cursor == 4:
                return self.held.hold(route, json=dict(platform='danbooru', label='Synthetic Media', next=None,
                                                     hiddenKeys=['media-history-2'], items=[media(1), media(5)]))
            else:
                return 'unhandled'
        elif data['mode'] == 'file' and data['token'] == 'media-4':
            self.downloads.append(data['token'])
            route.fulfill(content_type='image/png', body=self.png)
        elif data['mode'] == 'archive-check' and data['token'] == 'media-4':
            self.checks += 1
            route.fulfill(json={'ready': True})
        else:
            return 'unhandled'
        return True


def preview(route):
    assert not route.request.headers.get('referer')
    route.fulfill(content_type='image/svg+xml', body=(
        '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8">'
        '<rect width="8" height="8" fill="steelblue"/></svg>'
    ))


def open_cards(s):
    p = s.page
    # Keep manual pagination independent of scroll position at each width.
    p.add_init_script('''window.IntersectionObserver = class extends IntersectionObserver {
      observe(node) { if (node.id !== 'iris-next') super.observe(node); }
    };''')
    p.goto(s.harness.base + '/olympus/iris/')
    p.evaluate('''async ([name, time]) => {
      const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open(name, 1);
        r.onupgradeneeded = () => r.result.createObjectStore('images');
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction('images', 'readwrite');
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        const table = tx.objectStore('images');
        table.put({ favoritedAt: time }, 'media-history-1');
        table.put({ favoritedAt: time, sourceAt: time, downloadAt: time }, 'media-history-2');
        table.put({ downloadAt: time }, 'media-history-5');
      });
      db.close();
    }''', [iris_storage('downloads'), STAMP])
    p.locator('#iris-url').fill(SOURCE)
    p.locator('#iris-scan').click()
    visible_text(p.locator('#iris-status'), '4 mídias encontradas.')
    gallery = p.locator('#iris-gallery')
    expect(gallery).to_have_js_property('open', False)
    p.locator('#iris-gallery-title').press('Enter')
    return p.locator('#iris-grid')


def media_cards(h, viewport, png):
    api = MediaPages(png)
    with h.scenario('Íris media cards, selection and history', viewport, api=api, mocks={PREVIEW: preview}) as s:
        p = s.page
        grid = open_cards(s)
        cards = grid.locator('li')
        first, removed, unavailable, deleted = (cards.nth(i) for i in range(4))
        selection = p.locator('#iris-selection')
        rights = p.locator('#iris-rights')
        first_node = first.element_handle()
        visible_text(first, 'Favorito na Íris')
        visible_text(removed, 'Favorito no Danbooru · Download solicitado em')
        visible_text(unavailable, 'Acima do limite por arquivo.')
        expect(unavailable.get_by_role('checkbox')).to_have_count(0)
        short = unavailable.locator('.iris-file')
        expect(short).to_have_text(LONG_NAME[:10] + '…' + LONG_NAME[-16:])
        expect(short).to_have_attribute('title', LONG_NAME)
        visible_text(deleted, 'Publicação marcada como excluída na origem · Ilustração marcada como IA na origem')
        origin = first.get_by_role('link', name='Origem · Artista sintético')
        expect(origin).to_have_attribute('href', f'{SOURCE}/1')
        expect(origin).to_have_attribute('rel', 'noopener noreferrer')
        expect(origin).to_have_attribute('target', '_blank')
        image = first.locator('img')
        expect(image).to_have_attribute('src', PREVIEW)
        expect(image).to_have_attribute('loading', 'lazy')
        expect(image).to_have_attribute('decoding', 'async')
        expect(image).to_have_attribute('referrerpolicy', 'no-referrer')
        assert image.evaluate('(img) => img.decode().then(() => img.naturalWidth)') == 8

        first.get_by_role('checkbox').press('Space')
        removed.get_by_role('checkbox').press('Space')
        expect(selection).to_have_text('2 selecionados')
        rights.check()
        with p.expect_request(lambda request: request.url.endswith(API + '/iris')
                              and request.post_data_json.get('before') == 4):
            p.locator('#iris-next').press('Enter')
        expect(first.get_by_role('checkbox')).to_be_disabled()
        expect(first.get_by_role('checkbox')).to_be_checked()
        api.held.release()

        expect(p.locator('#iris-next')).to_be_hidden()
        expect(grid.locator('.iris-file')).to_have_text([
            'Sample-1.png', LONG_NAME[:10] + '…' + LONG_NAME[-16:], 'Sample-4.png', 'Sample-5.png',
        ])
        assert cards.first.evaluate('(current, previous) => current === previous', first_node)
        expect(first.get_by_role('checkbox')).to_be_checked()
        expect(selection).to_have_text('1 selecionado')
        expect(rights).not_to_be_checked()
        visible_text(first, 'Favorito na Íris')
        visible_text(cards.last, 'Download solicitado em')
        assert api.scans == [None, 4]

        p.locator('#iris-select-new').press('Enter')
        expect(selection).to_have_text('2 selecionados')
        expect(first.get_by_role('checkbox')).to_be_checked()
        expect(cards.last.get_by_role('checkbox')).not_to_be_checked()
        p.locator('#iris-select-deleted').press('Enter')
        expect(selection).to_have_text('1 selecionado')
        chosen = cards.filter(has_text='Sample-4.png')
        expect(chosen.get_by_role('checkbox')).to_be_checked()
        expect(first.get_by_role('checkbox')).not_to_be_checked()

        p.locator('#iris-prefer-pixiv').uncheck()
        rights.check()
        p.locator('#iris-pack').click()
        visible_text(p.locator('#iris-pack-status'), 'ZIP pronto com 1 arquivo.')
        with p.expect_download():
            p.locator('#iris-download').click()
        visible_text(chosen, 'Favorito na Íris · Download solicitado em')
        expect(chosen.get_by_role('checkbox')).to_be_checked()
        # The badge updates before the asynchronous IndexedDB write has committed.
        p.wait_for_function('''async ([name, key]) => {
          const db = await new Promise((resolve, reject) => {
            const opening = indexedDB.open(name);
            opening.onsuccess = () => resolve(opening.result);
            opening.onerror = () => reject(opening.error);
          });
          try {
            return await new Promise((resolve, reject) => {
              const request = db.transaction('images').objectStore('images').get(key);
              request.onsuccess = () => resolve(Boolean(request.result?.downloadAt));
              request.onerror = () => reject(request.error);
            });
          } finally { db.close(); }
        }''', arg=[iris_storage('downloads'), 'media-history-4'], timeout=6000)
        p.reload()
        p.get_by_role('button', name='Abrir ZIP guardado').click()
        visible_text(p.locator('#iris-pack-status'), 'ZIP pronto com 1 arquivo.')
        expect(selection).to_have_text('1 selecionado')
        p.locator('#iris-gallery-title').press('Enter')
        expect(grid.get_by_role('checkbox')).to_be_checked()
        visible_text(grid, 'Favorito na Íris · Download solicitado em')
        assert api.downloads == ['media-4'] and api.checks == 1
        no_horizontal_overflow(p)
        s.assert_clean()
        print(viewport, 'media cards, retained selection, history and ZIP restoration')
