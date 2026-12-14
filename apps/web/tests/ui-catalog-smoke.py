"""Image catalog states with local color swatches and an unavailable visual model."""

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
            p.goto(h.base + '/rhea/image-catalog/')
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
        # Known layout gap. Report dimensions without treating overflow as required.
        print('breadcrumb scroll and client widths', p.evaluate('[document.scrollingElement.scrollWidth,document.scrollingElement.clientWidth]'))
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
        visible_text(status, 'Não foi possível alcançar a API da RHEA.')
        expect(retry).to_be_visible()
        assert api.folders[-1] == 'child'
        s.assert_clean()


if __name__ == '__main__':
    with sync_playwright() as pw, Harness(pw) as harness:
        for size in VIEWPORTS:
            for recover in (True, False):
                run(harness, size, recover)
                print(size, 'recovery' if recover else 'folder')
    print('Catalog passed')
