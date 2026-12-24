"""Shared browser harness for the stage 1 UI safety net.

Serves the built interface (apps/web/dist) on 127.0.0.1, answers the host API with synthetic
fixtures, blocks every other network destination and records console errors, page errors,
Content Security Policy violations and requests. Each scenario runs in a fresh browser
context, so no storage survives from one scenario to the next.

Environment:
  RHEA_DIST          explicit build directory (default apps/web/dist).
  RHEA_BROWSER_PATH  optional Chromium executable (same variable as the existing smokes).
  RHEA_HARNESS_LOG   optional path; when set, every scenario appends its request log as JSON lines.
"""

from __future__ import annotations

import functools
import json
import os
import re
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

WEB = Path(__file__).resolve().parents[2]
DIST = Path(os.environ.get('RHEA_DIST') or WEB / 'dist').resolve()
FIXTURES = Path(__file__).resolve().parent / 'fixtures'

_host = (WEB / 'src' / 'rhea' / 'host.mjs').read_text()
API = re.search(r"api: '([^']+)'", _host).group(1)
HEADER = re.search(r"header: '([^']+)'", _host).group(1).lower()
STORAGE = re.search(r"storage: '([^']+)'", _host).group(1)

IRIS_OWNER = 'synthetic-actor'


def iris_storage(suffix, owner=IRIS_OWNER):
    return f'{STORAGE}-iris-{suffix}:{owner}'


VIEWPORTS = {
    'mobile': dict(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2),
    'desktop': dict(viewport={'width': 1200, 'height': 900}, is_mobile=False, has_touch=False, device_scale_factor=1),
}
LOCALE = 'pt-BR'
TIMEZONE = 'America/Campo_Grande'
# A fixed instant keeps dates, relative times and expiry checks identical between runs.
CLOCK = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)

# External destinations the interface is allowed to reach, each answered locally and never contacted.
MEGA_API = 'https://g.api.mega.co.nz/'
MEDIAPIPE_MODEL = 'https://storage.googleapis.com/mediapipe-models/'

# Collects securitypolicyviolation events. Init scripts are injected by the browser, not by the page,
# so the page's own policy does not block this listener.
_INIT = """
window.__rheaHarness = { csp: [] };
addEventListener('securitypolicyviolation', event => {
  const report = { directive: event.effectiveDirective, blocked: event.blockedURI,
    source: event.sourceFile, line: event.lineNumber, sample: event.sample, page: location.pathname };
  window.__rheaHarness.csp.push(report);
  window.reportRheaCsp(report);
}, true);
"""


class _QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


def fixture(name: str):
    return json.loads((FIXTURES / name).read_text())


class Harness:
    """Owns the static server and the browser. Use as a context manager."""

    def __init__(self, playwright, dist: Path = DIST, *, launch_args=None):
        if not (dist / 'olympus' / 'index.html').exists():
            raise SystemExit(f'{dist} has no build output: run `npm run build` in apps/web first.')
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(_QuietHandler, directory=str(dist)))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f'http://127.0.0.1:{self.server.server_port}'
        # Page requests are independently checked by Scenario._route. Suppress
        # browser services too and prevent background names from resolving.
        args = ['--disable-background-networking', '--disable-component-update',
                '--disable-sync', '--disable-domain-reliability', '--no-first-run',
                '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
                *(launch_args or [])]
        self.browser = playwright.chromium.launch(args=args, executable_path=os.environ.get('RHEA_BROWSER_PATH') or None)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.browser.close()
        self.server.shutdown()
        self.server.server_close()

    @contextmanager
    def scenario(self, name: str, viewport: str = 'mobile', reduced_motion: str = 'reduce', api=None, mocks=None, expected_failures=()):
        """Yield a Scenario with a fresh context and page.

        api: callable(action, route, request) -> bool that may answer a host API call first; falls back to
             the default fixtures. Return 'unhandled' to reject a call without fallback.
        expected_failures: one (URL regex, exact browser error) per anticipated failed request.
        mocks: dict of URL prefix -> callable(route) for allowed external hosts.
        """
        context = self.browser.new_context(locale=LOCALE, timezone_id=TIMEZONE, reduced_motion=reduced_motion,
                                           color_scheme='dark', **VIEWPORTS[viewport])
        scenario = Scenario(self, name, viewport, context, api, mocks or {})
        scenario.expected_failures.extend(expected_failures)
        try:
            yield scenario
        finally:
            scenario.write_log()
            context.close()


