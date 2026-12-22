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
        p.goto(h.base + '/olympus/iris/')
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


def following_capacity(h, viewport):
    """A verified owner can reach fifty follows; limits and storage failures are visible."""
    tags = [f'synthetic_tag_{i}' for i in range(51)]
    url = lambda tag: SOURCE + '/posts?tags=' + tag
    entries = [dict(tag=tag, url=url(tag), after=POST_ID, followedAt=1, items=[]) for tag in tags[:49]]
    scans = []

    def api(action, route, request):
        if action != 'iris' or request.method != 'POST':
            return False
        data = request.post_data_json
        if data.get('mode') != 'scan' or 'after' in data:
            return 'unhandled'
        tag = next(tag for tag in tags if url(tag) == data['url'])
        scans.append(tag)
        route.fulfill(json=dict(platform='danbooru', label='Synthetic', next=None,
                                items=[dict(name='Synthetic.png', token='fixture-file', historyKey='fixture-history',
                                            page=f'{SOURCE}/posts/{POST_ID}', postId=POST_ID, adult=False)],
                                follow=dict(tag=tag, url=url(tag), latestId=POST_ID)))
        return True

    with h.scenario('Íris follow capacity and persistent failure feedback', viewport, api=api) as s:
        p = s.page
        p.goto(h.base + '/olympus/iris/')
        expect(p.locator('#iris-url')).to_be_enabled()
        expect(p.locator('#iris-following-update')).to_be_disabled()
        # Inject the already persisted owner-scoped rows after startup to avoid 49 scheduled network checks.
        p.evaluate('''([key, rows]) => {
            const data = JSON.stringify(rows);
            localStorage.setItem(key, data);
            dispatchEvent(new StorageEvent('storage', {key, newValue: data, storageArea: localStorage}));
        }''', [KEY, entries])
        expect(p.locator('#iris-following-update')).to_be_enabled()
        status = p.locator('#iris-following-status')
        follow = p.locator('#iris-follow')

        def search(tag):
            p.locator('#iris-url').fill(url(tag))
            p.locator('#iris-scan').click()
            expect(follow).to_be_enabled()
            expect(p.locator('#iris-scan')).to_be_enabled()

        search(tags[49])
        # Inject a synthetic quota failure for the owner key only.
        p.evaluate('''key => {
            const original = Storage.prototype.setItem;
            Storage.prototype.setItem = function(name, value) {
                if (name === key) {
                    Storage.prototype.setItem = original;
                    throw new DOMException('Synthetic quota failure', 'QuotaExceededError');
                }
                return original.call(this, name, value);
            };
        }''', KEY)
        follow.click()
        expect(status).to_be_visible()
        expect(status).to_have_text('Não foi possível salvar o acompanhamento neste navegador.')
        assert p.evaluate('key => JSON.parse(localStorage.getItem(key)).length', KEY) == 49
        follow.click()
        expect(status).to_have_text(f'Agora acompanhando {tags[49]}.')
        assert p.evaluate('key => JSON.parse(localStorage.getItem(key)).length', KEY) == 50
        search(tags[50])
        follow.click()
        expect(status).to_be_visible()
        expect(p.locator('#iris-following-manage')).to_have_js_property('open', True)
        expect(status).to_have_text('Você já acompanha 50 tags. Remova uma para acompanhar outra.')
        assert p.evaluate('key => JSON.parse(localStorage.getItem(key)).length', KEY) == 50
        p.locator('#iris-bundle-toggle').click()
        p.locator('#iris-following-links').fill('\n'.join(url(tag) for tag in tags[:21]))
        p.locator('#iris-following-add').click()
        expect(p.locator('#iris-following-bundle-status')).to_have_text('Cole até 20 links por vez.')
        assert scans == tags[49:]
        s.assert_clean()
        print(viewport, '50 followed tags, quota failure and separate 20-link intake limit')
