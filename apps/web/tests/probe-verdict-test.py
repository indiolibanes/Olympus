"""Offline tests for tests/support/probe_verdict.py. Run from apps/web; no browser, no build."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from support import probe_verdict as pv  # noqa: E402

REFERENCE = Path(__file__).resolve().parent / 'support/golden/screenshots.json'
ROUTES = json.loads(REFERENCE.read_text())['routes']
PRE = dict(ci='success', test='success', build='success', typecheck='success', suites='success', mutate='success')
CSS = '_astro/_..C9m0gOxd.css'
CHUNK = '_astro/image-catalog-embedding.CTIkosbG.js'
# Messages as printed by runs 49309941400, 49311793663 and 49314813811.
CHUNK_LOG = 'AssertionError [ERR_ASSERTION]: Chunk inventory mismatch: assets: /{}\n'
EAGER_LOG = f'AssertionError [ERR_ASSERTION]: /rhea/iris/ eager /{CHUNK}\n'
LAZY_LOG = "AssertionError: ('initial /rhea/iris', 'image-catalog-embedding', 1, ())\n"


TEMPORARY = []


def tearDownModule():
    for tmp in TEMPORARY:
        tmp.cleanup()


class Run:
    """A synthetic test-results directory."""

    def __init__(self, probe, changed):
        self.tmp = tempfile.TemporaryDirectory()
        TEMPORARY.append(self.tmp)
        self.dir = Path(self.tmp.name)
        self.probe = probe
        (self.dir / 'screenshots/diff').mkdir(parents=True)
        self.record = self.dir / 'probe-build.json'
        self.record.write_text(json.dumps(dict(probe=probe, changed=[changed])))

    def log(self, name, text):
        (self.dir / name).write_text(text)

    def status(self, phase='compare', outcome='failed', changed=()):
        (self.dir / 'screenshots/status.json').write_text(json.dumps(
            dict(phase=phase, outcome=outcome, changed=sorted(changed), error=None)))

    def routes(self, rows):
        (self.dir / 'screenshots/routes.json').write_text(json.dumps(dict(routes=rows)))

    def judge(self, **checks):
        return pv.judge(self.probe, dict(PRE, **checks), self.dir, REFERENCE, self.record)


def disconnected():
    return [k for k in ROUTES if k.startswith('rhea-library--disconnected--')]


def library():
    return [k for k in ROUTES if k.startswith('rhea-library--')]


def css_detected():
    run = Run('css', CSS)
    run.log('chunks.log', CHUNK_LOG.format(CSS))
    run.log('lazy.log', 'ok\n')
    run.status(changed=disconnected())
    for key in disconnected():
        for role in ('expected', 'observed', 'diff'):
            (run.dir / f'screenshots/diff/{key}.{role}.png').write_bytes(b'\x89PNG')
    return run


def title_detected():
    run = Run('title', 'rhea/library/index.html')
    run.log('chunks.log', 'verified\n')
    run.log('lazy.log', 'ok\n')
    run.status(changed=library())
    rows = dict(ROUTES)
    for key in library():
        rows[key] = dict(ROUTES[key], title=pv.TITLE_PREFIX + ROUTES[key]['title'])
    run.routes(rows)
    return run


class Retained(unittest.TestCase):
    """The four probe runs recorded in S2-R01 are detected."""

    def test_css(self):
        v = css_detected().judge(chunks='failure', lazy='success', screenshots='failure')
        self.assertEqual((v['verdict'], v['problems']), ('detected', []))

    def test_chunk(self):
        run = Run('chunk', CHUNK)
        run.log('chunks.log', CHUNK_LOG.format(CHUNK))
        v = run.judge(chunks='failure', lazy='success', screenshots='success')
        self.assertEqual((v['verdict'], v['problems']), ('detected', []))

    def test_title(self):
        v = title_detected().judge(chunks='success', lazy='success', screenshots='failure')
        self.assertEqual((v['verdict'], v['problems']), ('detected', []))

    def test_lazy(self):
        run = Run('lazy', 'rhea/iris/index.html')
        run.log('chunks.log', EAGER_LOG)
        run.log('lazy.log', LAZY_LOG)
        v = run.judge(chunks='failure', lazy='failure', screenshots='success')
        self.assertEqual((v['verdict'], v['problems']), ('detected', []))


class NotDetected(unittest.TestCase):

    def test_clean_escape_is_not_success(self):
        run = Run('chunk', CHUNK)
        run.log('chunks.log', 'verified\n')
        v = run.judge(chunks='success', lazy='success', screenshots='success')
        self.assertEqual(v['verdict'], 'escaped')
        self.assertEqual(pv.main(['judge', '--probe', 'chunk', '--results', str(run.dir), '--reference',
                                  str(REFERENCE), '--record', str(run.record), '--outcome', 'chunks=success',
                                  '--outcome', 'lazy=success', '--outcome', 'screenshots=success']), 1)

    def test_unrelated_precondition_failure(self):
        run = Run('chunk', CHUNK)
        run.log('chunks.log', CHUNK_LOG.format(CHUNK))
        v = pv.judge('chunk', dict(PRE, test='failure', chunks='failure', lazy='success', screenshots='success'),
                     run.dir, REFERENCE, run.record)
        self.assertEqual(v['verdict'], 'inconclusive')
        self.assertIn('preconditions', v['problems'][0])

    def test_unrelated_extra_failure(self):
        run = Run('chunk', CHUNK)
        run.log('chunks.log', CHUNK_LOG.format(CHUNK))
        run.status(phase='capture', changed=())
        v = run.judge(chunks='failure', lazy='success', screenshots='failure')
        self.assertEqual(v['verdict'], 'inconclusive')

    def test_wrong_reason(self):
        run = Run('chunk', CHUNK)
        run.log('chunks.log', CHUNK_LOG.format('_astro/other.js'))
        self.assertEqual(run.judge(chunks='failure', lazy='success', screenshots='success')['verdict'],
                         'inconclusive')

    def test_partial_detection(self):
        run = Run('lazy', 'rhea/iris/index.html')
        run.log('chunks.log', EAGER_LOG)
        run.log('lazy.log', 'ok\n')
        self.assertEqual(run.judge(chunks='failure', lazy='success', screenshots='success')['verdict'],
                         'inconclusive')

    def test_missing_evidence(self):
        run = Run('lazy', 'rhea/iris/index.html')
        run.log('chunks.log', EAGER_LOG)
        v = run.judge(chunks='failure', lazy='failure', screenshots='success')
        self.assertEqual(v['verdict'], 'inconclusive')
        self.assertIn('lazy.log is missing', v['problems'])

    def test_missing_css_diff(self):
        run = css_detected()
        next((run.dir / 'screenshots/diff').glob('*.diff.png')).unlink()
        self.assertEqual(run.judge(chunks='failure', lazy='success', screenshots='failure')['verdict'],
                         'inconclusive')

    def test_title_with_image_change(self):
        run = title_detected()
        rows = json.loads((run.dir / 'screenshots/routes.json').read_text())['routes']
        key = library()[0]
        rows[key] = dict(rows[key], sha256='0' * 64)
        run.routes(rows)
        self.assertEqual(run.judge(chunks='success', lazy='success', screenshots='failure')['verdict'],
                         'inconclusive')

    def test_skipped_check_and_missing_record(self):
        run = Run('css', CSS)
        run.record.unlink()
        v = run.judge(chunks='skipped', lazy='success', screenshots='failure')
        self.assertEqual(v['verdict'], 'inconclusive')
        self.assertEqual(len(v['problems']), 2)


class Mutate(unittest.TestCase):

    def build(self, root):
        astro = root / '_astro'
        astro.mkdir(parents=True)
        (root / 'rhea/library').mkdir(parents=True)
        (root / 'rhea/iris').mkdir(parents=True)
        (astro / 'site.AAA.css').write_text('.library-flow-num{}')
        (astro / 'other.BBB.css').write_text('body{}')
        (astro / f'{pv.EMBEDDING}.CCC.js').write_text('export {}')
        (root / pv.LIBRARY).write_text('<head><title>Library</title><link href="/_astro/site.AAA.css"></head>')
        (root / pv.IRIS).write_text('<head><title>Iris</title></head>')

    def test_each_probe_changes_one_file_outside_the_workspace(self):
        expected = dict(css='_astro/site.AAA.css', chunk=f'_astro/{pv.EMBEDDING}.CCC.js',
                        title=pv.LIBRARY, lazy=pv.IRIS)
        for probe, changed in expected.items():
            with tempfile.TemporaryDirectory() as tmp:
                tmp = Path(tmp)
                self.build(tmp / 'workspace/dist')
                before = pv.tree_digest(tmp / 'workspace/dist')
                record = pv.mutate(probe, tmp / 'workspace/dist', tmp / 'probe', tmp / 'workspace')
                self.assertEqual(record['changed'], [changed])
                self.assertEqual(pv.tree_digest(tmp / 'workspace/dist'), before)
                with self.assertRaises(SystemExit):
                    pv.mutate(probe, tmp / 'workspace/dist', tmp / 'workspace/probe', tmp / 'workspace')

    def test_ambiguous_stylesheet_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            self.build(tmp / 'dist')
            (tmp / 'dist/_astro/other.BBB.css').write_text('.library-flow-num{}')
            lib = tmp / 'dist' / pv.LIBRARY
            lib.write_text(lib.read_text().replace('</head>', '<link href="/_astro/other.BBB.css"></head>'))
            with self.assertRaises(SystemExit):
                pv.mutate('css', tmp / 'dist', tmp / 'probe')

    def test_unknown_probe(self):
        with self.assertRaises(SystemExit):
            pv.mutate('none', '.', '/tmp/never')
        self.assertEqual(pv.judge('bogus', dict(PRE, chunks='success', lazy='success', screenshots='success'),
                                  Path('/nonexistent'), REFERENCE, None)['verdict'], 'inconclusive')


if __name__ == '__main__':
    unittest.main(verbosity=2)
