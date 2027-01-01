"""Run from apps/web after build. --noise writes candidates only. Default verifies the stage."""
import argparse
import base64
from datetime import timedelta
from hashlib import sha256
import json
import os
import subprocess
from importlib.metadata import version
from pathlib import Path
from runpy import run_path
from types import SimpleNamespace
import struct
from time import monotonic

from playwright.sync_api import expect, sync_playwright
from support.rhea_harness import Harness, CLOCK, VIEWPORTS
from support.ui_helpers import prepare_capture, offline_listing, visible_text
from support.screenshot_contract import compare_routes, reviewed_variants, measure_frames

HERE = Path(__file__).resolve().parent
GOLD = HERE / 'support/golden'


def smoke(name):
    return SimpleNamespace(**run_path(str(HERE / f'ui-{name}-smoke.py')))


drive, mega, acervo, catalog, flows, iris, routes = map(
    smoke, 'states mega acervo catalog flows iris routes'.split())
WORK = ('/olympus', '/olympus/arquivos')
MOBILE = ('/olympus/gdrive', '/olympus/iris/acervo')
MATRIX = {
    **{path: 'initial empty loading error offline long' for path in WORK},
    **{path: 'disconnected empty loading error long' for path in MOBILE},
    '/olympus/mega': 'initial invalid folder empty-search',
    '/olympus/acervo': 'published denied empty',
    '/olympus/image-catalog': 'unavailable listing breadcrumb-current',
    '/olympus/library': 'disconnected catalog-L1 approval waiting',
    '/olympus/iris': 'initial long error offline-I1',
    '/': 'initial',
    '/olympus/rhea': 'initial',
}


def cases():
    for vp in VIEWPORTS:
        for path, states in MATRIX.items():
            for state in states.split():
                yield vp, path, state, 'floresta'
            if path in WORK + MOBILE:
                for tone in (('terra', 'marfim') if path in WORK else ('marfim',)):
                    yield vp, path, states.split()[0], tone
        if vp == 'desktop':
            for mode in ('serious', 'contrast', 'no-preference'):
                yield vp, '/olympus', mode, 'floresta'


def fixture(path, state, demo):
    if path in WORK + MOBILE:
        case = 'disconnected' if state in ('initial', 'serious', 'contrast', 'no-preference') else state
        return (drive.Drive if path in WORK else drive.MobileDrive)(case)
    if path == '/olympus/acervo':
        return acervo.Collection(demo, dict(published='catalog', denied=403, empty='empty')[state])
    if path == '/olympus/image-catalog':
        return catalog.Catalog(state == 'unavailable')
    if path == '/olympus/iris':
        return iris.Iris({'long': 'held', 'offline-I1': 'offline'}.get(state, state))
    if path == '/olympus/library':
        if state in ('approval', 'waiting'):
            return flows.Rebuild()
        api = flows.Library('disconnected' if state == 'disconnected' else 'connected')
        if state == 'catalog-L1':
            api.messages = [dict(id=i, caption=f'Series: {name} | E01', copyPolicy='unknown')
                            for i, name in enumerate(['Kite', 'Boreal'], 101)]
        return api


def explorer(s, path, state):
    p, api = s.page, s.api
    small = path in MOBILE
    if api.case == 'disconnected':
        (drive.explorer if small else drive.workspace)(s, api)
        return '#gd-connect' if small else '#drive-status'
    if path == MOBILE[1]:
        drive.open_collection(p)
    prefix = '#gd-' if small else '#explorer-'
    files, status, refresh = (p.locator(prefix+x) for x in ('files', 'status', 'refresh'))
    visible_text(files, 'Esta pasta está vazia.')
    expect(refresh).to_be_enabled()
    if not small:
        visible_text(status, 'Nenhum item encontrado nesta pasta.')
    if state == 'empty':
        return prefix+'files'
    api.mode = 'loading' if state == 'long' else state
    if state == 'offline':
        offline_listing(s, api.endpoint, refresh.click)
        visible_text(status, 'Não foi possível alcançar')
    else:
        refresh.click()
        if state == 'error':
            visible_text(status, drive.ERROR)
        else:
            visible_text(status, 'Carregando' if small else 'Consultando')
            if state == 'long':
                api.pending.release()
                visible_text(files, drive.NAMES[0])
                return prefix+'files'
    return prefix+'status'


