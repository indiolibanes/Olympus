"""Verify deferred requests against RHEA_DIST using a WebGL2-capable Chromium."""
from contextlib import nullcontext
from pathlib import Path
from runpy import run_path
from time import monotonic
from types import SimpleNamespace
import os

from playwright.sync_api import expect, sync_playwright
from support.rhea_harness import CLOCK, DIST, Harness, VIEWPORTS
from support.ui_helpers import visible_text

shots = SimpleNamespace(**run_path(str(Path(__file__).with_name('ui-screenshots.py'))))
catalog, mega, routes = shots.catalog, shots.mega, shots.routes
FEATURES = ('main.browser-es', 'image-catalog-embedding', 'image-catalog-tagger', 'solar-scene')


def check(s, *expected):
    s.page.wait_for_load_state('networkidle')
    s.assert_clean()
    paths = [r['url'] for r in s.requests]
    for feature in FEATURES:
        chunk, = (DIST / '_astro').glob(feature + '.*.js')
        count = paths.count('/_astro/' + chunk.name)
        assert count == int(feature in expected), (s.name, feature, count, expected)
    assert paths.count(catalog.MODEL) == int('image-catalog-embedding' in expected)
    # Neither the unavailable model nor the invalid CSV should start a WASM session.
    assert not any(p.startswith(('/_astro/vision_wasm', '/_astro/ort-wasm')) for p in paths)
    print(s.viewport, s.name, expected or 'deferred', flush=True)


def initial(h, vp):
    for path in routes.OUTPUTS:
        with h.scenario('initial '+path, vp) as s:
            with routes.library_observer(s) if path == '/rhea/library' else nullcontext():
                response = s.page.goto(h.base+path)
                assert response.status == 200
                s.page.wait_for_url(h.base+routes.LANDS_ON[path], timeout=6000)
                s.page.wait_for_load_state('networkidle')
            check(s)


def folder(h, vp):
    gateway = mega.Gateway()
    with h.scenario('folder', vp, mocks={mega.ENDPOINT+'?': gateway}) as s:
        p = s.page
        p.goto(h.base+'/rhea/mega/')
        field = p.locator('#mega-link')
        expect(field).to_be_enabled()
        check(s)
        field.fill(mega.LINK)
        p.locator('#mega-load').click()
        visible_text(p.locator('#mega-files button'), 'Mídia')
        assert gateway.calls == ['ok']
        check(s, 'main.browser-es')


def models(h, vp):
    for feature in ('image-catalog-embedding', 'image-catalog-tagger'):
        with h.scenario(feature, vp, api=catalog.Catalog(False), mocks={catalog.MODEL: catalog.unavailable}) as s:
            p = s.page
            p.set_default_timeout(8000)
            shots.enter(s, '/rhea/image-catalog', 'listing')
            check(s)

            def ui(suffix):
                return p.locator(catalog.PREFIX + suffix)

            if feature == 'image-catalog-embedding':
                ui('online > summary').click()
                ui('online-query').fill('Synthetic')
                ui('online-query').press('Enter')
                expect(ui('online-results button')).to_be_visible()
                check(s)
                ui('online-results button').click()
                visible_text(ui('comparison'), 'A comparação não pôde ser feita.')
            else:
                for field, filename in [('model', 'test.onnx'), ('tags', 'test.csv')]:
                    ui(field).set_input_files(dict(name=filename, mimeType='application/octet-stream', buffer=b'test'))
                check(s)
                ui('analyze').click()
                visible_text(ui('analysis-status'), 'Use o CSV de etiquetas correspondente ao modelo.')
            check(s, feature)


def scene(h, vp):
    api = shots.flows.Library()
    with h.scenario('solar', vp, api=api) as s:
        p = s.page
        with routes.library_observer(s):
            p.goto(h.base+'/rhea/library/')
            p.wait_for_load_state('networkidle')
        check(s)
        assert p.evaluate("!!document.createElement('canvas').getContext('webgl2')"), 'WebGL2 required'
        api.activity = dict(job='a'*64, phase='waiting', letter='K', total=12, local=4, backup=0,
                            retryAt=int(CLOCK.timestamp()*1000)+60000)
        with routes.library_observer(s):
            p.reload()
            p.locator('#enrich-activity-earth').scroll_into_view_if_needed(timeout=8000)
            expect(p.locator('#enrich-activity-earth [data-solar-controls]')).to_be_visible(timeout=12000)
            p.wait_for_load_state('networkidle')
        check(s, 'solar-scene')


if __name__ == '__main__':
    if not os.environ.get('RHEA_DIST'):
        raise SystemExit('Set RHEA_DIST to an explicit build')
    start = monotonic()
    with sync_playwright() as pw, Harness(pw, launch_args=[
        '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'
    ]) as harness:
        routes.harness_self_check(harness)
        for viewport in VIEWPORTS:
            initial(harness, viewport)
            folder(harness, viewport)
            models(harness, viewport)
            scene(harness, viewport)
    print(f'22 initial visits and 8 first uses passed in {monotonic()-start:.3f}s')
