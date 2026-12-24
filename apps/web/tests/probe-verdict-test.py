"""Offline tests for tests/support/probe_verdict.py. Run from apps/web; no browser, no build.

Every probe fixture is a complete, coherent run against a small synthetic reference with
real PNG files. Each negative case first proves that its unperturbed control is detected,
then applies one perturbation and checks the verdict, the exit code and the reason.
"""
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from support import probe_verdict as pv  # noqa: E402

PRE = ('ci', 'test', 'build', 'typecheck', 'suites', 'mutate')
CHANGED = {
    'css': '_astro/_..C9m0gOxd.css',
    'chunk': '_astro/image-catalog-embedding.CTIkosbG.js',
    'title': 'olympus/library/index.html',
    'lazy': 'olympus/iris/index.html',
}
MODULE = Path(pv.__file__).resolve()
SHA = '0123456789abcdef0123456789abcdef01234567'
# Logs shaped like the real Node and Python output of runs 49309941400, 49311793663 and
# 49314813811: source line, caret, one diagnostic, assertion diff, stack and object dump.
NODE_TAIL = """    at file:///work/apps/web/scripts/ui-chunks.mjs:75:10
    at ModuleJob.run (node:internal/modules/esm/module_job:561:25)
    at async asyncRunEntryPointWithESMLoader (node:internal/modules/run_main:101:5) {
  generatedMessage: false,
  code: 'ERR_ASSERTION',
  operator: 'deepStrictEqual'
}

Node.js v24.24.0
"""
NODE_HEAD = 'node:internal/modules/run_main:107\n    triggerUncaughtException(\n    ^\n\n'
CHUNK_FAIL = (NODE_HEAD +
              "AssertionError [ERR_ASSERTION]: Chunk inventory mismatch: assets: /{0}\n+ actual - expected\n\n"
              "+ [\n+   'assets: /{0}'\n+ ]\n- []\n\n") + NODE_TAIL
CHUNK_OK = '64 assets, 11 routes, four deferred entries verified\n'
EAGER = (NODE_HEAD +
         f"AssertionError [ERR_ASSERTION]: /olympus/iris/ eager /{CHANGED['chunk']}\n") + NODE_TAIL
LAZY_FAIL = """mobile initial /olympus deferred
mobile initial /olympus/iris ('image-catalog-embedding',)
Traceback (most recent call last):
  File "/work/apps/web/tests/ui-lazy.py", line 121, in <module>
    main()
    ~~~~^^
  File "/work/apps/web/tests/ui-lazy.py", line 30, in check
    assert seen == expected, (s.name, name, seen, expected)
           ^^^^^^^^^^^^^^^^
AssertionError: ('initial /olympus/iris', 'image-catalog-embedding', 1, ())
"""
LAZY_OK = 'desktop solar deferred\n22 initial visits and 8 first uses passed in 29.230s\n'
EXTRA_NODE = 'AssertionError [ERR_ASSERTION]: /olympus/mega/ eager /_astro/solar-scene.BfaTDJdq.js\n'
EXTRA_PY = "AssertionError: ('initial /olympus/mega', 'solar-scene', 1, ())\n"
LIBRARY = [f'olympus-library--{state}--{width}--floresta'
           for state in ('approval', 'catalog-L1', 'disconnected', 'waiting') for width in (390, 1200)]
OTHERS = ['olympus--initial--390--floresta', 'olympus-iris--long--1200--floresta']
TEMPORARY = []


def tearDownModule():
    for tmp in TEMPORARY:
        tmp.cleanup()


