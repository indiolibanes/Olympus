"""Negative controls for the UI safety net: mutate a disposable build, then classify the run.

A probe run is red whether or not the probe was caught, so red alone proves nothing.
`mutate` copies the build outside the checkout, applies exactly one change and records
both trees. `judge` reads every step outcome and the saved evidence and writes
probe-verdict.json with one of three verdicts:

- detected: preconditions passed, exactly the expected checks failed, each for the
  expected reason, and every other check passed;
- escaped: preconditions passed and no expected check failed;
- inconclusive: anything else (a failed precondition, an unexpected failure, a partial
  detection, a wrong reason or missing evidence).

`judge` exits 0 only for detected. The job stays red in every probe run because the
mutated checks fail; an escaped probe is red because `judge` fails.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import sys
from pathlib import Path

PROBES = ('css', 'chunk', 'title', 'lazy')
CHECKS = ('chunks', 'lazy', 'screenshots')
EMBEDDING = 'image-catalog-embedding'
LIBRARY = 'rhea/library/index.html'
IRIS = 'rhea/iris/index.html'
# Checks expected to fail for each probe; the others must pass.
EXPECTED_FAILURES = {
    'css': {'chunks', 'screenshots'},
    'chunk': {'chunks'},
    'title': {'screenshots'},
    'lazy': {'chunks', 'lazy'},
}
TITLE_PREFIX = 'Probe - '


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


def _read(path):
    path = Path(path)
    return path.read_text(errors='replace') if path.is_file() else None


def _json(path):
    text = _read(path)
    return None if text is None else json.loads(text)


def _chunk_mismatches(log):
    match = re.search(r'Chunk inventory mismatch: ([^\n]+)', log or '')
    return sorted(item.strip() for item in match.group(1).split(', ')) if match else None


def _reasons(probe, record, results, reference):
    """Return a list of problems with the evidence for the expected failures."""
    problems = []
    chunks_log = _read(results / 'chunks.log')
    lazy_log = _read(results / 'lazy.log')
    status = _json(results / 'screenshots/status.json')
    changed_file = record['changed'][0]
    expected = EXPECTED_FAILURES[probe]
    if 'chunks' in expected:
        if chunks_log is None:
            problems.append('chunks.log is missing')
        elif probe == 'lazy':
            if not re.search(rf'/rhea/iris/ eager /_astro/{EMBEDDING}\.[^\s]+\.js', chunks_log):
                problems.append('chunks did not report the eager embedding import on /rhea/iris')
        elif _chunk_mismatches(chunks_log) != ['assets: /' + changed_file]:
            problems.append(f'chunk mismatch {_chunk_mismatches(chunks_log)} is not exactly /{changed_file}')
    if 'lazy' in expected:
        if lazy_log is None:
            problems.append('lazy.log is missing')
        elif not re.search(rf"\('initial /rhea/iris', '{EMBEDDING}', 1, ", lazy_log):
            problems.append('lazy did not report one initial embedding request on /rhea/iris')
    if 'screenshots' in expected:
        if status is None:
            problems.append('screenshots/status.json is missing')
        elif status.get('phase') != 'compare' or status.get('outcome') != 'failed':
            problems.append(f"screenshots stopped at {status.get('phase')} ({status.get('error')})")
        else:
            changed = set(status.get('changed') or ())
            routes = _json(results / 'screenshots/routes.json')
            if probe == 'css':
                want = {k for k in reference if k.startswith('rhea-library--disconnected--')}
                if changed != want or len(want) != 2:
                    problems.append(f'css changed {sorted(changed)}, expected {sorted(want)}')
                for key in sorted(want):
                    for role in ('expected', 'observed', 'diff'):
                        if not (results / f'screenshots/diff/{key}.{role}.png').is_file():
                            problems.append(f'missing {key}.{role}.png')
            else:
                want = {k for k in reference if k.startswith('rhea-library--')}
                if changed != want or not want:
                    problems.append(f'title changed {sorted(changed)}, expected {sorted(want)}')
                elif routes is None:
                    problems.append('screenshots/routes.json is missing')
                else:
                    rows = routes['routes']
                    for key in sorted(want):
                        if rows.get(key) != dict(reference[key], title=TITLE_PREFIX + reference[key]['title']):
                            problems.append(f'{key} differs beyond its title')
    return problems


def judge(probe, outcomes, results, reference_path, record_path):
    """Classify a probe run. outcomes maps step names to GitHub step outcomes."""
    results = Path(results)
    verdict = dict(probe=probe, outcomes=outcomes, expectedFailures=sorted(EXPECTED_FAILURES.get(probe, ())),
                   problems=[], commit=os.environ.get('GITHUB_SHA'))
    record = _json(record_path) if record_path else None
    verdict['build'] = record
    pre = {k: v for k, v in outcomes.items() if k not in CHECKS}
    failed_pre = sorted(k for k, v in pre.items() if v != 'success')
    if probe not in PROBES:
        verdict['problems'].append(f'unknown probe {probe!r}')
    if failed_pre:
        verdict['problems'].append(f'preconditions not successful: {failed_pre}')
    if record is None:
        verdict['problems'].append('probe-build.json is missing')
    elif probe in PROBES and (record.get('probe') != probe or len(record.get('changed') or ()) != 1):
        verdict['problems'].append('the build record does not describe exactly one change for this probe')
    missing = [c for c in CHECKS if outcomes.get(c) not in ('success', 'failure')]
    if missing:
        verdict['problems'].append(f'checks without a result: {missing}')
    if verdict['problems']:
        verdict['verdict'] = 'inconclusive'
        return verdict
    expected = EXPECTED_FAILURES[probe]
    failed = {c for c in CHECKS if outcomes[c] == 'failure'}
    verdict['failedChecks'] = sorted(failed)
    if not failed & expected:
        verdict['verdict'] = 'escaped'
        verdict['problems'].append(f'no expected check failed; expected {sorted(expected)}')
        return verdict
    if failed != expected:
        verdict['problems'].append(f'failed checks {sorted(failed)} differ from expected {sorted(expected)}')
    reference = json.loads(Path(reference_path).read_text())['routes']
    verdict['problems'] += _reasons(probe, record, results, reference)
    verdict['verdict'] = 'inconclusive' if verdict['problems'] else 'detected'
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
    outcomes = dict(item.split('=', 1) for item in args.outcome)
    verdict = judge(args.probe, outcomes, args.results, args.reference, args.record)
    args.results.mkdir(parents=True, exist_ok=True)
    (args.results / 'probe-verdict.json').write_text(json.dumps(verdict, indent=2, sort_keys=True) + '\n')
    line = f"Probe {args.probe}: {verdict['verdict']}" + (
        '' if not verdict['problems'] else ' — ' + '; '.join(verdict['problems']))
    print(line)
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as summary:
            print(line, file=summary)
    return 0 if verdict['verdict'] == 'detected' else 1


if __name__ == '__main__':
    sys.exit(main())
