"""Owned wallpaper curation: synthetic local and Drive files; providers only return metadata."""
import io
import struct
import sys
import zlib
import zipfile
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent / 'support'))
from playwright.sync_api import sync_playwright, expect
from rhea_harness import Harness, HEADER


def png(rgb):
    width, height = 1080, 1920
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    body = (b'\0' + bytes(rgb) * width) * height
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(body)) + chunk(b'IEND', b''))


LOCAL = png((16, 64, 128))
ALTERNATIVE = png((64, 16, 128))
DRIVE = png((16, 128, 64))
account = 'synthetic-account'
characters = [{'tag': 'synthetic_alpha', 'name': 'Synthetic Alpha', 'favorite': True, 'total': 2},
              {'tag': 'synthetic_beta', 'name': 'Synthetic Beta', 'favorite': False, 'total': 1}]
folder_type = 'application/vnd.google-apps.folder'


def api_fixture(calls):
    def api(action, route, request):
        query = parse_qs(urlsplit(request.url).query)
        if action == 'iris':
            payload = request.post_data_json
            calls.append(('metadata', payload))
            assert payload['mode'] in ('wallpaper-characters', 'wallpaper-posts', 'wallpaper-pixiv'), payload
            if payload['mode'] == 'wallpaper-characters':
                route.fulfill(json={'characters': characters, 'liked': ['21'], 'personal': True})
            elif payload['mode'] == 'wallpaper-posts':
                route.fulfill(json={'posts': [{'id': 21, 'rating': 'e', 'tag_string': 'solo 1girl',
                                               'tag_string_general': 'solo 1girl', 'tag_string_character': 'synthetic_alpha'}]})
            else:
                route.fulfill(json={'id': payload['id'], 'tags': [{'tag': 'Synthetic Beta'}, {'tag': 'R-18'}], 'rating': 'R18'})
            return True
        if action == 'mobile-drive':
            calls.append(('list', query))
            root = {'id': 'illusts', 'name': 'Illusts', 'parent': 'root', 'mimeType': folder_type}
            branch = {'id': 'danbooru', 'name': 'Danbooru', 'parent': 'illusts', 'mimeType': folder_type}
            image = {'id': 'owned-21', 'name': 'Synthetic Alpha danbooru-21.png', 'parent': 'danbooru',
                     'mimeType': 'image/png', 'image': True, 'preview': True, 'width': 1080, 'height': 1920}
            files = [root] if 'search' in query else {'root': [], 'illusts': [branch], 'danbooru': [image]}.get(query.get('folder', ['root'])[0], [])
            route.fulfill(json={'connected': True, 'configured': True, 'account': account, 'files': files, 'next': ''})
            return True
        if action in ('mobile-drive-image', 'mobile-drive-download'):
            assert request.headers.get(HEADER + '-account') == account
            assert query['id'] == ['owned-21']
            calls.append((action, query['id'][0]))
            route.fulfill(body=DRIVE, content_type='image/png')
            return True
        return False
    return api


def zip_contents(page):
    with page.expect_download() as download:
        page.get_by_role('button', name='Baixar ZIP').click()
    with zipfile.ZipFile(download.value.path()) as archive:
        return {name: archive.read(name) for name in archive.namelist()}


def test_local(harness, viewport):
    calls = []
    with harness.scenario('wallpaper-local', viewport, api=api_fixture(calls)) as scenario:
        page = scenario.page
        page.goto(harness.base + '/olympus/iris/wallpapers/?celular=2&tablet=0')
        page.get_by_label('Origem das imagens').select_option('local')
        page.locator('input[type=file]').set_input_files([
            {'name': 'Synthetic Alpha R18.png', 'mimeType': 'image/png', 'buffer': LOCAL},
            {'name': 'Synthetic Alpha.png', 'mimeType': 'image/png', 'buffer': ALTERNATIVE},
            {'name': '123456_p0.png', 'mimeType': 'image/png', 'buffer': LOCAL},
        ])
        page.get_by_role('button', name='Escolher', exact=True).click()
        expect(page.get_by_role('status')).to_contain_text('2 imagens escolhidas', timeout=15000)
        expect(page.locator('.wall-grid li')).to_have_count(2)
        expect(page.locator('.wall-grid li').first).to_contain_text('+18 / restrita')
        assert page.locator('.wall-grid img').evaluate_all('(imgs) => imgs.every(img => img.src.startsWith("blob:"))')
        page.get_by_role('button', name='Trocar').click()
        expect(page.locator('.wall-grid li').first).to_contain_text('Sem classificação')
        page.locator('.wall-grid li').last.get_by_role('button', name='Tirar').click()
        packed = zip_contents(page)
        assert len(packed) == 2 and ALTERNATIVE in packed.values()
        assert b'Dispositivo:' in packed['origens.txt']
        assert [kind for kind, _ in calls] == ['metadata', 'metadata'], calls
        scenario.assert_clean()


def test_both(harness, viewport):
    calls = []
    with harness.scenario('wallpaper-both', viewport, api=api_fixture(calls)) as scenario:
        page = scenario.page
        page.goto(harness.base + '/olympus/iris/wallpapers/?celular=2&tablet=0')
        page.get_by_label('Origem das imagens').select_option('both')
        page.locator('input[type=file]').set_input_files([
            {'name': 'Synthetic Beta.png', 'mimeType': 'image/png', 'buffer': LOCAL},
        ])
        page.get_by_role('button', name='Escolher', exact=True).click()
        expect(page.get_by_role('status')).to_contain_text('2 imagens escolhidas', timeout=15000)
        expect(page.locator('.wall-grid li').first).to_contain_text('Drive · +18 / restrita')
        expect(page.locator('.wall-grid li').last).to_contain_text('Dispositivo · Sem classificação')
        packed = zip_contents(page)
        assert len(packed) == 3 and LOCAL in packed.values() and DRIVE in packed.values()
        assert b'Drive:' in packed['origens.txt'] and b'Dispositivo:' in packed['origens.txt']
        assert [kind for kind, _ in calls].count('mobile-drive-image') == 1
        assert [kind for kind, _ in calls].count('mobile-drive-download') == 1
        scenario.assert_clean()


if __name__ == '__main__':
    with sync_playwright() as pw, Harness(pw) as harness:
        for viewport in ('mobile', 'desktop'):
            test_local(harness, viewport)
            test_both(harness, viewport)
            print('owned wallpaper ZIP, metadata, adult/unknown curation and account guard:', viewport)
