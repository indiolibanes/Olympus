"""Exercise saved follows using the built Íris page and synthetic responses."""
import json

from playwright.sync_api import expect

from support.rhea_harness import iris_storage


KEY = iris_storage('following-v1')
SOURCE = 'https://danbooru.donmai.us'
PREVIEW = 'https://cdn.donmai.us/synthetic/following.svg'
TAG = 'user:aurora_azul'
TAG_URL = SOURCE + '/posts?tags=user%3Aaurora_azul'
SECOND_TAG = 'cometa'
SECOND_URL = SOURCE + '/posts?tags=cometa'
POST_ID = 900000031


def publication(offset, title, **fields):
    post_id = POST_ID + offset
    return dict(postId=post_id, historyKey=f'synthetic-{offset}', page=f'{SOURCE}/posts/{post_id}',
                batch=8, title=title, **fields)


def following_saved(h, viewport):
    entries = [
        dict(tag=TAG, url=TAG_URL, after=POST_ID + 2, followedAt=1, lastBatch=8, items=[
            publication(0, 'Céu sintético', preview=PREVIEW, adult=False),
            publication(1, 'Amostra classificada', preview='https://gallery.invalid/synthetic.svg', adult=True),
            publication(2, 'Amostra de IA', ai=True),
        ]),
        dict(tag=SECOND_TAG, url=SECOND_URL, after=POST_ID, followedAt=1, items=[]),
    ]
    searches = []

    def api(action, route, request):
        if action != 'iris' or request.method != 'POST':
            return False
        data = request.post_data_json
        if data.get('mode') != 'scan':
            return 'unhandled'
        response = dict(platform='danbooru', label='Synthetic', next=None, items=[])
        if 'after' in data:
            assert data['url'] in (TAG_URL, SECOND_URL)
            response['follow'] = dict(url=data['url'], latestId=data['after'])
        else:
            searches.append(data['url'])
        route.fulfill(json=response)
        return True

    def preview(route):
        assert not route.request.headers.get('referer')
        route.fulfill(content_type='image/svg+xml', body=(
            '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8">'
            '<rect width="8" height="8" fill="steelblue"/></svg>'
        ))

    with h.scenario('saved Íris follows and keyboard actions', viewport, api=api, mocks={PREVIEW: preview}) as s:
        p = s.page
        p.add_init_script(f'''(() => {{
          const key = {json.dumps(KEY)};
          if (localStorage.getItem(key) === null) localStorage.setItem(key, {json.dumps(json.dumps(entries))});
        }})()''')
        p.goto(h.base + '/rhea/iris/')
        title = p.locator('#iris-following-title')
        status = p.locator('#iris-following-status')
        tags = p.locator('#iris-following-tags')
        grid = p.locator('#iris-following-grid')
        photos = p.locator('#iris-following-photos')
        expect(status).to_have_text('Nenhuma novidade nesta consulta. Há ilustrações aguardando envio.')
        assert p.evaluate('key => JSON.parse(localStorage.getItem(key))', KEY) == entries

        title.press('Enter')
        p.locator('#iris-following-manage > summary').press('Enter')
        expect(tags.locator('strong')).to_have_text([TAG, SECOND_TAG])
        expect(tags.locator('.iris-follow-initials')).to_have_text(['AA', 'CO'])
        expect(tags.locator('.iris-follow-initials').first).to_have_attribute('aria-hidden', 'true')
        expect(photos).to_have_js_property('open', False)
        p.locator('#iris-following-photos-title').press('Enter')
        expect(grid.locator('li > span')).to_have_text([
            f'Amostra de IA · {TAG}', f'Amostra classificada · {TAG}', f'Céu sintético · {TAG}',
        ])
        expect(grid.locator('img')).to_have_count(1)
        expect(grid.locator('img')).to_have_attribute('src', PREVIEW)
        expect(grid.locator('img')).to_have_attribute('loading', 'lazy')
        expect(grid.locator('img')).to_have_attribute('referrerpolicy', 'no-referrer')
        expect(grid.locator('img')).to_have_attribute('alt', '')
        assert grid.locator('img').evaluate('(img) => img.decode().then(() => img.naturalWidth)') == 8

        p.locator('#iris-hide-ai').check()
        expect(title).to_have_text('Novas ilustrações (2)')
        p.locator('#iris-hide-adult').check()
        expect(title).to_have_text('Novas ilustrações (1)')
        expect(grid.locator('li > span')).to_have_text([f'Céu sintético · {TAG}'])
        expect(p.locator('#iris-following-export')).to_be_disabled()
        grid.get_by_role('button', name=f'Abrir publicação #{POST_ID} na Íris').press('Enter')
        expect(p.locator('#iris-url')).to_have_value(f'{SOURCE}/posts/{POST_ID}')
        expect(p.locator('#iris-status')).to_have_text('Nenhuma imagem ou GIF identificável neste lote.')

        tags.get_by_role('button', name=f'Deixar de acompanhar {TAG}').press('Enter')
        expect(status).to_have_text(f'Você deixou de acompanhar {TAG}.')
        next_search = tags.get_by_role('button', name=f'Abrir busca de {SECOND_TAG}')
        expect(next_search).to_be_focused()
        next_search.press('Enter')
        expect(p.locator('#iris-url')).to_have_value(SECOND_URL)
        expect(p.locator('#iris-scan')).to_be_enabled()
        assert searches == [f'{SOURCE}/posts/{POST_ID}', SECOND_URL]
        expect(photos).to_be_hidden()
        expect(grid.locator('li')).to_have_count(0)
        assert p.evaluate('key => JSON.parse(localStorage.getItem(key))', KEY) == entries[1:]

        tags.get_by_role('button', name=f'Deixar de acompanhar {SECOND_TAG}').press('Enter')
        expect(status).to_have_text(f'Você deixou de acompanhar {SECOND_TAG}.')
        expect(title).to_be_focused()
        expect(tags.locator('li')).to_have_count(0)
        expect(p.locator('#iris-following-empty')).to_be_visible()
        assert p.evaluate('key => JSON.parse(localStorage.getItem(key))', KEY) == []
        s.assert_clean()
        print(viewport, 'saved follows, filtered previews and keyboard focus')