def library(s, state):
    p = s.page
    url = '/olympus/library/' + ('#K' if state == 'catalog-L1' else '')
    # Do not call response() from a synchronous Playwright event predicate.
    check = s.harness.base + routes.API + '/telegram-mtproto?op=rebuildcheckstatus'
    with routes.library_observer(s):
        with p.expect_event('requestfinished', predicate=lambda r: r.url == check):
            response = p.goto(s.harness.base + url)
        assert response.status == 200 and p.url == s.harness.base + url
        p.wait_for_load_state('networkidle')
    status = '#mtproto-status'
    visible_text(p.locator(status), 'Conecte a conta de teste' if state == 'disconnected'
                 else 'Conta do Telegram conectada')
    if state == 'disconnected':
        return status
    if state in ('approval', 'waiting'):
        api = s.api
        p.get_by_role('button', name='Continuar para os tópicos').click()
        p.locator('#forum-organize').click()
        p.get_by_role('button', name='Organizar letra K').click()
        button = p.get_by_role('button', name='Autorizar escrita', exact=True)
        expect(button).to_be_enabled(timeout=12000)
        visible_text(p.locator('#enrich-op-state'), 'Pronta para autorizar')
        assert api.plan and not api.approvals
        if state == 'approval':
            return '#enrich-op-state'
        p.clock.pause_at(CLOCK + timedelta(seconds=10))
        api.authorizing = True
        button.click()
        visible_text(p.locator('#enrich-progress-local-text'), '2 de 3 verificadas')
        p.clock.run_for(2500)
        expect(p.locator('#enrich-publish-wait')).to_be_visible()
        assert api.approvals == api.polls == 1
        return '#enrich-publish-wait'
    assert state == 'catalog-L1'
    p.locator('#mtproto-inventory').click()
    expect(p.locator('#series-count')).to_have_text('2')
    p.locator('#library-flow-tools').click()
    for name in ('Kite', 'Boreal'):
        visible_text(p.locator('#catalog-items'), name)
    expect(p.locator('#catalogo [data-letter="K"]')).to_have_attribute('aria-pressed', 'false')
    return '#catalog-items'


def enter(s, path, state):
    p, api = s.page, s.api
    if path == '/olympus/library':
        return library(s, state)
    if path == '/olympus/iris':
        iris.open_iris(s)
        if state == 'initial':
            return '#iris-url'
        p.locator('#iris-url').fill(iris.URL)
        scan = p.locator('#iris-scan')
        status = p.locator('#iris-status')
        if state == 'offline-I1':
            offline_listing(s, 'iris', scan.click)
            visible_text(status, 'Failed to fetch')
        else:
            scan.click()
            if state == 'long':
                visible_text(status, 'Consultando')
                api.held.release()
                visible_text(status, '1 mídia encontrada.')
                iris.open_gallery(p, 1)
                expect(p.locator('#iris-grid .iris-file')).to_have_attribute('title', iris.LONG)
                return '#iris-grid .iris-file'
            visible_text(status, iris.ERROR)
        return '#iris-status'
    response = p.goto(s.harness.base + path.rstrip('/') + '/')
    assert response.status == 200
    if path in WORK + MOBILE:
        return explorer(s, path, state)
    if path == '/olympus/mega':
        field = p.locator('#mega-link')
        expect(field).to_be_enabled()
        assert not mega.sdk_loaded(s)
        if state == 'initial':
            return '#mega-link'
        field.fill(mega.LINK.replace('mega.nz', 'example.test') if state == 'invalid' else mega.LINK)
        p.locator('#mega-load').click()
        status = p.locator('#mega-status')
        if state == 'invalid':
            visible_text(status, 'Use o link completo')
        else:
            visible_text(p.locator('#mega-files button'), 'Mídia')
            assert mega.sdk_loaded(s)
            if state == 'folder':
                return '#mega-files'
            p.locator('#mega-search').fill('ausente')
            visible_text(status, 'Nenhum item encontrado.')
        return '#mega-status'
    if path == '/olympus/acervo':
        if state == 'published':
            expect(p.get_by_role('button', name='Amber Observatory', exact=True)).to_be_visible()
            return '[data-published-collection]'
        visible_text(p.locator(acervo.STATUS), acervo.MESSAGES[api.mode])
        return acervo.STATUS
    if path == '/olympus/image-catalog':
        prefix = catalog.PREFIX
        status = p.locator(prefix+'status')
        if state == 'unavailable':
            visible_text(status, 'Catálogo indisponível')
            return prefix+'status'
        visible_text(status, 'Abrindo a pasta')
        api.held.release()
        visible_text(p.locator(prefix+'grid'), catalog.FILE)
        for img in p.locator(prefix+'grid img').all():
            img.scroll_into_view_if_needed()
            expect(img).to_have_js_property('naturalWidth', 8)
        if state == 'listing':
            return prefix+'grid'
        p.locator(prefix+'folders button').click()
        current = prefix+'breadcrumbs [aria-current=location]'
        visible_text(p.locator(current), catalog.FOLDER)
        return current
    return 'body'


