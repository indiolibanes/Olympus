"""Image catalog states with local color swatches and an unavailable visual model."""

import re
import struct
import zlib
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from support.rhea_harness import Harness, MEDIAPIPE_MODEL, VIEWPORTS
from support.ui_helpers import Held, no_horizontal_overflow, offline_listing, tab_to, visible_text

MODEL = MEDIAPIPE_MODEL + 'image_embedder/mobilenet_v3_small/float32/1/mobilenet_v3_small.tflite'
PREFIX = '#image-catalog-'
FOLDER = 'D' * 200
FILE = 'F' * 196 + '.png'


def png(rgb):
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))

    header = struct.pack('>IIBBBBB', 8, 8, 8, 2, 0, 0, 0)
    pixels = (bytes([0]) + bytes(rgb) * 8) * 8
    return bytes.fromhex('89504e470d0a1a0a') + chunk(b'IHDR', header) + chunk(b'IDAT', zlib.compress(pixels)) + chunk(b'IEND', b'')


IMAGES = {'blue': png((0, 0, 255)), 'green': png((0, 255, 0))}


class Catalog:
    def __init__(self, recovery):
        self.recovery = recovery
        self.held = Held()
        self.folders = []
        self.offline = False

    def __call__(self, action, route, request):
        query = parse_qs(urlsplit(request.url).query)
        if not action.startswith('image-catalog-'):
            return False
        if request.method != 'GET':
            return 'unhandled'
        if action == 'image-catalog-files':
            if query not in ({}, {'folder': ['child']}, {'folder': ['root']}):
                return 'unhandled'
            folder = query.get('folder', ['root'])[0]
            self.folders.append(folder)
            if self.offline:
                route.continue_()
                return True
            if self.recovery and len(self.folders) <= 2:
                code, message = [(403, 'Catálogo indisponível'), (503, 'Falha temporária')][len(self.folders) - 1]
                route.fulfill(status=code, json={'error': message})
                return True
            crumbs = [dict(id='root', name='Root')]
            files = []
            if folder == 'child':
                crumbs.append(dict(id='child', name=FOLDER))
            elif not self.recovery:
                files.append(dict(id='child', name=FOLDER, mimeType='application/vnd.google-apps.folder'))
                for key, data in IMAGES.items():
                    files.append(dict(id=key, name=FILE if key == 'blue' else 'green.png', mimeType='image/png',
                                      width=8, height=8, size=len(data), preview=True, image=True))
            body = dict(files=files, breadcrumbs=crumbs, page='', traitsSearch=not self.recovery)
            if len(self.folders) == 1:
                return self.held.hold(route, json=body)
            route.fulfill(json=body)
        elif action == 'image-catalog-image' and query.get('id', [''])[0] in IMAGES:
            route.fulfill(body=IMAGES[query['id'][0]], content_type='image/png')
        elif action == 'image-catalog-characters' and not self.recovery and query == {'q': ['Synthetic']}:
            candidate = dict(provider='mal', id='7', title='Synthetic', reference=True, aliases=[],
                             url='https://example.invalid/candidate', context='Test')
            route.fulfill(json={'matches': [candidate]})
        else:
            return 'unhandled'
        return True


def unavailable(route):
    assert route.request.url == MODEL and route.request.method == 'GET'
    route.fulfill(status=404, headers={'Access-Control-Allow-Origin': '*'}, content_type='text/plain', body='Unavailable')