def png(width, height, pixels, alpha=False, filters=(0,)):
    """Encode 8-bit RGB or RGBA rows, cycling through the given row filters."""
    channels = 4 if alpha else 3
    stride = width * channels
    raw, previous = bytearray(), bytes(stride)
    for y in range(height):
        row = pixels[y * stride:(y + 1) * stride]
        kind = filters[y % len(filters)]
        out = bytearray(stride)
        for i in range(stride):
            a = row[i - channels] if i >= channels else 0
            b = previous[i]
            c = previous[i - channels] if i >= channels else 0
            predictor = (0, a, b, (a + b) // 2, pv.paeth(a, b, c))[kind]
            out[i] = (row[i] - predictor) & 0xFF
        raw += bytes([kind]) + out
        previous = row

    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    header = struct.pack('>IIBBBBB', width, height, 8, 6 if alpha else 2, 0, 0, 0)
    return (pv.PNG_SIGNATURE + chunk(b'IHDR', header) + chunk(b'IDAT', zlib.compress(bytes(raw)))
            + chunk(b'IEND', b''))


def image(seed, width=6, height=4):
    return bytes((seed * 37 + i * 11) % 256 for i in range(width * height * 3))


class Fixture:
    """A complete synthetic probe run: reference, record, logs, status, routes and PNGs."""

    def __init__(self, probe):
        self.tmp = tempfile.TemporaryDirectory()
        TEMPORARY.append(self.tmp)
        root = Path(self.tmp.name)
        self.probe = probe
        self.results = root / 'test-results'
        self.shots = self.results / 'screenshots'
        (self.shots / 'diff').mkdir(parents=True)
        self.reference = root / 'reference.json'
        self.record = self.results / 'probe-build.json'
        self.images = {}
        rows = {'cloud-desktop': dict(title='Nuvem · RHEA', url='/olympus/acervo/?q=synthetic#y'),
                'cloud-mobile': dict(title='Nuvem · RHEA', url='/olympus/acervo/?q=synthetic#y')}
        for index, key in enumerate(LIBRARY + OTHERS):
            pixels = image(index)
            self.images[key] = pixels
            rows[key] = dict(width=6, height=4, region='main', title='Synthetic · RHEA',
                             url='/' + key.split('--')[0], sha256=sha256(png(6, 4, pixels)).hexdigest())
        self.rows = rows
        self.write(self.reference, dict(environment={}, promotions={}, routes=rows))
        self.write(self.record, dict(probe=probe, source='/synthetic/dist', target='/synthetic/ui-probe',
                                     changed=[CHANGED[probe]], sourceDigest='a' * 64, targetDigest='b' * 64,
                                     commit=None))
        expected = pv.EXPECTED_FAILURES[probe]
        self.outcomes = {name: 'success' for name in PRE}
        if probe == 'css':
            self.outcomes['control'] = 'success'
        for check in pv.CHECKS:
            self.outcomes[check] = 'failure' if check in expected else 'success'
        self.log('chunks.log', {'css': CHUNK_FAIL.replace('{0}', CHANGED['css']), 'chunk': CHUNK_FAIL.replace('{0}', CHANGED['chunk']),
                                'lazy': EAGER}.get(probe, CHUNK_OK))
        self.log('lazy.log', LAZY_FAIL if probe == 'lazy' else LAZY_OK)
        observed = dict(rows)
        changed = []
        if probe == 'title':
            changed = [k for k in LIBRARY]
            for key in changed:
                observed[key] = dict(rows[key], title=pv.TITLE_PREFIX + rows[key]['title'])
        elif probe == 'css':
            changed = [k for k in LIBRARY if '--disconnected--' in k]
            for key in changed:
                before = self.images[key]
                after = bytearray(before)
                after[0:3] = bytes((255 - v) for v in after[0:3])
                after[30:33] = bytes((v ^ 0x40) for v in after[30:33])
                after = bytes(after)
                exp, obs = png(6, 4, before), png(6, 4, after)
                diff = bytearray()
                for i in range(0, len(before), 3):
                    diff += bytes(abs(before[i + j] - after[i + j]) for j in range(3)) + b'\xff'
                (self.shots / 'diff' / f'{key}.expected.png').write_bytes(exp)
                (self.shots / 'diff' / f'{key}.observed.png').write_bytes(obs)
                (self.shots / 'diff' / f'{key}.diff.png').write_bytes(png(6, 4, bytes(diff), alpha=True))
                observed[key] = dict(rows[key], sha256=sha256(obs).hexdigest())
        if 'screenshots' in expected:
            status = dict(phase='compare', outcome='failed', changed=sorted(changed),
                          error=f'SystemExit: Visual/route mismatch: {sorted(changed)}')
        else:
            status = dict(phase='done', outcome='passed', changed=[], error=None)
        self.write(self.shots / 'status.json', dict(status, captured=sorted(observed), environment={},
                                                    expected={}, observed={}, seconds=1.0))
        self.write(self.shots / 'routes.json', dict(environment={}, promotions={}, routes=observed))

    @staticmethod
    def write(path, data):
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True))

    def log(self, name, text):
        (self.results / name).write_text(text)

    def routes(self):
        return json.loads((self.shots / 'routes.json').read_text())

    def set_routes(self, rows):
        self.write(self.shots / 'routes.json', dict(environment={}, promotions={}, routes=rows))

    def record_data(self):
        return json.loads(self.record.read_text())

    def cli(self, outcomes=None, sha=None, run=None):
        """Run the judge CLI in a subprocess with an isolated environment.

        GITHUB_SHA is removed unless sha is given, so the suite behaves the same in CI.
        Returns (exit code, verdict or None) and keeps the completed process in self.last.
        """
        items = outcomes if outcomes is not None else [f'{k}={v}' for k, v in self.outcomes.items()]
        argv = [sys.executable, str(MODULE), 'judge', '--probe', self.probe, '--results', str(self.results),
                '--reference', str(self.reference), '--record', str(self.record)]
        for item in items:
            argv += ['--outcome', item]
        env = {k: v for k, v in os.environ.items() if k not in ('GITHUB_SHA', 'GITHUB_STEP_SUMMARY')}
        if sha is not None:
            env['GITHUB_SHA'] = sha
        self.last = subprocess.run(argv, env=env, capture_output=True, text=True)
        target = self.results / 'probe-verdict.json'
        return self.last.returncode, (json.loads(target.read_text()) if target.is_file() else None)