def freeze_motion_marks(page):
    """Freeze only the screenshot's decorative layers, not the motion preference."""
    page.evaluate("""async () => {
        // The page clock is already paused. Its randomly scheduled backdrop can
        // still have different positions, opacity and visible marks at entry.
        // Capture one representative, fixed composition with all other marks off.
        for (const [index, mark] of [...document.querySelectorAll('.brand-backdrop .backdrop-mark')].entries()) {
            mark.style.setProperty('--bx', '70%')
            mark.style.setProperty('--by', '60%')
            mark.style.setProperty('--bs', '40vmin')
            mark.style.setProperty('--bo', '.2')
            mark.style.setProperty('--bf', '0ms')
            mark.classList.toggle('on', index === 0)
        }

        // SVG images run on separate timelines: pausing JS/CSS of the host page
        // does not pause their own CSS. MotionMark exposes the intended still
        // artwork as a picture source. Select it for capture only, retaining
        // layout, dimensions, alternative text and the no-preference media query.
        const pictures = [...document.querySelectorAll('picture')].filter(picture =>
            picture.querySelector('img[src$="-animated.svg"]'))
        for (const picture of pictures) {
            const source = picture.querySelector('source[media="(prefers-reduced-motion: reduce)"]')
            if (!source?.srcset) throw new Error('MotionMark is missing its static artwork')
            source.media = 'all'
        }
    }""")
    # A separate browser task lets picture selection settle before decoding.
    page.evaluate("""async () => {
        const pictures = [...document.querySelectorAll('picture')].filter(picture =>
            picture.querySelector('img[src$="-animated.svg"]'))
        await Promise.all(pictures.map(async picture => {
            const source = picture.querySelector('source[media="all"]')
            const image = picture.querySelector('img')
            await image.decode()
            if (image.currentSrc !== new URL(source.srcset, document.baseURI).href)
                throw new Error('MotionMark did not select the static artwork')
        }))
    }""")


def capture(h, demo, vp, path, state, tone, name, out):
    api = fixture(path, state, demo)
    mocks = {mega.ENDPOINT+'?': mega.Gateway()} if path == '/olympus/mega' else {}
    motion = 'no-preference' if state == 'no-preference' else 'reduce'
    with h.scenario(name, vp, api=api, mocks=mocks, reduced_motion=motion) as s:
        p = s.page
        p.set_default_timeout(6000)
        if tone != 'floresta':
            p.add_init_script(f"localStorage.setItem('rhea.appearance.v2', JSON.stringify({{tone:'{tone}'}}))")
        if state == 'no-preference':
            # Seed page-owned randomness before navigation, then keep a fixed
            # fake-clock sample. Real app behavior is unchanged outside this context.
            p.add_init_script("""(() => {
                let seed = 0x1a2b3c4d
                Math.random = () => {
                    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
                    return seed / 4294967296
                }
            })()""")
            p.clock.pause_at(CLOCK + timedelta(seconds=1))
            assert p.evaluate("matchMedia('(prefers-reduced-motion: no-preference)').matches")
        if state == 'contrast':
            p.emulate_media(contrast='more')
        selector = enter(s, path, state)
        if tone != 'floresta':
            expect(p.locator('html')).to_have_attribute('data-tone', tone)
        if state == 'serious':
            # Host styling probe only. The standalone settings script forces autoral.
            p.evaluate("document.documentElement.dataset.mode='serio'")
        if path == '/olympus/gdrive' and vp == 'desktop':
            p.evaluate("""() => {
                const css = new CSSStyleSheet()
                css.replaceSync('[data-view="shared"] .gd-dot{will-change:transform}')
                document.adoptedStyleSheets = [...document.adoptedStyleSheets, css]
            }""")
        if state == "approval" and vp == "desktop":
            p.evaluate("""() => {
                const css = new CSSStyleSheet()
                css.replaceSync("#library-flow .library-flow-num{will-change:transform}")
                document.adoptedStyleSheets = [...document.adoptedStyleSheets, css]
            }""")
        if state == "no-preference":
            p.clock.run_for(900)
            freeze_motion_marks(p)
        prepare_capture(p, selector, paused=state == "no-preference")
        # The desktop long Iris state has a newly scrolled transfer layer. Chromium
        # can return a partially painted first tile; consume one fixed compositor
        # frame before collecting the same five strict measurements. Never retry
        # based on a digest or approve this warm-up frame.
        warmup = (out / (name + '.warmup.png')
                  if path == '/olympus/iris' and vp == 'desktop' and state == 'long' else None)
        shots = measure_frames(p.screenshot, warmup)
        (out/(name+'.png')).write_bytes(shots[0])
        if state == 'loading':
            api.pending.release()
            visible_text(p.locator('#gd-files' if path in MOBILE else '#explorer-files'), drive.NAMES[0])
        s.assert_clean()
        if len(set(shots)) != 1:
            for i, data in enumerate(shots):
                (out/f'{name}.{i}.png').write_bytes(data)
            raise AssertionError(f'Unstable frames: {name}')
        width, height = struct.unpack('>II', shots[0][16:24])
        return dict(url=p.url.removeprefix(h.base), title=p.title(), region=selector,
                    width=width, height=height, sha256=sha256(shots[0]).hexdigest())