def run(h, viewport, recovery):
    api = Catalog(recovery)
    with h.scenario('catalog-recovery' if recovery else 'catalog-folder', viewport, api=api,
                    mocks={MODEL: unavailable}) as s:
        p = s.page
        p.set_default_timeout(6000)

        def ui(suffix):
            return p.locator(PREFIX + suffix)

        status, retry = ui('status'), ui('retry')
        with p.expect_request('**/image-catalog-files*'):
            p.goto(h.base + '/olympus/image-catalog/')
        if recovery:
            for message in ('Catálogo indisponível', 'Falha temporária'):
                visible_text(status, message)
                expect(retry).to_be_visible()
                retry.click()
            visible_text(ui('empty'), 'Nenhuma imagem corresponde ao filtro.')
            expect(ui('catalog')).to_be_visible()
            expect(retry).to_be_hidden()
            expect(status).to_be_empty()
            assert api.folders == ['root'] * 3
            s.assert_clean()
            return

        visible_text(status, 'Abrindo a pasta do catálogo…')
        api.held.release()
        folder = ui('folders button')
        visible_text(folder, FOLDER)
        visible_text(ui('grid'), FILE)
        images = ui('grid img')
        expect(images).to_have_count(2)
        for image in images.all():
            image.scroll_into_view_if_needed()
            expect(image).to_have_js_property('naturalWidth', 8)
        no_horizontal_overflow(p)
        assert not any(token in r['url'] for r in s.requests for token in ('vision_wasm', 'onnxruntime', MODEL))

        tab_to(p, PREFIX + 'folders button')
        p.keyboard.press('Enter')
        current = ui('breadcrumbs [aria-current=location]')
        visible_text(current, FOLDER)
        # Long, unbroken names must wrap, not enlarge or clip the viewport.
        expect(current).to_have_text(FOLDER)
        no_horizontal_overflow(p)
        assert current.evaluate('(el) => el.scrollWidth <= el.clientWidth'), 'breadcrumb text overflow'
        ui('breadcrumbs button').click()
        visible_text(current, 'Root')
        assert api.folders == ['root', 'child', 'root']
        boxes = ui('grid input[type=checkbox]')
        expect(boxes).to_have_count(2)
        boxes.first.check()
        ui('filter').select_option('review')
        expect(boxes).to_have_count(1)
        expect(boxes).to_be_checked()
        ui('filter').select_option('all')

        for field, name in [('model', 'test.onnx'), ('tags', 'test.csv')]:
            expect(ui('analyze')).to_be_enabled()
            ui(field).set_input_files(dict(name=name, mimeType='application/octet-stream', buffer=b'test'))
            expect(ui('analyze')).to_be_disabled()
            ui(field).set_input_files([])

        ui('online > summary').click()
        ui('online-query').fill('Synthetic')
        ui('online-query').press('Enter')
        ui('online-results button').click()
        visible_text(ui('online-reference'), 'Referência online selecionada · Synthetic')
        visible_text(ui('comparison'), 'A comparação não pôde ser feita.')
        assert [r['url'] for r in s.requests].count(MODEL) == 1
        api.offline = True
        offline_listing(s, 'image-catalog-files', folder.click)
        visible_text(status, 'Não foi possível alcançar a API do Olympus.')
        expect(retry).to_be_visible()
        assert api.folders[-1] == 'child'
        s.assert_clean()


def synthetic_onnx():
    """Encode a tiny ONNX graph with the real input shape and constant synthetic scores."""
    def varint(value):
        encoded = bytearray()
        while value > 127:
            encoded.append((value & 127) | 128)
            value >>= 7
        return bytes(encoded + bytes([value]))

    def field(number, value):
        if isinstance(value, int):
            return varint(number << 3) + varint(value)
        payload = value.encode() if isinstance(value, str) else value
        return varint(number << 3 | 2) + varint(len(payload)) + payload

    def tensor_info(name, dimensions):
        shape = b''.join(field(1, field(1, size)) for size in dimensions)
        return field(1, name) + field(2, field(1, field(1, 1) + field(2, shape)))

    scores = struct.pack('<5f', 0.02, 0.03, 0.04, 0.95, 0.91)
    initializer = field(1, 1) + field(1, 5) + field(2, 1) + field(8, 'scores') + field(9, scores)
    node = field(1, 'scores') + field(2, 'output') + field(4, 'Identity')
    graph = (field(1, node) + field(2, 'synthetic') + field(5, initializer)
             + field(11, tensor_info('image', [1, 448, 448, 3]))
             + field(12, tensor_info('output', [1, 5])))
    return field(1, 8) + field(7, graph) + field(8, field(2, 13))


TAGS = (b'tag_id,name,category,count\n1,general,9,1\n2,sensitive,9,1\n3,questionable,9,1'
        b'\n4,explicit,9,1\n5,example_character,4,1')