class Case(unittest.TestCase):

    def control(self, probe, sha=None):
        fixture = Fixture(probe)
        if sha:
            fixture.write(fixture.record, dict(fixture.record_data(), commit=sha))
        code, verdict = fixture.cli(sha=sha)
        self.assertEqual((code, verdict['verdict'], verdict['problems']), (0, 'detected', []), probe)
        return fixture

    def rejected(self, fixture, reason, verdict_name='inconclusive', outcomes=None, sha=None):
        code, verdict = fixture.cli(outcomes, sha)
        self.assertIsNotNone(verdict, 'probe-verdict.json must exist')
        self.assertEqual((code, verdict['verdict']), (1, verdict_name), verdict['problems'])
        self.assertTrue(any(reason in problem for problem in verdict['problems']), verdict['problems'])
        return verdict


class Retained(Case):
    """The four probes recorded in S2-R01, now as complete coherent runs."""

    def test_css(self):
        fixture = self.control('css')
        verdict = json.loads((fixture.results / 'probe-verdict.json').read_text())
        self.assertEqual(sorted(verdict['pixels'].values()), [2, 2])

    def test_chunk(self):
        self.control('chunk')

    def test_title(self):
        self.control('title')

    def test_lazy(self):
        self.control('lazy')

    def test_exact_reviewed_iris_variant_does_not_hide_title_probe(self):
        fixture = self.control('title')
        key = OTHERS[1]
        alternate_png = png(6, 4, image(77))
        alternate = sha256(alternate_png).hexdigest()
        ref = json.loads(fixture.reference.read_text())
        ref['rasterVariants'] = {key: dict(canonical=ref['routes'][key]['sha256'], alternate=alternate,
                                          bounds=[0, 0, 6, 4], pixels=24, evidence='reviewed synthetic fixture')}
        fixture.write(fixture.reference, ref)
        rows = fixture.routes()['routes']
        rows[key]['sha256'] = alternate
        fixture.set_routes(rows)
        (fixture.shots / (key + '.png')).write_bytes(alternate_png)
        status_path = fixture.shots / 'status.json'
        status = json.loads(status_path.read_text())
        status['accepted_raster_variants'] = {key: alternate}
        fixture.write(status_path, status)
        code, verdict = fixture.cli()
        self.assertEqual((code, verdict['verdict'], verdict['problems']), (0, 'detected', []))
        # A fabricated assertion of an accepted variant is not evidence.
        (fixture.shots / (key + '.png')).write_bytes(b'not the reviewed image')
        self.rejected(fixture, 'missing or invalid reviewed raster PNG')


