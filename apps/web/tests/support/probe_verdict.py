"""Negative controls for the UI safety net: mutate a disposable build, then classify the run.

A probe run is red whether or not the probe was caught, so red alone proves nothing.
`mutate` copies the build outside the checkout, applies exactly one change and records
both trees. `judge` reads every step outcome and all saved evidence and writes
probe-verdict.json with one of three verdicts:

- detected: every precondition succeeded, the evidence is valid and complete, exactly
  the expected checks failed, each for the expected reason, and the other checks passed
  with evidence of a passing run. Exit 0.
- escaped: the same preconditions and valid evidence, no check failed and every check
  shows a passing run. Exit 1.
- inconclusive: anything else, including missing, unreadable or contradictory evidence,
  malformed outcomes, an unexpected or partial failure and a wrong reason. A failure of
  a check that the probe should not affect takes precedence over an escape. Exit 1.

`judge` removes any previous verdict first and always writes a new one when the
destination is writable; it fails loudly when it is not. Programming errors are recorded
as inconclusive with exit 2, never as success.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import struct
import sys
import traceback
import zlib
from pathlib import Path

if __package__:
    from .screenshot_contract import compare_routes, reviewed_variants
else:
    from screenshot_contract import compare_routes, reviewed_variants

PROBES = ('css', 'chunk', 'title', 'lazy')
CHECKS = ('chunks', 'lazy', 'screenshots')
PRECONDITIONS = ('ci', 'test', 'build', 'typecheck', 'suites', 'mutate')
OUTCOME_VALUES = ('success', 'failure', 'cancelled', 'skipped')
EMBEDDING = 'image-catalog-embedding'
LIBRARY = 'olympus/library/index.html'
IRIS = 'olympus/iris/index.html'
# Checks expected to fail for each probe; the others must pass.
EXPECTED_FAILURES = {
    'css': {'chunks', 'screenshots'},
    'chunk': {'chunks'},
    'title': {'screenshots'},
    'lazy': {'chunks', 'lazy'},
}
# The single file each probe may change in the build.
CHANGED_FILE = {
    'css': re.compile(r'_astro/[^/]+\.css'),
    'chunk': re.compile(rf'_astro/{EMBEDDING}\.[^/]+\.js'),
    'title': re.compile(re.escape(LIBRARY)),
    'lazy': re.compile(re.escape(IRIS)),
}
TITLE_PREFIX = 'Probe - '
LIBRARY_ROWS = 'olympus-library--'
# The visual contract, defined independently of the documents under evaluation.
LIBRARY_KEYS = tuple(f'olympus-library--{state}--{width}--floresta'
                     for state in ('approval', 'catalog-L1', 'disconnected', 'waiting') for width in (390, 1200))
DISCONNECTED_KEYS = ('olympus-library--disconnected--390--floresta', 'olympus-library--disconnected--1200--floresta')
SHA40 = re.compile(r'[0-9a-f]{40}')
# Node and Python print an unindented exception header, with or without a message.
# Carets, stack frames, assertion diffs and object dumps have a different shape.
DIAGNOSTIC = re.compile(
    r'^(?:[A-Za-z_][\w.]*)?(?:Error|Exception)(?: \[[A-Z0-9_]+\])?(?:: (.*))?$',
    re.M,
)
EAGER_DIAGNOSTIC = re.compile(rf'/olympus/iris/ eager /_astro/{EMBEDDING}\.[^\s/]+\.js')
LAZY_DIAGNOSTIC = re.compile(rf"\('initial /olympus/iris', '{EMBEDDING}', 1, .*\)")
CHUNK_MISMATCH = re.compile(r'Chunk inventory mismatch: ([^\n]+)')
CHUNK_PASS = re.compile(r'\d+ assets, \d+ routes, four deferred entries verified')
LAZY_PASS = re.compile(r'\d+ initial visits and \d+ first uses passed in')
HEX64 = re.compile(r'[0-9a-f]{64}')
PNG_SIGNATURE = b'\x89PNG\r\n\x1a\n'


class Evidence(Exception):
    """A problem with the saved evidence; the run is inconclusive."""


def tree_digest(root):
    root = Path(root)
    return {path.relative_to(root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
            for path in sorted(root.rglob('*')) if path.is_file()}


def _replace_once(path, marker, replacement):
    data = path.read_bytes()
    if data.count(marker) != 1:
        raise SystemExit(f'Expected one {marker!r} in {path}')
    path.write_bytes(data.replace(marker, replacement))


def mutate(probe, source, target, workspace=None):
    """Copy source to target, apply one probe and return the record."""
    if probe not in PROBES:
        raise SystemExit(f'Unknown probe {probe!r}')
    source = Path(source).resolve(strict=True)
    target = Path(target).resolve()
    if workspace and target.is_relative_to(Path(workspace).resolve()):
        raise SystemExit('The probe copy must live outside the checkout')
    if target.exists():
        raise SystemExit(f'{target} already exists')
    before = tree_digest(source)
    shutil.copytree(source, target)
    library = target / LIBRARY
    assets = target / '_astro'
    if probe == 'css':
        sheets = [p for p in sorted(assets.glob('*.css')) if b'library-flow-num' in p.read_bytes()
                  and ('/_astro/' + p.name) in library.read_text()]
        if len(sheets) != 1:
            raise SystemExit(f'Expected one Library stylesheet, found {len(sheets)}')
        with sheets[0].open('ab') as output:
            output.write(b'\n#mtproto-status{outline:6px solid red!important}\n')
    elif probe == 'title':
        _replace_once(library, b'<title>', b'<title>' + TITLE_PREFIX.encode())
    else:
        chunks = sorted(assets.glob(EMBEDDING + '.*.js'))
        if len(chunks) != 1:
            raise SystemExit(f'Expected one {EMBEDDING} chunk, found {len(chunks)}')
        if probe == 'chunk':
            with chunks[0].open('ab') as output:
                output.write(b' ')
        else:
            script = f'<script type="module" src="/_astro/{chunks[0].name}"></script>'
            _replace_once(target / IRIS, b'</head>', script.encode() + b'</head>')
    after = tree_digest(target)
    changed = sorted(k for k in before.keys() | after.keys() if before.get(k) != after.get(k))
    if len(changed) != 1:
        raise SystemExit(f'A probe must change exactly one file, changed {changed}')
    if tree_digest(source) != before:
        raise SystemExit('The pristine build changed while copying')
    return dict(probe=probe, source=str(source), target=str(target), changed=changed,
                sourceDigest=_digest_of(before), targetDigest=_digest_of(after),
                commit=os.environ.get('GITHUB_SHA'))


def _digest_of(tree):
    return hashlib.sha256(json.dumps(tree, sort_keys=True).encode()).hexdigest()


# --- PNG, standard library only -------------------------------------------------------

def paeth(a, b, c):
    p = a + b - c
    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    return b if pb <= pc else c


def read_png(data):
    """Decode an 8-bit, non-interlaced RGB or RGBA PNG; return (width, height, channels, pixels)."""
    if not data.startswith(PNG_SIGNATURE):
        raise ValueError('not a PNG (bad signature)')
    offset, header, idat, ended = len(PNG_SIGNATURE), None, bytearray(), False
    while offset < len(data):
        if offset + 12 > len(data):
            raise ValueError('truncated PNG chunk')
        length, = struct.unpack('>I', data[offset:offset + 4])
        kind = data[offset + 4:offset + 8]
        body = data[offset + 8:offset + 8 + length]
        crc = data[offset + 8 + length:offset + 12 + length]
        if len(body) != length or len(crc) != 4:
            raise ValueError('truncated PNG chunk')
        if struct.unpack('>I', crc)[0] != zlib.crc32(kind + body):
            raise ValueError(f'PNG CRC mismatch in {kind!r}')
        offset += 12 + length
        if kind == b'IHDR':
            header = struct.unpack('>IIBBBBB', body)
        elif kind == b'IDAT':
            idat += body
        elif kind == b'IEND':
            ended = True
            break
    if header is None or not ended or offset != len(data):
        raise ValueError('incomplete PNG (missing IHDR or IEND, or trailing data)')
    width, height, depth, colour, _, _, interlace = header
    if depth != 8 or colour not in (2, 6) or interlace or not width or not height:
        raise ValueError(f'unsupported PNG format {header}')
    channels = 3 if colour == 2 else 4
    stride = width * channels
    try:
        raw = zlib.decompress(bytes(idat))
    except zlib.error as error:
        raise ValueError(f'corrupt PNG data: {error}') from None
    if len(raw) != height * (stride + 1):
        raise ValueError('PNG data length does not match its size')
    out, previous = bytearray(), bytearray(stride)
    for y in range(height):
        start = y * (stride + 1)
        kind, row = raw[start], bytearray(raw[start + 1:start + 1 + stride])
        if kind == 1:
            for i in range(channels, stride):
                row[i] = (row[i] + row[i - channels]) & 0xFF
        elif kind == 2:
            row = bytearray((a + b) & 0xFF for a, b in zip(row, previous))
        elif kind == 3:
            for i in range(stride):
                left = row[i - channels] if i >= channels else 0
                row[i] = (row[i] + ((left + previous[i]) >> 1)) & 0xFF
        elif kind == 4:
            for i in range(stride):
                if i >= channels:
                    a, c = row[i - channels], previous[i - channels]
                else:
                    a = c = 0
                b = previous[i]
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                row[i] = (row[i] + (a if pa <= pb and pa <= pc else (b if pb <= pc else c))) & 0xFF
        elif kind != 0:
            raise ValueError(f'unknown PNG filter {kind}')
        out += row
        previous = row
    return width, height, channels, bytes(out)


def _opaque_rgb(width, height, channels, pixels, name):
    if channels == 3:
        return pixels
    if pixels[3::4] != b'\xff' * (width * height):
        raise Evidence(f'{name} is not fully opaque')
    rgb = bytearray(width * height * 3)
    for c in range(3):
        rgb[c::3] = pixels[c::4]
    return bytes(rgb)


# --- evidence ---------------------------------------------------------------------------

def _load_json(path, label, kind=dict):
    path = Path(path)
    if not path.is_file():
        raise Evidence(f'{label} is missing')
    try:
        data = json.loads(path.read_text())
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise Evidence(f'{label} is not valid JSON ({error})') from None
    if not isinstance(data, kind):
        raise Evidence(f"{label} must be {'an object' if kind is dict else 'a list'}")
    return data


def _read_log(results, name):
    path = Path(results) / name
    if not path.is_file():
        raise Evidence(f'{name} is missing')
    try:
        text = path.read_text()
    except (OSError, UnicodeDecodeError) as error:
        raise Evidence(f'{name} is unreadable ({error})') from None
    if not text.strip():
        raise Evidence(f'{name} is empty')
    return text


def parse_outcomes(items, probe):
    """Validate --outcome step=value items; return (outcomes, problems)."""
    allowed = PRECONDITIONS + CHECKS + (('control',) if probe == 'css' else ())
    outcomes, problems, seen = {}, [], set()
    for item in items:
        if not isinstance(item, str) or item.count('=') != 1:
            problems.append(f'malformed outcome {item!r}')
            continue
        name, value = item.split('=')
        if name in seen:
            problems.append(f'duplicate outcome {name!r}')
            continue
        seen.add(name)
        if name not in allowed:
            problems.append(f'unexpected outcomes: {name!r}')
            continue
        if value not in OUTCOME_VALUES:
            problems.append(f'unknown outcome value {name}={value!r}')
            continue
        outcomes[name] = value
    absent = [name for name in allowed if name not in seen]
    if absent:
        problems.append(f'missing outcomes: {absent}')
    return outcomes, problems


def _check_record(record, probe):
    problems = []
    if record.get('probe') != probe:
        problems.append(f"the build record records probe {record.get('probe')} for probe {probe}")
    changed = record.get('changed')
    if not (isinstance(changed, list) and len(changed) == 1 and isinstance(changed[0], str)):
        problems.append('the build record must name exactly one changed file')
    elif not CHANGED_FILE[probe].fullmatch(changed[0]):
        problems.append(f'the changed file {changed[0]} does not fit probe {probe}')
    digests = [record.get('sourceDigest'), record.get('targetDigest')]
    if not all(isinstance(d, str) and HEX64.fullmatch(d) for d in digests) or digests[0] == digests[1]:
        problems.append('the build record needs two different SHA-256 tree digests')
    if not record.get('source') or not record.get('target') or record.get('source') == record.get('target'):
        problems.append('the build record needs distinct source and target paths')
    if 'commit' not in record:
        problems.append('the build record has no commit field')
    commit, current = record.get('commit'), os.environ.get('GITHUB_SHA')
    if current is not None:
        # In CI the record must name exactly the commit of this job.
        if not SHA40.fullmatch(current):
            problems.append(f'GITHUB_SHA is set but is not a commit SHA: {current!r}')
        elif commit != current:
            problems.append(f'the build record commit {commit!r} is not the current commit {current}')
    elif commit is not None and not (isinstance(commit, str) and SHA40.fullmatch(commit)):
        problems.append(f'the build record commit {commit!r} is not a commit SHA')
    return problems


def _diagnostics(log):
    return [match.group(1) or match.group(0) for match in DIAGNOSTIC.finditer(log)]


def _one_diagnostic(name, log):
    found = _diagnostics(log)
    if len(found) != 1:
        raise Evidence(f'{name} must hold exactly one error diagnostic, found {len(found)}: {found}')
    return found[0]


def _chunks(probe, results, record, should_fail):
    log = _read_log(results, 'chunks.log')
    passed = bool(CHUNK_PASS.search(log))
    if not should_fail:
        if not passed or _diagnostics(log):
            raise Evidence('chunks.log does not show a passing run')
        return
    if passed:
        raise Evidence('chunks.log contradicts its failure: it also reports a verified inventory')
    message = _one_diagnostic('chunks.log', log)
    if probe == 'lazy':
        if not EAGER_DIAGNOSTIC.fullmatch(message):
            raise Evidence(f'chunks did not report the eager embedding import on /olympus/iris: {message}')
        return
    expected = ['assets: /' + record['changed'][0]]
    match = CHUNK_MISMATCH.fullmatch(message)
    if not match or sorted(item.strip() for item in match.group(1).split(', ')) != expected:
        raise Evidence(f'chunk mismatch {message!r} is not exactly {expected}')


def _lazy(results, should_fail):
    log = _read_log(results, 'lazy.log')
    passed = bool(LAZY_PASS.search(log))
    if not should_fail:
        if not passed or _diagnostics(log):
            raise Evidence('lazy.log does not show a passing run')
        return
    if passed:
        raise Evidence('lazy.log contradicts its failure: it also reports a passing run')
    message = _one_diagnostic('lazy.log', log)
    if not LAZY_DIAGNOSTIC.fullmatch(message):
        raise Evidence(f'lazy did not report one initial embedding request on /olympus/iris: {message}')


def _screenshots(probe, results, reference_doc, should_fail, verdict):
    reference = reference_doc['routes']
    shots = Path(results) / 'screenshots'
    status = _load_json(shots / 'status.json', 'screenshots/status.json')
    routes_doc = _load_json(shots / 'routes.json', 'screenshots/routes.json')
    rows = routes_doc.get('routes')
    if not isinstance(rows, dict) or not all(isinstance(v, dict) for v in rows.values()):
        raise Evidence('screenshots/routes.json must hold an object of route objects')
    for field, kind in (('phase', str), ('outcome', str), ('changed', list), ('captured', list)):
        if not isinstance(status.get(field), kind):
            raise Evidence(f'screenshots/status.json field {field} must be a {kind.__name__}')
    missing, extra = sorted(reference.keys() - rows.keys()), sorted(rows.keys() - reference.keys())
    if missing or extra:
        raise Evidence(f'screenshots/routes.json has missing rows {missing} and extra rows {extra}')
    if sorted(status['captured']) != sorted(rows):
        raise Evidence('status.captured does not list exactly the observed rows')
    changed, used = compare_routes(reference_doc, routes_doc)
    if status.get('accepted_raster_variants', {}) != used:
        raise Evidence('status.accepted_raster_variants differs from recomputed exact matches')
    for name, digest in used.items():
        path = shots / f'{name}.png'
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise Evidence(f'{name}: missing or invalid reviewed raster PNG')
    if sorted(status['changed']) != changed:
        # Keep going: the recomputed set is checked against the probe below as well.
        verdict['problems'].append(f"status.changed {sorted(status['changed'])} differs from the recomputed {changed}")
    if not should_fail:
        if (status['phase'], status['outcome']) != ('done', 'passed') or changed:
            raise Evidence(f"screenshots passed but status is {status['phase']}/{status['outcome']} "
                           f'with changes {changed}')
        return
    if (status['phase'], status['outcome']) != ('compare', 'failed') or not str(
            status.get('error') or '').startswith('SystemExit: Visual/route mismatch'):
        raise Evidence(f"screenshots stopped at {status['phase']}/{status['outcome']}: {status.get('error')}")
    library = sorted(k for k in reference if k.startswith(LIBRARY_ROWS))
    if library != sorted(LIBRARY_KEYS):
        raise Evidence(f'the reference Library rows {library} are not exactly the eight contract rows')
    want = sorted(LIBRARY_KEYS if probe == 'title' else DISCONNECTED_KEYS)
    if changed != want:
        raise Evidence(f'routes differ from the reference in {changed}, expected exactly {want}')
    if probe == 'title':
        for key in want:
            if rows[key] != dict(reference[key], title=TITLE_PREFIX + reference[key]['title']):
                raise Evidence(f'{key} is not its reference row with the title prefix')
        return
    verdict['pixels'] = {}
    for key in want:
        ref, obs = reference[key], rows[key]
        for label, row in (('reference', ref), ('observed', obs)):
            if not (isinstance(row.get('sha256'), str) and HEX64.fullmatch(row['sha256'])):
                raise Evidence(f"{key}: the {label} row hash {row.get('sha256')!r} is not a SHA-256")
        if {k: v for k, v in obs.items() if k != 'sha256'} != {k: v for k, v in ref.items() if k != 'sha256'}:
            raise Evidence(f'{key} changed beyond its image')
        if not (isinstance(obs.get('sha256'), str) and obs['sha256'] != ref.get('sha256')):
            raise Evidence(f'{key} image hash did not change')
        decoded = {}
        for role, digest in (('expected', ref['sha256']), ('observed', obs['sha256']), ('diff', None)):
            path = shots / 'diff' / f'{key}.{role}.png'
            if not path.is_file():
                raise Evidence(f'{key}.{role}.png is missing')
            data = path.read_bytes()
            try:
                width, height, channels, pixels = read_png(data)
            except ValueError as error:
                raise Evidence(f'{key}.{role}.png: {error}') from None
            if role != 'diff' and hashlib.sha256(data).hexdigest() != digest:
                raise Evidence(f'{key}: the {role} PNG does not match the '
                               f"{'reference' if role == 'expected' else 'observed route'}")
            if (width, height) != (ref.get('width'), ref.get('height')):
                raise Evidence(f'{key}.{role}.png is {width}x{height}, expected {ref.get("width")}x{ref.get("height")}')
            decoded[role] = (width, height, channels, pixels)
        a = _opaque_rgb(*decoded['expected'], f'{key}.expected.png')
        b = _opaque_rgb(*decoded['observed'], f'{key}.observed.png')
        width, height, channels, diff = decoded['diff']
        if channels != 4:
            raise Evidence(f'{key}.diff.png must be RGBA')
        expected_diff = bytearray(width * height * 4)
        expected_diff[3::4] = b'\xff' * (width * height)
        for c in range(3):
            expected_diff[c::4] = bytes(abs(x - y) for x, y in zip(a[c::3], b[c::3]))
        if bytes(expected_diff) != diff:
            raise Evidence(f'{key}.diff.png is not the absolute RGB difference of expected and observed')
        pixels = sum(1 for i in range(0, len(a), 3) if a[i:i + 3] != b[i:i + 3])
        if not pixels:
            raise Evidence(f'{key}: expected and observed pixels are identical')
        verdict['pixels'][key] = pixels


def judge(probe, outcomes, results, reference_path, record_path, problems=()):
    """Classify a probe run. outcomes maps step names to GitHub step outcomes."""
    results = Path(results)
    verdict = dict(probe=probe, outcomes=dict(outcomes), problems=list(problems), commit=os.environ.get('GITHUB_SHA'),
                   expectedFailures=sorted(EXPECTED_FAILURES.get(probe, ())), build=None)
    if probe not in PROBES:
        verdict['problems'].append(f'unknown probe {probe!r}')
        verdict['verdict'] = 'inconclusive'
        return verdict
    failed_pre = sorted(k for k in PRECONDITIONS + (('control',) if probe == 'css' else ())
                        if k in outcomes and outcomes[k] != 'success')
    if failed_pre:
        verdict['problems'].append(f'preconditions not successful: {failed_pre}')
    try:
        record = _load_json(record_path, 'probe-build.json') if record_path else None
        if record is None:
            raise Evidence('probe-build.json is missing')
        verdict['build'] = record
        verdict['problems'] += _check_record(record, probe)
    except Evidence as error:
        verdict['problems'].append(str(error))
        record = None
    unfinished = [c for c in CHECKS if outcomes.get(c) not in ('success', 'failure')]
    if unfinished:
        verdict['problems'].append(f'checks without a terminal result: {unfinished}')
    if verdict['problems']:
        verdict['verdict'] = 'inconclusive'
        return verdict
    expected = EXPECTED_FAILURES[probe]
    failed = {c for c in CHECKS if outcomes[c] == 'failure'}
    verdict['failedChecks'] = sorted(failed)
    if failed - expected:
        verdict['problems'].append(f'unexpected failures {sorted(failed - expected)}')
    elif failed and failed != expected:
        verdict['problems'].append(f'expected failures missing: {sorted(expected - failed)}')
    try:
        reference = _load_json(reference_path, 'the screenshot reference')
        if not isinstance(reference.get('routes'), dict):
            raise Evidence('the screenshot reference has no routes object')
        reviewed_variants(reference)
    except (Evidence, ValueError) as error:
        verdict['problems'].append(str(error))
        reference = None
    for check, run in (('chunks', lambda f: _chunks(probe, results, record, f)),
                       ('lazy', lambda f: _lazy(results, f)),
                       ('screenshots', lambda f: _screenshots(probe, results, reference, f, verdict))):
        if check == 'screenshots' and reference is None:
            continue
        try:
            run(outcomes[check] == 'failure')
        except Evidence as error:
            verdict['problems'].append(str(error))
    if verdict['problems']:
        verdict['verdict'] = 'inconclusive'
    elif not failed:
        verdict['verdict'] = 'escaped'
        verdict['problems'].append(f'no expected check failed; expected {sorted(expected)}')
    else:
        verdict['verdict'] = 'detected'
    return verdict


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    m = sub.add_parser('mutate')
    m.add_argument('--probe', required=True)
    m.add_argument('--dist', required=True)
    m.add_argument('--target', required=True)
    m.add_argument('--record', required=True, type=Path)
    j = sub.add_parser('judge')
    j.add_argument('--probe', required=True)
    j.add_argument('--results', required=True, type=Path)
    j.add_argument('--reference', required=True, type=Path)
    j.add_argument('--record', type=Path)
    j.add_argument('--outcome', action='append', default=[], help='step=outcome')
    args = parser.parse_args(argv)
    if args.command == 'mutate':
        record = mutate(args.probe, args.dist, args.target, os.environ.get('GITHUB_WORKSPACE'))
        args.record.parent.mkdir(parents=True, exist_ok=True)
        args.record.write_text(json.dumps(record, indent=2, sort_keys=True) + '\n')
        if os.environ.get('GITHUB_ENV'):
            with open(os.environ['GITHUB_ENV'], 'a') as env:
                print(f"RHEA_DIST={record['target']}", file=env)
        print(json.dumps(record, sort_keys=True))
        return 0
    target = args.results / 'probe-verdict.json'
    args.results.mkdir(parents=True, exist_ok=True)
    if target.is_symlink() or target.is_file():
        target.unlink()
    code = None
    try:
        outcomes, problems = parse_outcomes(args.outcome, args.probe)
        verdict = judge(args.probe, outcomes, args.results, args.reference, args.record, problems)
    except Exception as error:  # a programming error: record it, never as success
        verdict = dict(probe=args.probe, verdict='inconclusive', outcomes=None, build=None,
                       problems=[f'internal error {type(error).__name__}: {error}'],
                       traceback=traceback.format_exc())
        code = 2
    # Writing may raise; an unwritable destination fails the step loudly.
    target.write_text(json.dumps(verdict, indent=2, sort_keys=True) + '\n')
    line = f"Probe {args.probe}: {verdict['verdict']}" + (
        '' if not verdict['problems'] else ' — ' + '; '.join(verdict['problems']))
    print(line)
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as summary:
            print(line, file=summary)
    if code is None:
        code = 0 if verdict['verdict'] == 'detected' else 1
    return code


if __name__ == '__main__':
    sys.exit(main())
