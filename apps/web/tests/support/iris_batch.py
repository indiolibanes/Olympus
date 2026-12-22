"""Check partial ZIP results and retries on the built Íris page."""
import json
from zipfile import ZipFile

from playwright.sync_api import expect

from support.ui_helpers import Held, visible_text


SOURCE = 'https://gallery.invalid/synthetic-batch'
ERROR = 'O original sintético não está disponível.'


class PartialBatch:
    def __init__(self, png):
        self.png = png
        self.available = {1}
        self.requested = []
        self.hold_error = False
        self.held = Held()

    def __call__(self, action, route, request):
        if action != 'iris' or request.method != 'POST':
            return False
        data = request.post_data_json
        if data.get('mode') == 'scan' and data['url'] == SOURCE:
            route.fulfill(json=dict(platform='danbooru', label='Synthetic Batch', next=None, items=[
                dict(name=f'Sample-{i}.png', title=f'Imagem sintética {i}', token=f'batch-{i}',
                     page=f'{SOURCE}/{i}', historyKey=f'batch-item-{i}', adult=False)
                for i in (1, 2, 3)
            ]))
            return True
        if data.get('mode') != 'file' or not data['token'].startswith('batch-'):
            return 'unhandled'
        index = int(data['token'].split('-')[-1])
        self.requested.append(index)
        if index in self.available:
            route.fulfill(body=self.png, content_type='image/png')
        elif self.hold_error:
            self.hold_error = False
            return self.held.hold(route, status=404, json={'error': ERROR})
        else:
            route.fulfill(status=404, json={'error': ERROR})
        return True


def open_partial_batch(s):
    p = s.page
    p.goto(s.harness.base + '/olympus/iris/')
    p.locator('#iris-url').fill(SOURCE)
    p.locator('#iris-scan').click()
    visible_text(p.locator('#iris-status'), '3 mídias encontradas.')
    p.locator('#iris-select').click()
    p.locator('#iris-prefer-pixiv').uncheck()
    expect(p.locator('#iris-pack')).to_be_disabled()
    p.locator('#iris-rights').check()
    p.locator('#iris-pack').click()
    p.get_by_role('link', name='Ver resultado por arquivo').click()
    visible_text(p.locator('#iris-batch-status'), '1 arquivo preparado · 2 arquivos faltantes')
    return p


def batch_retries(h, viewport, png):
    api = PartialBatch(png)
    with h.scenario('Íris batch results and retries', viewport, api=api) as s:
        p = open_partial_batch(s)
        results = p.locator('#iris-batch-list')
        summary = p.locator('#iris-batch-status')
        retry_all = p.locator('#iris-retry-all')
        retry_missing = p.locator('#iris-retry-missing')
        rights = p.locator('#iris-rights')
        first_zip = p.locator('#iris-download')
        individual = results.get_by_role('button', name='Baixar individualmente · Sample-3.png')

        expect(results.locator('li > a')).to_have_text([
            'Imagem sintética 2 (Sample-2.png)', 'Imagem sintética 3 (Sample-3.png)',
            'Imagem sintética 1 (Sample-1.png)',
        ])
        origin = results.locator('li > a').first
        expect(origin).to_have_attribute('href', f'{SOURCE}/2')
        expect(origin).to_have_attribute('target', '_blank')
        expect(origin).to_have_attribute('rel', 'noopener noreferrer')
        expect(results.locator('li > p').first).to_have_text(ERROR)
        expect(results.locator('li > p').last).to_contain_text('Incluído em um ZIP disponível')
        expect(p.locator('#iris-resume-zip')).to_have_text('Abrir ZIP guardado')
        p.locator('#iris-diagnose').press('Enter')
        diagnosis = p.locator('#iris-diagnosis')
        visible_text(diagnosis, '1 original guardado')
        expect(diagnosis).to_contain_text('2 originais com falha de preparação.')
        expect(diagnosis).to_contain_text('Abra o ZIP guardado para preparar outro só com os faltantes.')
        assert api.requested == [1, 2, 3]

        rights.uncheck()
        expect(first_zip).to_be_hidden()
        for action in (retry_all, retry_missing, individual):
            expect(action).to_be_disabled()
        assert api.requested == [1, 2, 3]
        rights.check()
        api.available.add(2)
        retry_missing.press('Enter')
        visible_text(summary, '2 arquivos preparados · 1 arquivo faltante')
        expect(results.locator('li > a').first).to_contain_text('Sample-3.png')
        assert api.requested == [1, 2, 3, 2, 3]
        with p.expect_download() as download:
            p.locator('#iris-download-missing').click()
        assert download.value.suggested_filename.endswith('-faltantes.zip')
        with ZipFile(download.value.path()) as archive:
            manifest = json.loads(archive.read('origens.json'))
            assert [row['nome_original'] for row in manifest['arquivos']] == ['Sample-2.png']
            assert [row['nome'] for row in manifest['ignorados']] == ['Sample-3.png']

        api.hold_error = True
        with p.expect_request(lambda request: request.method == 'POST'
                              and request.post_data_json == dict(mode='file', token='batch-3', resume=True)):
            individual.press('Enter')
        visible_text(summary, 'Preparando Sample-3.png…')
        transfer_cancel = p.locator('#iris-pack-cancel')
        visible_text(transfer_cancel, 'Cancelar download')
        expect(p.locator('#iris-progress')).to_be_hidden()
        for action in (retry_all, retry_missing, individual):
            expect(action).to_be_disabled()
        api.held.release()
        expect(individual).to_be_enabled()
        expect(individual).to_be_focused()
        expect(transfer_cancel).to_be_hidden()
        expect(results.locator('li > p').first).to_have_text(f'{ERROR} {ERROR}')

        api.available.add(3)
        with p.expect_download() as download:
            individual.press('Enter')
        assert download.value.suggested_filename == 'Sample-3.png'
        assert download.value.path().read_bytes() == png
        expect(individual).to_be_focused()
        expect(retry_missing).to_be_hidden()
        expect(results.locator('li > p').last).to_have_text('Download solicitado ao navegador.')

        retry_all.press('Enter')
        visible_text(p.locator('#iris-pack-status'), 'ZIP pronto com 3 arquivos.')
        assert api.requested == [1, 2, 3, 2, 3, 3, 3, 1, 2, 3]
        with p.expect_download() as download:
            first_zip.click()
        with ZipFile(download.value.path()) as archive:
            manifest = json.loads(archive.read('origens.json'))
            assert [row['nome_original'] for row in manifest['arquivos']] == ['Sample-1.png', 'Sample-2.png', 'Sample-3.png']
        visible_text(summary, '3 downloads solicitados')
        p.locator('#iris-select').click()
        expect(p.locator('#iris-batch')).to_be_hidden()
        expect(results.locator('li')).to_have_count(0)
        s.assert_clean()
        print(viewport, 'partial batch, retries and individual download focus')
