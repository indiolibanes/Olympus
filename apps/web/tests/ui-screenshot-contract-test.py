"""Exact visual comparison contract: only complete reviewed digests may vary."""
import copy
import json
import tempfile
import unittest
from pathlib import Path

from support.screenshot_contract import compare_routes, measure_frames, reviewed_variants

CASE = 'olympus-iris--long--1200--floresta'
OTHER = 'olympus-library--disconnected--390--floresta'
REDIRECT = 'cloud-mobile'
A, B, MUTATION = 'a' * 64, 'b' * 64, 'c' * 64


class Contract(unittest.TestCase):
    def setUp(self):
        row = dict(url='/olympus/iris/', title='Iris', region='main', width=1200, height=900, sha256=A)
        self.reference = dict(environment={'chromium': 'pinned'}, promotions={}, routes={
            CASE: row, OTHER: dict(row, url='/olympus/library/', title='Library'),
            REDIRECT: dict(url='/olympus/acervo/', title='Cloud')
        }, rasterVariants={CASE: dict(canonical=A, alternate=B, pixels=2, bounds=[10, 10, 12, 12],
                                      evidence='synthetic reviewed fixture')})
        self.observed = {key: copy.deepcopy(value) for key, value in self.reference.items() if key != 'rasterVariants'}

    def test_exact_and_reviewed(self):
        self.assertEqual(compare_routes(self.reference, self.observed), ([], {}))
        self.observed['routes'][CASE]['sha256'] = B
        self.assertEqual(compare_routes(self.reference, self.observed), ([], {CASE: B}))

    def test_unknown_digest_is_rejected(self):
        self.observed['routes'][CASE]['sha256'] = MUTATION
        self.assertEqual(compare_routes(self.reference, self.observed), ([CASE], {}))

    def test_variant_does_not_relax_route_title_geometry_or_other_cases(self):
        for field, value in [('url', '/wrong'), ('title', 'Wrong'), ('region', 'wrong'),
                             ('width', 999), ('height', 999)]:
            with self.subTest(field=field):
                observed = copy.deepcopy(self.observed)
                observed['routes'][CASE].update(sha256=B, **{field: value})
                self.assertEqual(compare_routes(self.reference, observed), ([CASE], {}))
        self.observed['routes'][OTHER]['sha256'] = B
        self.assertEqual(compare_routes(self.reference, self.observed), ([OTHER], {}))

    def test_renderer_environment_and_promotions_bind_variants(self):
        self.observed['routes'][CASE]['sha256'] = B
        for field in ('environment', 'promotions'):
            with self.subTest(field=field):
                observed = copy.deepcopy(self.observed)
                observed[field] = {'changed': True}
                self.assertEqual(compare_routes(self.reference, observed), ([CASE], {}))

    def test_stale_or_non_iris_variant_is_rejected(self):
        self.reference['rasterVariants'][CASE]['canonical'] = MUTATION
        with self.assertRaisesRegex(ValueError, 'Stale'):
            reviewed_variants(self.reference)
        self.reference['rasterVariants'][CASE]['canonical'] = A
        self.reference['rasterVariants'][OTHER] = self.reference['rasterVariants'].pop(CASE)
        with self.assertRaisesRegex(ValueError, 'Unexpected'):
            reviewed_variants(self.reference)

    def test_missing_or_added_rows_remain_failures(self):
        del self.observed['routes'][CASE]
        self.observed['routes']['new'] = {'title': 'Unexpected'}
        self.assertEqual(compare_routes(self.reference, self.observed), (sorted(['new', CASE]), {}))

    def test_warmup_fixed_and_retained_never_retries_measurements(self):
        with tempfile.TemporaryDirectory() as directory:
            warmup = Path(directory) / 'warmup.png'
            frames = iter([b'incomplete setup', b'1', b'1', b'changed', b'1', b'1'])
            measured = measure_frames(lambda: next(frames), warmup)
            self.assertEqual(warmup.read_bytes(), b'incomplete setup')
            self.assertEqual(measured, [b'1', b'1', b'changed', b'1', b'1'])
            with self.assertRaises(StopIteration):
                next(frames)
            frames = iter([b'1'] * 5)
            self.assertEqual(measure_frames(lambda: next(frames)), [b'1'] * 5)
            with self.assertRaises(StopIteration):
                next(frames)

    def test_committed_variants_are_valid(self):
        reference = json.loads((Path(__file__).parent / 'support/golden/screenshots.json').read_text())
        self.assertEqual(reviewed_variants(reference), reference.get('rasterVariants', {}))


if __name__ == '__main__':
    unittest.main(verbosity=2)