MISMATCHED_TAGS = TAGS + b'\n6,extra_character,4,1'


def ignore_virtual_cpu_warning(scenario):
    # WASM reports this warning on some virtualized CPU vendors.
    cpu_warning = re.compile(r'\x1b\[0;93m[0-9. :\-]+ \[W:onnxruntime:Default, cpuid_info\.cc:91 LogEarlyWarning\] '
                             r'Unknown CPU vendor\. cpuinfo_vendor value: 0\x1b\[m')
    scenario.console_errors[:] = [error for error in scenario.console_errors if not cpu_warning.fullmatch(error)]


def model_inference(h, viewport):
    api = Catalog(False)
    with h.scenario('catalog-synthetic-onnx', viewport, api=api) as s:
        p = s.page
        p.goto(h.base + '/olympus/image-catalog/')
        ui = lambda suffix: p.locator(PREFIX + suffix)
        visible_text(ui('status'), 'Abrindo a pasta do catálogo…')
        api.held.release()
        expect(ui('grid li')).to_have_count(2)
        ui('recognize').uncheck()
        ui('model').locator('xpath=..').locator('summary').click()
        ui('model').set_input_files(dict(name='synthetic.onnx', mimeType='application/octet-stream',
                                         buffer=synthetic_onnx()))
        ui('tags').set_input_files(dict(name='mismatch.csv', mimeType='text/csv',
                                        buffer=MISMATCHED_TAGS))
        assert not any('image-catalog-tagger' in request['url'] for request in s.requests)
        ui('analyze').click()
        expect(ui('analysis-status')).to_have_text(
            'Use um modelo WD Tagger compatível e o CSV da mesma versão.', timeout=15000)
        expect(ui('count')).to_contain_text('0 classificadas')
        expect(ui('tags')).to_be_enabled()
        ui('tags').set_input_files(dict(name='synthetic.csv', mimeType='text/csv', buffer=TAGS))
        ui('analyze').click()
        expect(ui('analysis-status')).to_have_text('Lote concluído.', timeout=15000)
        expect(ui('count')).to_contain_text('2 classificadas')
        expect(ui('grid').get_by_role('button', name='Mostrar prévia')).to_have_count(2)
        expect(ui('grid')).to_contain_text('Explícita provável')
        expect(ui('grid')).to_contain_text('Sugestão · example character')
        ui('character').fill('example character')
        expect(ui('filter')).to_have_value('character')
        expect(ui('grid li')).to_have_count(2)
        assert sum('image-catalog-tagger' in request['url'] for request in s.requests) == 1
        assert not any('image-catalog-embedding' in request['url'] for request in s.requests)
        ignore_virtual_cpu_warning(s)
        s.assert_clean()


def initialization_rejects_after_navigation(h, viewport):
    api = Catalog(False)
    with h.scenario('model initialization rejects after folder change', viewport, api=api) as s:
        p = s.page
        ui = lambda suffix: p.locator(PREFIX + suffix)
        p.goto(h.base + '/olympus/image-catalog/')
        visible_text(ui('status'), 'Abrindo a pasta do catálogo…')
        api.held.release()
        expect(ui('grid li')).to_have_count(2)
        ui('recognize').uncheck()
        ui('model').locator('xpath=..').locator('summary').click()
        # Hold only the model read. The real ONNX runtime still rejects the mismatched tag count.
        p.evaluate("""() => {
          const read = File.prototype.arrayBuffer;
          File.prototype.arrayBuffer = function() {
            if (this.name !== 'synthetic.onnx') return read.call(this);
            return new Promise(resolve => {
              window.releaseCatalogModel = () => resolve(read.call(this));
              document.documentElement.dataset.modelHeld = 'yes';
            });
          };
        }""")
        ui('model').set_input_files(dict(name='synthetic.onnx', mimeType='application/octet-stream',
                                         buffer=synthetic_onnx()))
        ui('tags').set_input_files(dict(name='mismatch.csv', mimeType='text/csv', buffer=MISMATCHED_TAGS))
        ui('analyze').click()
        expect(p.locator('html')).to_have_attribute('data-model-held', 'yes')
        ui('folders').get_by_role('button', name='Abrir ' + FOLDER).click()
        expect(ui('breadcrumbs')).to_contain_text(FOLDER)
        expect(ui('empty')).to_be_visible()
        expect(ui('model')).to_be_disabled()
        expect(ui('tags')).to_be_disabled()
        p.evaluate('releaseCatalogModel()')
        expect(ui('model')).to_be_enabled(timeout=15000)
        expect(ui('tags')).to_be_enabled()
        expect(ui('analysis-status')).to_be_empty()
        ignore_virtual_cpu_warning(s)
        s.assert_clean()


