"""Shared assertions for synthetic browser scenarios."""

import re

from playwright.sync_api import expect

from .rhea_harness import API


class Held:
    """Hold a single intercepted response until the page has rendered its waiting state."""

    def __init__(self):
        self.route = None

    def hold(self, route, **response):
        assert self.route is None, 'A response is already pending'
        self.route, self.response = route, response
        return True

    def release(self):
        assert self.route is not None, 'No response to release'
        route, self.route = self.route, None
        route.fulfill(**self.response)


def no_horizontal_overflow(page):
    assert page.evaluate('document.scrollingElement.scrollWidth <= document.scrollingElement.clientWidth')


def offline_listing(scenario, action, trigger):
    pattern = re.escape(scenario.harness.base + API + '/' + action) + r'(?:[?].*)?'
    error = 'net::ERR_INTERNET_DISCONNECTED'
    scenario.expected_failures.append((pattern, error))
    scenario.context.set_offline(True)
    page = scenario.page
    assert page.evaluate('!navigator.onLine')
    with page.expect_event('requestfailed', predicate=lambda r: re.fullmatch(pattern, r.url) and r.failure == error):
        trigger()


def tab_to(page, selector, key="Tab"):
    for _ in range(50):
        page.keyboard.press(key)
        if page.evaluate('selector => document.activeElement.matches(selector)', selector):
            expect(page.locator(':focus')).to_be_visible()
            return
    raise AssertionError(f'Tab did not reach {selector}')


def visible_text(locator, text):
    expect(locator).to_be_visible()
    expect(locator).to_contain_text(text)


def prepare_capture(page, selector, *, paused=False):
    """Stabilize the rendered state without changing the application or its CSP."""
    from datetime import timedelta
    from .rhea_harness import CLOCK

    page.evaluate("""async () => {
        const sheet = new CSSStyleSheet()
        sheet.replaceSync('*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important;caret-color:transparent!important}')
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
        await document.fonts.ready
    }""")
    region = page.locator(selector).first
    expect(region).to_be_visible()
    region.evaluate("el => el.scrollIntoView({block:'center', behavior:'instant'})")
    page.mouse.move(0, 0)
    if not paused:
        page.clock.pause_at(CLOCK + timedelta(seconds=30))
    page.evaluate("""async () => {
        await document.fonts.ready
        await Promise.all([...document.images].filter(i => i.currentSrc && i.loading !== 'lazy')
            .map(i => i.decode().catch(() => {})))
    }""")
    expect(region).to_be_in_viewport()
