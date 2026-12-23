"""Contract for the rendered face and the synchronous appearance bootstrap."""

import json

from playwright.sync_api import expect

APPEARANCE_KEY = 'rhea.appearance.v2'


def check_face_lifecycle(scenario, base, entry):
    page = scenario.page
    page.add_init_script("""
        window.faceFrames = 0;
        const clearRect = CanvasRenderingContext2D.prototype.clearRect;
        CanvasRenderingContext2D.prototype.clearRect = function (...args) {
            if (this.canvas.classList.contains('rhea-lamps-canvas')) window.faceFrames++;
            return clearRect.apply(this, args);
        };
    """)
    page.goto(base + entry, wait_until='load')
    button = page.locator('#rhea-poke')
    face = button.locator('[data-rhea-lamps]')
    # Olympus owns the two navigation marks; RHEA is the interactive face in the greeting.
    expect(page.locator('[data-rhea-lamps]')).to_have_count(1)
    marks = page.locator('.brand .brand-mark')
    expect(marks).to_have_count(2)
    assert marks.evaluate_all("marks => marks.every(mark => new URL(mark.src).pathname === '/rhea-ui/olympus-icon.svg')")
    expect(face.locator('canvas')).to_be_visible()
    expect(face.locator('svg')).to_be_hidden()
    assert page.evaluate("""() => {
        const halos = [...document.querySelectorAll('[data-rhea-lamps] radialGradient')];
        return halos.length === 1 && new Set(halos.map(halo => halo.id)).size === 1
            && halos.every(halo => halo.closest('svg').querySelector('[fill="url(#' + halo.id + ')"]'));
    }""")
    page.evaluate("""() => {
        window.faceReactions = 0;
        document.querySelector('#rhea-poke').addEventListener('rhea:react', () => window.faceReactions++);
    }""")
    button.focus()
    button.press('Enter')
    expect(page.locator('#rhea-greeting')).to_have_text('Os assistentes acessam apenas a pasta autorizada.')
    button.press('Space')
    expect(page.locator('#rhea-greeting')).to_have_text('Eu proponho; você decide.')
    assert page.evaluate('window.faceReactions') == 2

    def advance_frames(running):
        # Let the browser deliver layout/media observers first. Then count canvas
        # draws over a window of virtual time without a layout or theme change.
        page.wait_for_timeout(60)
        before = page.evaluate('window.faceFrames')
        page.clock.run_for(240)
        after = page.evaluate('window.faceFrames')
        assert (after > before) == running, (running, before, after)

    page.emulate_media(reduced_motion='no-preference')
    advance_frames(True)
    page.evaluate("document.documentElement.dataset.mode = 'serio'")
    advance_frames(False)
    page.evaluate("document.documentElement.dataset.mode = 'autoral'")
    advance_frames(True)
    page.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted: true}))")
    width = 1200 if scenario.viewport == 'mobile' else 390
    page.set_viewport_size(dict(width=width, height=page.viewport_size['height']))
    advance_frames(False)
    page.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}))")
    advance_frames(True)
    assert page.locator('.rhea-lamps:visible canvas').evaluate_all("""canvases =>
        canvases.length === 1 && canvases.every(canvas => {
            const width = canvas.getBoundingClientRect().width;
            return canvas.width === Math.round(width * Math.min(devicePixelRatio, 2));
        })""")
    expect(face.locator('canvas')).to_have_count(1)
    page.emulate_media(reduced_motion='reduce')
    advance_frames(False)
    page.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide'))")
    expect(face.locator('canvas')).to_have_count(0)
    expect(face.locator('svg')).to_be_visible()
    scenario.assert_clean()


def check_face_fallback(scenario, base, entry):
    page = scenario.page
    page.add_init_script("""
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
            if (type === '2d' && this.classList.contains('rhea-lamps-canvas')) return null;
            return getContext.call(this, type, ...args);
        };
    """)
    page.goto(base + entry, wait_until='networkidle')
    expect(page.locator('#rhea-poke svg')).to_be_visible()
    expect(page.locator('[data-rhea-lamps] canvas')).to_have_count(0)
    page.locator('#rhea-poke').press('Enter')
    expect(page.locator('#rhea-greeting')).to_have_text('Os assistentes acessam apenas a pasta autorizada.')
    scenario.assert_clean()


def check_appearance_startup(scenario, base, entry, case):
    page = scenario.page
    if case == 'saved':
        page.add_init_script(f"""
            localStorage.setItem('{APPEARANCE_KEY}', '{{"tone":"marfim","glass":"off"}}');
            localStorage.setItem('relay.appearance.v2', '{{"tone":"terra","glass":"on"}}');
        """)
    elif case == 'malformed':
        page.add_init_script(f"localStorage.setItem('{APPEARANCE_KEY}', '{{');")
    else:
        page.add_init_script("""
            Object.defineProperty(window, 'localStorage', {
                get() { throw new DOMException('Storage denied by the test', 'SecurityError'); },
            });
        """)
    page.add_init_script("""
        document.addEventListener('DOMContentLoaded', () => {
            const { tone, theme, glass } = document.documentElement.dataset;
            window.appearanceAtReady = { tone, theme, glass };
        }, { once: true });
    """)
    page.goto(base + entry, wait_until='load')
    if case == 'saved':
        expected = dict(tone='marfim', theme='light', glass='off')
    else:
        expected = dict(tone='floresta', theme='dark', glass='on')
    assert page.evaluate('window.appearanceAtReady') == expected
    if scenario.viewport == 'mobile':
        page.locator('.mobile-nav summary').click()
    tone = page.locator('[data-select-tone=terra]:visible')
    tone.click()
    expect(page.locator('html')).to_have_attribute('data-tone', 'terra')
    expect(page.locator('html')).to_have_attribute('data-theme', 'dark')
    for button in page.locator('[data-select-tone=terra]').all():
        expect(button).to_have_attribute('aria-pressed', 'true')
    if case != 'denied':
        saved = page.evaluate('key => localStorage.getItem(key)', APPEARANCE_KEY)
        assert json.loads(saved) == dict(tone='terra', glass=expected['glass'])
    scenario.assert_clean()