def catalog_boundaries(h, viewport):
    read, write = 'read', 'write'
    first = dict(id='first', name='Primeiro.txt', mimeType='text/plain', document=True)
    second = dict(id='second', name='Segundo.txt', mimeType='text/plain', document=True)

    class Collections:
        def __init__(self):
            self.pages = 0
            self.writes = []
            self.read_attempts = 0
            self.read_held = Held()

        def __call__(self, action, route, request):
            query = parse_qs(urlsplit(request.url).query)
            if action == 'image-catalog-files':
                assert request.method == 'GET'
                collection = query.get('collection', [write])[0]
                files, page = [first], 'cursor'
                if 'page' in query:
                    assert query == {'folder': ['root'], 'page': ['cursor'], 'collection': [write]}
                    self.pages += 1
                    files, page = ([second, None] if self.pages == 1 else [second]), ''
                if collection == read:
                    self.read_attempts += 1
                    if self.read_attempts == 1:
                        return self.read_held.hold(route, status=503, json=dict(error='Falha temporária'))
                    files, page = [second], ''
                route.fulfill(json=dict(files=files, page=page, breadcrumbs=[dict(id='root', name='Root')],
                                        collection=collection, collections=[
                                            dict(key=write, name='Editável', mode='rw'),
                                            dict(key=read, name='Leitura', mode='read')]))
            elif action == 'image-catalog-document':
                assert request.method == 'GET' and query.get('collection') == [write]
                if query['id'] == ['first']:
                    route.fulfill(json=dict(text='Prévia antiga', truncated=False))
                else:
                    assert query['id'] == ['second']
                    route.fulfill(json=dict(text='<b>Texto literal</b>', truncated=True))
            elif action == 'image-catalog-rename':
                assert request.method == 'POST' and query == {'collection': [write]}
                data = request.post_data_json
                assert data == dict(id='first', name='Corrigido.txt', previousName='Primeiro.txt')
                self.writes.append(data)
                file = dict(first, name=data['name'])
                if len(self.writes) == 1:
                    file['id'] = 'unexpected-id'
                route.fulfill(json=dict(file=file))
            else:
                return False
            return True

    api = Collections()
    with h.scenario('catalog-typed-boundaries', viewport, api=api) as s:
        p = s.page
        ui = lambda suffix: p.locator(PREFIX + suffix)
        p.goto(h.base + '/olympus/image-catalog/')
        expect(ui('document-list li')).to_have_count(1)
        ui('more').click()
        expect(ui('status')).to_have_text('O Olympus respondeu de forma inesperada.')
        expect(ui('document-list li')).to_have_count(1)
        assert not ui('document-list').get_by_text('Segundo.txt').count()
        ui('retry').click()
        expect(ui('document-list li')).to_have_count(2)

        # Delay delivery after consuming the real response, even if the request is aborted.
        p.evaluate("""() => {
          const original = window.fetch;
          window.fetch = async (...args) => {
            if (!String(args[0]).includes('image-catalog-document')) return original(...args);
            window.fetch = original;
            window.previewSignal = args[1].signal;
            const response = await original(...args);
            const body = await response.text();
            return new Promise(resolve => {
              window.releasePreview = () => resolve(new Response(body, {
                status: response.status, headers: response.headers
              }));
              document.documentElement.dataset.previewHeld = 'yes';
            });
          };
        }""")
        documents = ui('document-list')
        documents.get_by_role('button', name='Ler prévia').first.click()
        expect(p.locator('html')).to_have_attribute('data-preview-held', 'yes')
        expect(ui('document-status')).to_have_text('Carregando prévia…')
        ui('document-dialog').get_by_role('button', name='Fechar').click()
        documents.get_by_role('button', name='Ler prévia').last.click()
        expect(ui('document-title')).to_have_text('Segundo.txt')
        expect(ui('document-text')).to_have_text('<b>Texto literal</b>')
        expect(ui('document-text').locator('b')).to_have_count(0)
        expect(ui('document-status')).to_have_text('Prévia limitada aos primeiros 64 KiB.')
        assert p.evaluate('previewSignal.aborted')
        p.evaluate('releasePreview()')
        p.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
        expect(ui('document-text')).to_have_text('<b>Texto literal</b>')
        ui('document-dialog').get_by_role('button', name='Fechar').click()

        rename = documents.get_by_role('button', name='Renomear').first
        p.once('dialog', lambda prompt: prompt.dismiss())
        rename.click()
        assert not api.writes
        for message in ('O Olympus respondeu de forma inesperada.', 'Nome atualizado no Drive.'):
            p.once('dialog', lambda prompt: prompt.accept('Corrigido.txt'))
            rename.click()
            expect(ui('status')).to_have_text(message)
        expect(documents.get_by_role('link', name='Corrigido.txt')).to_be_visible()
        assert len(api.writes) == 2
        expect(ui('access')).to_have_text('Renomear habilitado')
        with p.expect_request('**/image-catalog-files?*'):
            ui('collection').select_option(read)
        try:
            expect(ui('status')).to_have_text('Abrindo a pasta do catálogo…')
            expect(ui('access')).to_be_empty()
        finally:
            api.read_held.release()
        expect(ui('status')).to_have_text('Falha temporária')
        expect(ui('access')).to_be_empty()
        ui('retry').click()
        expect(ui('access')).to_have_text('Somente leitura')
        expect(documents.get_by_role('button', name='Renomear')).to_have_count(0)
        s.assert_clean()