class Astra(Case):
    """F1.1 to F1.6 from the Astra review of S2-R01.1."""

    def test_f1_1_empty_css_pngs(self):
        fixture = self.control('css')
        for path in (fixture.shots / 'diff').glob('*.png'):
            path.write_bytes(b'')
        self.rejected(fixture, 'not a PNG')

    def test_f1_2_css_without_routes(self):
        fixture = self.control('css')
        (fixture.shots / 'routes.json').unlink()
        self.rejected(fixture, 'screenshots/routes.json is missing')

    def test_f1_3_title_with_extra_change_outside_library(self):
        fixture = self.control('title')
        rows = fixture.routes()['routes']
        rows[OTHERS[0]] = dict(rows[OTHERS[0]], title='Other')
        fixture.set_routes(rows)
        self.rejected(fixture, 'routes differ from the reference in')

    def test_f1_4_title_with_missing_route(self):
        fixture = self.control('title')
        rows = fixture.routes()['routes']
        del rows[OTHERS[1]]
        fixture.set_routes(rows)
        self.rejected(fixture, 'missing rows')

    def test_f1_5_truncated_status(self):
        fixture = self.control('title')
        (fixture.shots / 'status.json').write_text('{')
        self.rejected(fixture, 'screenshots/status.json is not valid JSON')

    def test_f1_6_title_with_only_check_outcomes(self):
        fixture = self.control('title')
        self.rejected(fixture, 'missing outcomes', outcomes=['chunks=success', 'lazy=success', 'screenshots=failure'])