PROMOTIONS = {
    'desktop Drive [data-view="shared"] .gd-dot':
        'will-change:transform isolates the green status dot from raster rounding jitter.',
    'desktop Library approval #library-flow .library-flow-num':
        'will-change:transform stabilizes step digit rasterization across compositor frames.',
}


def environment(browser):
    # Read the launched executable, including Playwright's default headless shell.
    session = browser.new_browser_cdp_session()
    try:
        binary = Path(session.send('Browser.getBrowserCommandLine')['arguments'][0])
    finally:
        session.detach()
    fonts = subprocess.check_output(['fc-list']).splitlines(keepends=True)
    if not fonts:
        raise SystemExit('Empty fc-list. Install the reference fonts before verification.')
    return dict(playwright=version('playwright'), chromium=browser.version,
                binarySha256=sha256(binary.read_bytes()).hexdigest(),
                fontsSha256=sha256(b''.join(sorted(fonts))).hexdigest())


def write_diffs(browser, changed, rows, expected, out, expected_dir):
    # Decode locally in Chromium. The diff is absolute RGB distance, no tolerance.
    diff = out/'diff'
    diff.mkdir(exist_ok=True)
    page = browser.new_page()
    try:
        for name in changed:
            if name not in rows or name not in expected or 'sha256' not in rows[name]:
                continue
            digest = expected[name]['sha256']
            original = (expected_dir / (digest + '.png')).read_bytes()
            if sha256(original).hexdigest() != digest:
                raise SystemExit(f'Invalid expected PNG for {name}')
            observed = (out / (name + '.png')).read_bytes()
            (diff / (name + '.expected.png')).write_bytes(original)
            (diff / (name + '.observed.png')).write_bytes(observed)
            result = page.evaluate("""async images => {
                const [a, b] = await Promise.all(images.map(async data => {
                    const image = new Image();
                    image.src = 'data:image/png;base64,' + data;
                    await image.decode();
                    return image;
                }));
                const surface = document.createElement('canvas');
                const w = surface.width = Math.max(a.width, b.width);
                const h = surface.height = Math.max(a.height, b.height);
                const ctx = surface.getContext('2d', {willReadFrequently: true});
                function pixels(image) {
                    ctx.clearRect(0, 0, w, h);
                    ctx.drawImage(image, 0, 0);
                    return ctx.getImageData(0, 0, w, h);
                }
                const left = pixels(a), right = pixels(b);
                for (let i = 0; i < left.data.length; i += 4) {
                    for (let j = i; j < i + 3; j++)
                        left.data[j] = Math.abs(left.data[j] - right.data[j]);
                    left.data[i+3] = 255;
                }
                ctx.putImageData(left, 0, 0);
                return surface.toDataURL().split(',')[1];
            }""", [base64.b64encode(data).decode() for data in (original, observed)])
            (diff / (name + '.diff.png')).write_bytes(base64.b64decode(result))
    finally:
        page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--noise', action='store_true')
    parser.add_argument('--out', type=Path, default=Path('test-results/screenshots'))
    parser.add_argument('--reference', type=Path, default=GOLD/'screenshots.json')
    parser.add_argument('--expected-dir', type=Path, help='Reference PNGs named <sha256>.png')
    parser.add_argument('--filter', default='', help='Diagnostic subset, --noise only')
    args = parser.parse_args()
    update = os.environ.get('RHEA_UPDATE_SCREENSHOTS') == '1'
    if update and (args.noise or args.filter or args.reference != GOLD/'screenshots.json'):
        parser.error('Only a complete canonical run may update screenshots.json')
    if args.filter and not args.noise:
        parser.error('Partial verification is not supported')
    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    report = out/'routes.json'
    status_path = out/'status.json'
    outputs = (report, status_path)
    if (any(path.resolve() == args.reference.resolve() for path in outputs)
            or GOLD in out.resolve().parents or out.resolve() == GOLD):
        parser.error('Keep generated evidence separate from references')
    report.unlink(missing_ok=True)
    # Machine-readable progress for every outcome. It never stands in for routes.json.
    status_path.unlink(missing_ok=True)
    status = dict(phase='launch', outcome='failed', error=None, environment=None,
                  expected=None, observed=None, captured=[], changed=[], accepted_raster_variants={})
    start = monotonic()
    rows = {}
    try:
        _run(args, update, out, report, status, rows, start)
    except BaseException as error:
        status['error'] = f'{type(error).__name__}: {error}'
        raise
    finally:
        status['captured'] = sorted(rows)
        status['seconds'] = round(monotonic() - start, 3)
        status_path.write_text(json.dumps(status, ensure_ascii=False, indent=2, sort_keys=True) + '\n')