def character_queries(h, viewport):
    """Keep only the current public lookup, including after a catalog reset."""
    class Characters(Catalog):
        def __init__(self):
            super().__init__(False)
            self.queries = []

        def __call__(self, action, route, request):
            if action != 'image-catalog-characters':
                return super().__call__(action, route, request)
            query = parse_qs(urlsplit(request.url).query)
            assert request.method == 'GET' and list(query) == ['q']
            name, = query['q']
            self.queries.append(name)
            if name == 'Unavailable':
                route.fulfill(status=503, json={'error': 'Fontes indisponíveis.'})
                return True
            candidate = dict(provider='mal', id=7, title=name, reference=True,
                             aliases=['Alias'], context='<b>literal</b>',
                             url='https://example.invalid/candidate')
            if name == 'Invalid':
                candidate['url'] = 'data:text/plain,unsafe'
            route.fulfill(json=dict(matches=[] if name == 'Empty' else [candidate],
                                    partial=name == 'Current',
                                    imdbUrl='https://example.invalid/imdb' if name == 'Current' else None))
            return True

    api = Characters()
    with h.scenario('catalog-character-queries', viewport, api=api,
                    mocks={MODEL: unavailable}) as s:
        p = s.page
        p.goto(h.base + '/olympus/image-catalog/')
        visible_text(p.locator(PREFIX + 'status'), 'Abrindo a pasta do catálogo…')
        api.held.release()
        expect(p.locator(PREFIX + 'folders button')).to_be_visible()
        p.locator(PREFIX + 'online > summary').click()
        field = p.locator(PREFIX + 'online-query')
        status = p.locator(PREFIX + 'online-status')
        results = p.locator(PREFIX + 'online-results')

        def search(name):
            field.fill(name)
            field.press('Enter')

        def hold(name):
            # Consume the synthetic response first. Delivery ignores the abort
            # signal just like a response that is already being decoded.
            p.evaluate("""() => {
              delete document.documentElement.dataset.characterHeld;
              const original = window.fetch;
              window.fetch = async (...args) => {
                if (!String(args[0]).includes('image-catalog-characters')) return original(...args);
                window.fetch = original;
                window.characterSignal = args[1].signal;
                const response = await original(...args);
                const body = await response.text();
                return new Promise(resolve => {
                  window.finishCharacter = () => resolve(new Response(body, {
                    status: response.status, headers: response.headers
                  }));
                  document.documentElement.dataset.characterHeld = 'yes';
                });
              };
            }""")
            search(name)
            expect(p.locator('html')).to_have_attribute('data-character-held', 'yes')
            visible_text(status, 'Consultando fontes públicas…')

        def release():
            assert p.evaluate('characterSignal.aborted')
            p.evaluate('finishCharacter()')
            p.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')

        # An empty reply does not fetch React or the candidate renderer.
        search('Empty')
        expect(status).to_have_text('Nenhum candidato encontrado.')
        expect(results).to_be_empty()
        assert not any('character-reference-results' in r['url'] or '/client.' in r['url']
                       for r in s.requests)
        renderer = '**/character-reference-results.*.js'
        held_renderer = []
        p.route(renderer, lambda route: held_renderer.append(route))
        with p.expect_request(renderer):
            search('Current')
        p.locator(PREFIX + 'folders button').click()
        expect(p.locator(PREFIX + 'breadcrumbs [aria-current=location]')).to_have_text(FOLDER)
        assert len(held_renderer) == 1
        with p.expect_response(renderer):
            held_renderer.pop().fallback()
        p.unroute(renderer)
        p.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
        expect(results).to_be_empty()
        expect(status).to_be_empty()
        p.locator(PREFIX + 'breadcrumbs button').click()
        expect(p.locator(PREFIX + 'breadcrumbs [aria-current=location]')).to_have_text('Root')

        for old in ('Old', 'Unavailable'):
            hold(old)
            search('Current')
            expect(status).to_have_text('1 candidatos. Algumas consultas falharam.')
            expect(results.locator('li')).to_have_count(2)
            expect(results.locator('li').first).to_have_text(
                'CurrentMyAnimeList · <b>literal</b> · AliasUsar como referência')
            expect(results.locator('b')).to_have_count(0)
            expect(results.locator('a').first).to_have_attribute('rel', 'noopener noreferrer')
            expect(results.locator('a').last).to_have_text('Conferir no IMDb')
            before = results.inner_html()
            release()
            assert results.inner_html() == before
            expect(status).to_have_text('1 candidatos. Algumas consultas falharam.')

        search('Empty')
        expect(status).to_have_text('Nenhum candidato encontrado.')
        expect(results).to_be_empty()
        search('Unavailable')
        expect(status).to_have_text('Fontes indisponíveis.')
        search('Invalid')
        expect(status).to_have_text('O Olympus respondeu de forma inesperada.')
        expect(results).to_be_empty()
        search('Current')
        expect(results.locator('li')).to_have_count(2)

        hold('Old')
        p.locator(PREFIX + 'folders button').click()
        expect(p.locator(PREFIX + 'breadcrumbs [aria-current=location]')).to_have_text(FOLDER)
        release()
        expect(results).to_be_empty()
        expect(status).to_be_empty()

        # The panel stays mounted on a persisted pagehide. On a final
        # pagehide a pending response must not restore the old results.
        p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}))")
        hold('Old')
        p.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', {persisted:false}))")
        release()
        expect(results).to_be_empty()
        expect(status).to_be_empty()
        assert not any(token in r['url'] for r in s.requests for token in
                       ('image-catalog-embedding', 'image-catalog-tagger', MODEL))
        s.assert_clean()


if __name__ == '__main__':
    with sync_playwright() as pw, Harness(pw) as harness:
        for size in VIEWPORTS:
            for recover in (True, False):
                run(harness, size, recover)
                print(size, 'recovery' if recover else 'folder')
            character_queries(harness, size)
            print(size, 'character queries')
            model_inference(harness, size)
            print(size, 'synthetic ONNX inference')
            catalog_boundaries(harness, size)
            print(size, 'catalog boundaries')
            initialization_rejects_after_navigation(harness, size)
            print(size, 'model initialization after navigation')
    print('Catalog passed')