class Contract(Case):

    def test_css_requires_control(self):
        fixture = self.control('css')
        items = [f'{k}={v}' for k, v in fixture.outcomes.items() if k != 'control']
        self.rejected(fixture, 'missing outcomes', outcomes=items)

    def test_control_outside_css_is_rejected(self):
        fixture = self.control('chunk')
        items = [f'{k}={v}' for k, v in fixture.outcomes.items()] + ['control=success']
        self.rejected(fixture, 'unexpected outcomes', outcomes=items)

    def test_duplicate_and_malformed_outcomes(self):
        fixture = self.control('chunk')
        items = [f'{k}={v}' for k, v in fixture.outcomes.items()]
        self.rejected(fixture, 'duplicate outcome', outcomes=items + ['chunks=failure'])
        self.rejected(fixture, 'malformed outcome', outcomes=items + ['nonsense'])
        self.rejected(fixture, 'unknown outcome value', outcomes=[i for i in items if not i.startswith('lazy=')]
                      + ['lazy=maybe'])

    def test_precondition_failure(self):
        fixture = self.control('chunk')
        fixture.outcomes['test'] = 'failure'
        self.rejected(fixture, 'preconditions not successful')

    def test_clean_escape(self):
        fixture = self.control('chunk')
        fixture.outcomes['chunks'] = 'success'
        fixture.log('chunks.log', CHUNK_OK)
        self.rejected(fixture, 'no expected check failed', 'escaped')

    def test_isolated_unrelated_failure_is_not_an_escape(self):
        fixture = self.control('chunk')
        fixture.outcomes.update(chunks='success', lazy='failure')
        fixture.log('chunks.log', CHUNK_OK)
        fixture.log('lazy.log', LAZY_FAIL)
        self.rejected(fixture, 'unexpected failures')

    def test_partial_detection(self):
        fixture = self.control('lazy')
        fixture.outcomes['lazy'] = 'success'
        fixture.log('lazy.log', LAZY_OK)
        self.rejected(fixture, 'expected failures missing')

    def test_incoherent_record(self):
        fixture = self.control('chunk')
        record = json.loads(fixture.record.read_text())
        fixture.write(fixture.record, dict(record, changed=[CHANGED['title']]))
        self.rejected(fixture, 'does not fit probe chunk')
        fixture.write(fixture.record, dict(record, targetDigest=record['sourceDigest']))
        self.rejected(fixture, 'digests')
        fixture.write(fixture.record, dict(record, probe='css'))
        self.rejected(fixture, 'records probe css')

    def test_wrong_json_type(self):
        fixture = self.control('css')
        fixture.write(fixture.shots / 'status.json', ['not', 'an', 'object'])
        self.rejected(fixture, 'screenshots/status.json must be an object')

    def test_valid_png_with_wrong_diff_content(self):
        fixture = self.control('css')
        target = next((fixture.shots / 'diff').glob('*.diff.png'))
        target.write_bytes(png(6, 4, bytes(6 * 4 * 4), alpha=True))
        self.rejected(fixture, 'is not the absolute RGB difference')

    def test_swapped_css_roles(self):
        fixture = self.control('css')
        key = next(k for k in LIBRARY if '--disconnected--' in k)
        a, b = (fixture.shots / 'diff' / f'{key}.{r}.png' for r in ('expected', 'observed'))
        data = a.read_bytes()
        a.write_bytes(b.read_bytes())
        b.write_bytes(data)
        self.rejected(fixture, 'expected PNG does not match the reference')

    def test_truncated_png(self):
        fixture = self.control('css')
        target = next((fixture.shots / 'diff').glob('*.observed.png'))
        target.write_bytes(target.read_bytes()[:-20])
        self.rejected(fixture, 'PNG')

    def test_signature_only_png(self):
        fixture = self.control('css')
        target = next((fixture.shots / 'diff').glob('*.diff.png'))
        target.write_bytes(pv.PNG_SIGNATURE)
        self.rejected(fixture, 'PNG')

    def test_css_with_extra_changed_row(self):
        fixture = self.control('css')
        rows = fixture.routes()['routes']
        rows[OTHERS[1]] = dict(rows[OTHERS[1]], sha256='0' * 64)
        fixture.set_routes(rows)
        self.rejected(fixture, 'routes differ from the reference in')

    def test_status_changed_disagrees(self):
        fixture = self.control('title')
        status = json.loads((fixture.shots / 'status.json').read_text())
        fixture.write(fixture.shots / 'status.json', dict(status, changed=status['changed'][:-1]))
        self.rejected(fixture, 'status.changed')

    def test_title_with_image_change(self):
        fixture = self.control('title')
        rows = fixture.routes()['routes']
        rows[LIBRARY[0]] = dict(rows[LIBRARY[0]], sha256='0' * 64)
        fixture.set_routes(rows)
        self.rejected(fixture, 'is not its reference row with the title prefix')

    def test_wrong_chunk_reason_and_contradiction(self):
        fixture = self.control('chunk')
        fixture.log('chunks.log', CHUNK_FAIL.replace('{0}', '_astro/other.js'))
        self.rejected(fixture, 'chunk mismatch')
        fixture.log('chunks.log', CHUNK_FAIL.replace('{0}', CHANGED['chunk']) + CHUNK_OK)
        self.rejected(fixture, 'contradicts')
        fixture.log('chunks.log', '')
        self.rejected(fixture, 'chunks.log is empty')

    def test_lazy_wrong_reason_and_passing_log_contradiction(self):
        fixture = self.control('lazy')
        fixture.log('lazy.log', "AssertionError: ('initial /olympus/library', 'solar-scene', 1, ())\n")
        self.rejected(fixture, 'lazy did not report')
        fixture = self.control('chunk')
        fixture.log('lazy.log', LAZY_FAIL)
        self.rejected(fixture, 'lazy.log does not show a passing run')

    def test_missing_log(self):
        fixture = self.control('lazy')
        (fixture.results / 'lazy.log').unlink()
        self.rejected(fixture, 'lazy.log is missing')

    def test_skipped_check_and_missing_record(self):
        fixture = self.control('css')
        fixture.record.unlink()
        fixture.outcomes['chunks'] = 'skipped'
        verdict = self.rejected(fixture, 'probe-build.json is missing')
        self.assertTrue(any('without a terminal result' in p for p in verdict['problems']))

    def test_passing_screenshots_need_a_passed_status(self):
        fixture = self.control('chunk')
        status = json.loads((fixture.shots / 'status.json').read_text())
        fixture.write(fixture.shots / 'status.json', dict(status, phase='capture', outcome='failed'))
        self.rejected(fixture, 'screenshots passed but status')