class Scenario:
    def __init__(self, harness: Harness, name, viewport, context, api, mocks):
        self.harness, self.name, self.viewport, self.context = harness, name, viewport, context
        self.api, self.mocks = api, mocks
        self.console_errors, self.page_errors, self.requests = [], [], []
        self.unexpected, self.unhandled_api, self.static_errors = [], [], []
        self.csp, self.failed, self.expected_failures, self.unexpected_failures = [], [], [], []
        context.expose_binding('reportRheaCsp', lambda source, report: self.csp.append(report))
        context.on('requestfailed', self._failed)
        context.add_init_script(_INIT)
        context.route('**/*', self._route)
        self.page = context.new_page()
        self.page.clock.install(time=CLOCK)
        self.page.on('console', self._console)
        self.page.on('response', self._response)
        self.page.on('pageerror', lambda error: self.page_errors.append(str(error)))

    # Network ---------------------------------------------------------------------------------
    def _route(self, route):
        request = route.request
        url = request.url
        self.requests.append({'method': request.method, 'url': url.replace(self.harness.base, ''),
                              'type': request.resource_type})
        if url.startswith(self.harness.base + '/'):
            path = urlsplit(url).path
            if path.startswith(API + '/') or path == API:
                return self._api(route, request, path[len(API):].strip('/'))
            return route.continue_()
        for prefix, handler in self.mocks.items():
            if url.startswith(prefix):
                return handler(route)
        self.unexpected.append(url)
        return route.abort('blockedbyclient')

    def _api(self, route, request, action):
        result = self.api and self.api(action, route, request)
        if result and result != 'unhandled':
            return None
        answer = None if result == 'unhandled' else default_api(action, request)
        if answer is None:
            self.unhandled_api.append(f'{request.method} {action}')
            return route.fulfill(status=404, json={'code': 'synthetic_unhandled'})
        status, body = answer
        return route.fulfill(status=status, json=body)

    # Diagnostics -----------------------------------------------------------------------------
    def _console(self, message):
        # Chromium reports every non-2xx response as a console error. Those are judged in _response instead:
        # a synthetic API answer may be a deliberate 4xx or 5xx, a static file never is.
        if message.type == 'error' and not message.text.startswith('Failed to load resource:'):
            self.console_errors.append(message.text)

    def _response(self, response):
        url = response.url
        if not url.startswith(self.harness.base + '/') or response.status < 400:
            return
        path = urlsplit(url).path
        if not (path.startswith(API + '/') or path == API):
            self.static_errors.append(f'{response.status} {path}')

    def _failed(self, request):
        failure = (request.url, request.failure)
        self.failed.append(failure)
        for index, (pattern, error) in enumerate(self.expected_failures):
            if re.fullmatch(pattern, request.url) and request.failure == error:
                self.expected_failures.pop(index)
                return
        self.unexpected_failures.append(failure)

    def csp_violations(self):
        return list(self.csp)

    def problems(self):
        """Everything that should fail a scenario that expects a clean page."""
        found = {}
        csp = self.csp_violations()
        for key, value in (('console', self.console_errors), ('pageerror', self.page_errors), ('csp', csp),
                           ('unexpected_request', self.unexpected), ('unhandled_api', self.unhandled_api),
                           ('requestfailed', self.unexpected_failures),
                           ('missing_failure', [str(item) for item in self.expected_failures]),
                           ('static_error', self.static_errors)):
            if value:
                found[key] = value
        return found

    def assert_clean(self):
        found = self.problems()
        assert not found, f'{self.name} [{self.viewport}]: ' + json.dumps(found, ensure_ascii=False, indent=2)

    def write_log(self):
        target = os.environ.get('RHEA_HARNESS_LOG')
        if target:
            with open(target, 'a') as log:
                log.write(json.dumps({'scenario': self.name, 'viewport': self.viewport, 'requests': self.requests,
                                      'failed': self.failed, 'problems': self.problems()}, ensure_ascii=False) + '\n')


def default_api(action: str, request):
    """Synthetic answers for host API calls made on page load. None means the call is not modelled.

    Keys in fixtures/api-default.json are tried from the most to the least specific:
    "GET action?query", "GET action", "action".
    """
    table = fixture('api-default.json')
    query = urlsplit(request.url).query
    keys = ([f'{request.method} {action}?{query}'] if query else []) + [f'{request.method} {action}', action]
    entry = next((table[key] for key in keys if key in table), None)
    if entry is None:
        return None
    return entry.get('status', 200), entry.get('body')
