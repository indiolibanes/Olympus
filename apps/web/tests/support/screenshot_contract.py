"""Compare complete screenshot manifests, including explicitly reviewed raster variants.

There is no pixel tolerance, mask, similarity score or automatic variant promotion.
An alternate digest is bound to one canonical route row and its renderer environment.
"""
import re

HEX64 = re.compile(r'[0-9a-f]{64}')


def reviewed_variants(reference):
    variants = reference.get('rasterVariants', {})
    routes = reference['routes']
    if not isinstance(variants, dict):
        raise ValueError('rasterVariants must be an object')
    for name, review in variants.items():
        if name not in routes or not name.startswith('olympus-iris--') or not isinstance(review, dict):
            raise ValueError(f'Unexpected raster variant case: {name}')
        canonical = routes[name].get('sha256')
        if not isinstance(canonical, str) or not HEX64.fullmatch(canonical) or review.get('canonical') != canonical:
            raise ValueError(f'Stale raster variant reference: {name}')
        alternate = review.get('alternate')
        if not isinstance(alternate, str) or not HEX64.fullmatch(alternate) or alternate == canonical:
            raise ValueError(f'Invalid alternate digest: {name}')
        if not isinstance(review.get('evidence'), str) or not review['evidence'].strip():
            raise ValueError(f'Missing raster review evidence: {name}')
        bounds, pixels = review.get('bounds'), review.get('pixels')
        width, height = routes[name]['width'], routes[name]['height']
        if not (isinstance(bounds, list) and len(bounds) == 4 and all(type(x) is int for x in bounds)
                and 0 <= bounds[0] < bounds[2] <= width and 0 <= bounds[1] < bounds[3] <= height
                and type(pixels) is int and 0 < pixels <= (bounds[2] - bounds[0]) * (bounds[3] - bounds[1])):
            raise ValueError(f'Invalid raster review geometry: {name}')
    return variants


def compare_routes(reference, observed):
    """Return (unapproved changes, used reviewed variants) without rewriting observations."""
    expected, actual = reference['routes'], observed['routes']
    variants = reviewed_variants(reference)
    same_environment = (reference.get('environment') == observed.get('environment')
                        and reference.get('promotions') == observed.get('promotions'))
    changed, used = [], {}
    for name in sorted(expected.keys() | actual.keys()):
        before, after = expected.get(name), actual.get(name)
        if before == after:
            continue
        if same_environment and name in variants and after == dict(before, sha256=variants[name]['alternate']):
            used[name] = after['sha256']
        else:
            changed.append(name)
    return changed, used


def measure_frames(screenshot, warmup_path=None):
    """Use one unconditional setup frame when requested, then exactly five measurements."""
    if warmup_path is not None:
        warmup_path.write_bytes(screenshot())
    return [screenshot() for _ in range(5)]