class Round3(Case):
    """F1.7 to F1.10 from the Astra review of S2-R01.2."""

    def disconnected_key(self, fixture):
        return json.loads((fixture.shots / 'status.json').read_text())['changed'][0]

    def test_f1_7_css_row_hash(self):
        for label, value, reason in (('empty', '', 'is not a SHA-256'), ('absent', KeyError, 'is not a SHA-256'),
                                     ('null', None, 'is not a SHA-256'), ('malformed', 'XYZ', 'is not a SHA-256'),
                                     ('uppercase', 'A' * 64, 'is not a SHA-256'),
                                     ('divergent', 'f' * 64, 'the observed PNG does not match the observed route')):
            with self.subTest(label):
                fixture = self.control('css')
                key = self.disconnected_key(fixture)
                rows = fixture.routes()['routes']
                if value is KeyError:
                    rows[key].pop('sha256')
                else:
                    rows[key]['sha256'] = value
                fixture.set_routes(rows)
                self.rejected(fixture, reason)

    def test_f1_7_reference_row_hash(self):
        fixture = self.control('css')
        key = self.disconnected_key(fixture)
        reference = json.loads(fixture.reference.read_text())
        reference['routes'][key]['sha256'] = ''
        fixture.write(fixture.reference, reference)
        rows = fixture.routes()['routes']
        fixture.set_routes(rows)
        self.rejected(fixture, 'the reference row hash')

    def test_f1_8_commit_identity_in_ci(self):
        for label, change, reason in (('null', None, 'is not the current commit'),
                                      ('absent', KeyError, 'has no commit field'),
                                      ('empty', '', 'is not the current commit'),
                                      ('malformed', 'not-a-sha', 'is not the current commit'),
                                      ('divergent', 'f' * 40, 'is not the current commit')):
            with self.subTest(label):
                fixture = self.control('chunk', sha=SHA)
                record = fixture.record_data()
                if change is KeyError:
                    record.pop('commit')
                else:
                    record['commit'] = change
                fixture.write(fixture.record, record)
                self.rejected(fixture, reason, sha=SHA)

    def test_f1_8_empty_or_malformed_github_sha(self):
        for value in ('', 'HEAD'):
            with self.subTest(value):
                fixture = self.control('chunk', sha=SHA)
                self.rejected(fixture, 'GITHUB_SHA is set but is not a commit SHA', sha=value)

    def test_f1_8_local_runs(self):
        fixture = self.control('chunk')
        self.assertIsNone(fixture.record_data()['commit'])
        fixture.write(fixture.record, dict(fixture.record_data(), commit=SHA))
        code, verdict = fixture.cli()
        self.assertEqual((code, verdict['verdict']), (0, 'detected'), 'a replayed record keeps its own commit')
        fixture.write(fixture.record, dict(fixture.record_data(), commit='bad'))
        self.rejected(fixture, 'is not a commit SHA')

    def drop_row(self, fixture, key):
        reference = json.loads(fixture.reference.read_text())
        del reference['routes'][key]
        fixture.write(fixture.reference, reference)
        rows = fixture.routes()['routes']
        del rows[key]
        fixture.set_routes(rows)
        status = json.loads((fixture.shots / 'status.json').read_text())
        status['captured'] = [k for k in status['captured'] if k != key]
        status['changed'] = [k for k in status['changed'] if k != key]
        status['error'] = f"SystemExit: Visual/route mismatch: {status['changed']}"
        fixture.write(fixture.shots / 'status.json', status)

    def test_f1_9_seven_consistent_rows(self):
        fixture = self.control('title')
        self.drop_row(fixture, 'olympus-library--waiting--390--floresta')
        self.rejected(fixture, 'are not exactly the eight contract rows')

    def test_f1_9_swapped_key_keeps_eight(self):
        fixture = self.control('title')
        old, new = 'olympus-library--waiting--390--floresta', 'olympus-library--pending--390--floresta'
        reference = json.loads(fixture.reference.read_text())
        reference['routes'][new] = reference['routes'].pop(old)
        fixture.write(fixture.reference, reference)
        rows = fixture.routes()['routes']
        rows[new] = rows.pop(old)
        fixture.set_routes(rows)
        status = json.loads((fixture.shots / 'status.json').read_text())
        for field in ('captured', 'changed'):
            status[field] = sorted(new if k == old else k for k in status[field])
        fixture.write(fixture.shots / 'status.json', status)
        self.rejected(fixture, 'are not exactly the eight contract rows')

    def test_f1_9_reference_without_library(self):
        for probe in ('title', 'css'):
            with self.subTest(probe):
                fixture = self.control(probe)
                for key in LIBRARY:
                    self.drop_row(fixture, key)
                self.rejected(fixture, 'are not exactly the eight contract rows')

    def test_f1_10_second_failure_in_chunks(self):
        for probe in ('lazy', 'chunk', 'css'):
            for before in (False, True):
                with self.subTest(probe=probe, before=before):
                    fixture = self.control(probe)
                    log = (fixture.results / 'chunks.log').read_text()
                    fixture.log('chunks.log', EXTRA_NODE + log if before else log + EXTRA_NODE)
                    self.rejected(fixture, 'chunks.log must hold exactly one error diagnostic, found 2')

    def test_f1_10_second_failure_in_lazy(self):
        for before in (False, True):
            with self.subTest(before=before):
                fixture = self.control('lazy')
                log = (fixture.results / 'lazy.log').read_text()
                fixture.log('lazy.log', EXTRA_PY + log if before else log + EXTRA_PY)
                self.rejected(fixture, 'lazy.log must hold exactly one error diagnostic, found 2')

    def test_f1_10_duplicate_and_foreign_cause(self):
        fixture = self.control('lazy')
        log = (fixture.results / 'chunks.log').read_text()
        fixture.log('chunks.log', log + log)
        self.rejected(fixture, 'found 2')
        fixture = self.control('lazy')
        fixture.log('lazy.log', LAZY_FAIL.replace("AssertionError: ('initial /olympus/iris', 'image-catalog-embedding', 1, ())",
                                                   "TypeError: 'NoneType' object is not subscriptable"))
        self.rejected(fixture, 'lazy did not report one initial embedding request')

    def test_source_excerpt_is_not_a_diagnostic(self):
        # Node may print the throwing source line; a message template there is not a second failure.
        fixture = self.control('chunk')
        excerpt = ("file:///work/apps/web/scripts/ui-chunks.mjs:75\n  assert.deepEqual(changes, [], "
                   "`Chunk inventory mismatch: ${changes.join(', ')}`);\n  ^\n\n")
        fixture.log('chunks.log', excerpt + CHUNK_FAIL.replace('{0}', CHANGED['chunk']).removeprefix(NODE_HEAD))
        code, verdict = fixture.cli()
        self.assertEqual((code, verdict['verdict']), (0, 'detected'), verdict['problems'])

    def test_f1_10_passing_log_with_an_error(self):
        fixture = self.control('chunk')
        fixture.log('lazy.log', LAZY_OK + EXTRA_PY)
        self.rejected(fixture, 'lazy.log does not show a passing run')


