"""Build an isolated Astro page and exercise real React ownership in Chromium."""
import os
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parents[1]
PAGE = """<div id="root"></div>
<script>
  import { createElement } from 'react';
  import { mountReact } from '../../../src/rhea/foundation/mount';
  import { LegacyMount } from '../../../src/rhea/foundation/LegacyMount';

  const container = document.getElementById('root');
  const initializer = name => element => {
    const listener = () => document.title += name;
    window.addEventListener('ping', listener);
    element.append(name);
    return () => {
      document.body.dataset.disposed = (document.body.dataset.disposed || '') + name;
      window.removeEventListener('ping', listener);
    };
  };
  const view = mount => createElement(LegacyMount, { mount });
  const first = mountReact(container, view(initializer('A')));
  try {
    mountReact(container, null);
  } catch (error) {
    document.body.dataset.duplicate = error.message;
  }
  window.update = () => first.render(view(initializer('B')));
  window.replace = () => {
    first.unmount();
    mountReact(container, 'replacement');
    first.unmount();
    try {
      first.render(null);
    } catch (error) {
      document.body.dataset.stale = error.message;
    }
  };
</script>"""


def check():
    with TemporaryDirectory(dir=WEB) as folder, sync_playwright() as pw:
        root = Path(folder)
        pages = root / 'src/pages'
        pages.mkdir(parents=True)
        (pages / 'index.astro').write_text(PAGE)
        run([WEB / 'node_modules/.bin/astro', 'build'], cwd=root, check=True,
            env={**os.environ, 'ASTRO_TELEMETRY_DISABLED': '1'})
        dist = root / 'dist'
        browser = pw.chromium.launch(executable_path=os.getenv('RHEA_BROWSER_PATH') or None)
        page = browser.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('console', lambda message: errors.append(message.text) if message.type == 'error' else None)

        def serve(route):
            url = urlsplit(route.request.url)
            path = (dist / (url.path.lstrip('/') or 'index.html')).resolve()
            if url.netloc != '127.0.0.1' or not path.is_relative_to(dist) or not path.is_file():
                errors.append(route.request.url)
                return route.abort()
            route.fulfill(path=path)

        page.route('**/*', serve)
        page.goto('http://127.0.0.1/')
        for action, label, disposed, title in [
            ('', 'A', '', 'A'), ('update()', 'B', 'A', 'AB'), ('replace()', 'replacement', 'AB', 'AB')
        ]:
            if action:
                page.evaluate(action)
            page.wait_for_function("label => document.querySelector('#root').textContent === label", arg=label)
            page.evaluate("window.dispatchEvent(new Event('ping'))")
            assert page.title() == title
            assert (page.locator('body').get_attribute('data-disposed') or '') == disposed
        assert page.locator('body').get_attribute('data-duplicate') == 'React root already mounted'
        assert page.locator('body').get_attribute('data-stale') == 'React root already disposed'
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    check()