def _run(args, update, out, report, status, rows, start):
    flags = ['--enable-automation', '--disable-gpu', '--num-raster-threads=1', '--disable-partial-raster',
             '--run-all-compositor-stages-before-draw']
    with acervo.demo() as demo, sync_playwright() as pw, Harness(pw, launch_args=flags) as h:
        status['phase'] = 'environment'
        current = environment(h.browser)
        status['environment'] = current
        if not update and not args.noise:
            reference = json.loads(args.reference.read_text())
            status['expected'] = reference.get('environment')
            status['observed'] = current
            if reference.get('environment') != current:
                raise SystemExit(f"Screenshot environment mismatch. Expected {reference.get('environment')}, "
                                 f"observed {current}. Use the pinned Playwright browser and reference fonts.")
            if reference.get('promotions') != PROMOTIONS:
                raise SystemExit('Screenshot promotion notes differ from the reference')
            reviewed_variants(reference)
        status['phase'] = 'self-check'
        routes.harness_self_check(h)
        status['phase'] = 'capture'
        for vp in VIEWPORTS:
            with h.scenario('cloud redirect '+vp, vp) as s:
                s.page.goto(h.base+'/olympus/cloud?q=synthetic#y')
                s.page.wait_for_url(h.base+'/olympus/acervo/?q=synthetic#y', timeout=6000)
                s.assert_clean()
                rows['cloud-'+vp] = dict(url=s.page.url.removeprefix(h.base), title=s.page.title())
        for vp, path, state, tone in cases():
            width = VIEWPORTS[vp]['viewport']['width']
            slug = path.strip('/').replace('/', '-') or 'root'
            name = f'{slug}--{state}--{width}--{tone}'
            if args.filter not in name:
                continue
            print(name, flush=True)
            rows[name] = capture(h, demo, vp, path, state, tone, name, out)
        if args.filter:
            assert len(rows) > 2, 'No matching state'
        else:
            assert len(rows) == 101
        status['phase'] = 'report'
        manifest = dict(environment=current, promotions=PROMOTIONS, routes=rows)
        encoded = json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + '\n'
        report.write_text(encoded)
        print(f'{len(rows)-2} x 5 PNGs, 2 redirects, {monotonic()-start:.3f}s')
        if update:
            args.reference.write_text(encoded)
            status.update(phase='done', outcome='updated')
        elif not args.noise:
            status['phase'] = 'compare'
            expected = reference['routes']
            changed, used = compare_routes(reference, manifest)
            status['changed'] = changed
            status['accepted_raster_variants'] = used
            if used:
                print('Reviewed exact raster variants:', json.dumps(used, sort_keys=True))
            if changed:
                if args.expected_dir:
                    write_diffs(h.browser, changed, rows, expected, out, args.expected_dir)
                raise SystemExit(f'Visual/route mismatch: {changed}')
            status.update(phase='done', outcome='passed')
        else:
            status.update(phase='done', outcome='noise')


if __name__ == '__main__':
    main()