class Round4(Case):
    """F1.11: an exception header can omit the message in either runtime."""

    # Output from Node 24 for `node --input-type=module -e 'throw new Error()'`.
    NODE_NO_MESSAGE = """file:///work/[eval1]:1
throw new Error()
      ^

Error
    at file:///work/[eval1]:1:7
    at ModuleJob.run (node:internal/modules/esm/module_job:561:25)

Node.js v24.24.0
"""

    @classmethod
    def setUpClass(cls):
        run = subprocess.run([sys.executable, '-c', 'assert False'],
                             capture_output=True, text=True)
        if run.returncode != 1 or not run.stderr.rstrip().endswith('\nAssertionError'):
            raise RuntimeError(f'Expected a message-free Python traceback: {run.stderr!r}')
        cls.python_no_message = run.stderr

    def test_message_free_python_failure_in_lazy_log(self):
        for probe in ('lazy', 'chunk', 'title', 'css'):
            with self.subTest(probe=probe):
                fixture = self.control(probe)
                log = (fixture.results / 'lazy.log').read_text()
                fixture.log('lazy.log', log + self.python_no_message)
                reason = 'found 2' if probe == 'lazy' else 'lazy.log does not show a passing run'
                self.rejected(fixture, reason)

    def test_message_free_node_failure_in_chunks_log(self):
        for probe in ('lazy', 'title'):
            with self.subTest(probe=probe):
                fixture = self.control(probe)
                log = (fixture.results / 'chunks.log').read_text()
                fixture.log('chunks.log', self.NODE_NO_MESSAGE + log)
                reason = 'found 2' if probe == 'lazy' else 'chunks.log does not show a passing run'
                self.rejected(fixture, reason)

    def test_message_free_failure_prevents_escape(self):
        fixture = self.control('chunk')
        fixture.outcomes['chunks'] = 'success'
        fixture.log('chunks.log', CHUNK_OK)
        self.rejected(fixture, 'no expected check failed', 'escaped')
        fixture.log('lazy.log', LAZY_OK + self.python_no_message)
        self.rejected(fixture, 'lazy.log does not show a passing run')

    def test_message_free_failure_alone_does_not_prove_expected_failure(self):
        for name, log, reason in (
            ('lazy.log', self.python_no_message, 'lazy did not report one initial embedding request'),
            ('chunks.log', self.NODE_NO_MESSAGE, 'chunks did not report the eager embedding import'),
        ):
            with self.subTest(name=name):
                fixture = self.control('lazy')
                fixture.log(name, log)
                self.rejected(fixture, reason)


class Entrypoint(Case):

    def test_truncated_status_through_cli_writes_valid_json(self):
        fixture = self.control('css')
        (fixture.shots / 'status.json').write_text('{')
        code, verdict = fixture.cli()
        self.assertEqual((code, verdict['verdict'], verdict['probe']), (1, 'inconclusive', 'css'))

    def test_stale_verdict_is_replaced(self):
        fixture = self.control('chunk')
        target = fixture.results / 'probe-verdict.json'
        target.write_text(json.dumps(dict(verdict='detected', problems=[], stale=True)))
        code, verdict = fixture.cli(['malformed'])
        self.assertEqual((code, verdict['verdict']), (1, 'inconclusive'))
        self.assertNotIn('stale', verdict)

    def test_unwritable_destination_fails_loudly(self):
        fixture = self.control('chunk')
        (fixture.results / 'probe-verdict.json').unlink()
        (fixture.results / 'probe-verdict.json').mkdir()
        code, verdict = fixture.cli()
        self.assertNotEqual(code, 0)
        self.assertIsNone(verdict)
        self.assertIn('IsADirectoryError', fixture.last.stderr)

    def test_internal_error_exits_2(self):
        fixture = self.control('lazy')

        def broken(*args):
            raise RuntimeError('synthetic programming error')
        original, pv._lazy = pv._lazy, broken
        saved = os.environ.pop('GITHUB_SHA', None)
        try:
            argv = ['judge', '--probe', 'lazy', '--results', str(fixture.results), '--reference',
                    str(fixture.reference), '--record', str(fixture.record)]
            for k, v in fixture.outcomes.items():
                argv += ['--outcome', f'{k}={v}']
            code = pv.main(argv)
        finally:
            pv._lazy = original
            if saved is not None:
                os.environ['GITHUB_SHA'] = saved
        verdict = json.loads((fixture.results / 'probe-verdict.json').read_text())
        self.assertEqual((code, verdict['verdict']), (2, 'inconclusive'))
        self.assertIn('internal error RuntimeError', verdict['problems'][0])


class Png(unittest.TestCase):

    def test_decoder_handles_every_filter(self):
        pixels = bytes((i * 29 + 7) % 256 for i in range(5 * 6 * 3))
        for filters in ((0,), (1,), (2,), (3,), (4,), (0, 1, 2, 3, 4)):
            width, height, channels, data = pv.read_png(png(5, 6, pixels, filters=filters))
            self.assertEqual((width, height, channels, data), (5, 6, 3, pixels), filters)


class Mutate(unittest.TestCase):

    def build(self, root):
        astro = root / '_astro'
        astro.mkdir(parents=True)
        (root / 'olympus/library').mkdir(parents=True)
        (root / 'olympus/iris').mkdir(parents=True)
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
                self.assertNotEqual(record['sourceDigest'], record['targetDigest'])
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
        fixture = Fixture('chunk')
        argv = ['judge', '--probe', 'bogus', '--results', str(fixture.results), '--reference',
                str(fixture.reference), '--record', str(fixture.record)]
        self.assertEqual(pv.main(argv), 1)
        verdict = json.loads((fixture.results / 'probe-verdict.json').read_text())
        self.assertEqual(verdict['verdict'], 'inconclusive')


if __name__ == '__main__':
    unittest.main(verbosity=2)
