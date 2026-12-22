"""Exercise the built Operations Center with a synthetic reader."""

from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect

PRIMARY = '00000000-0000-4000-8000-000000000001'
BACKUP = '00000000-0000-4000-8000-000000000002'
OLDER = '00000000-0000-4000-8000-000000000003'
TOPIC = '00000000-0000-4000-8000-000000000004'
RUN = '00000000-0000-4000-8000-000000000005'
WHEN = 1796126400000


def operation(id=PRIMARY, **changes):
    return dict({
        'id': id, 'runId': RUN, 'module': 'telegram', 'kind': 'inventory',
        'origin': 'primary', 'state': 'running', 'coverage': 'partial',
        'processed': 3, 'pages': 2, 'version': 1, 'view': 'b1c1',
        'createdAt': WHEN, 'updatedAt': WHEN, 'actions': ['pause', 'cancel'],
    }, **changes)


class Operations:
    def __init__(self):
        self.primary = operation(prior=dict(runId=RUN, count=2, pages=1))
        self.backup = operation(BACKUP, origin='backup', state='waiting_telegram', actions=['pause', 'cancel'],
                                waitUntil=WHEN + 60_000)
        self.older = operation(OLDER, state='completed', actions=[], coverage='verified',
                               storage=dict(status='read_only', format=2))
        self.posts = []
        self.queries = []
        self.conflict = False
        self.start_fault = False
        self.reader_error = None
        self.topic = None
        self.primary_visible = True

    def __call__(self, action, route, request):
        if action != 'operations':
            return False
        if request.method == 'POST':
            command = request.post_data_json
            self.posts.append(command)
            name = command['action']
            if name == 'start':
                if self.start_fault:
                    self.start_fault = False
                    route.fulfill(status=503, json={'error': 'unavailable'})
                    return True
                if 'topicId' in command:
                    self.topic = operation(TOPIC, topicId=command['topicId'], state='completed',
                                           coverage='empty', processed=0, pages=1, view='b1', actions=[])
                    item = self.topic
                else:
                    item = self.primary if command['origin'] == 'primary' else self.backup
            else:
                assert command['id'] == PRIMARY and command['runId'] == RUN
                state, actions = {
                    'pause': ('paused', ['resume', 'cancel']), 'resume': ('running', ['pause', 'cancel']),
                    'cancel': ('cancelled', ['retry', 'dismiss']), 'retry': ('running', ['pause', 'cancel']),
                    'dismiss': ('cancelled', []),
                }[name]
                self.primary.update(state=state, actions=actions, version=self.primary['version'] + 1)
                if name == 'dismiss':
                    self.primary_visible = False
                item = self.primary
            route.fulfill(json={'operation': item})
            return True
        query = parse_qs(urlsplit(request.url).query)
        self.queries.append(query)
        if 'page' in query:
            item = self.topic if query['id'] == [TOPIC] else self.primary
            assert query['runId'] == [RUN]
            if self.conflict:
                self.conflict = False
                self.primary.update(version=self.primary['version'] + 1, view='b2c1')
                route.fulfill(status=409, json={'error': 'conflict'})
                return True
            assert query['view'] == [item['view']]
            index, = query['page']
            forum = dict(channelId='41', next=None)
            if 'topicId' in item:
                page = dict(state='forum_page', forum=dict(forum, topicId=item['topicId'], posts=[]))
            else:
                title = 'Synthetic topic ' + query['view'][0] + '/' + index
                page = dict(state='forum_topics', forum=dict(forum, topics=[dict(id=int(index)+7, title=title)]))
            route.fulfill(json={'operation': item, 'page': page})
        elif self.reader_error:
            route.fulfill(status=503 if self.reader_error == 'unavailable' else 409,
                          json={'error': self.reader_error})
        elif query:
            assert query == {'offset': ['20']}
            route.fulfill(json={'active': 2, 'operations': [self.older], 'next': None})
        else:
            operations = [self.primary, self.backup] if self.primary_visible else [self.backup]
            if self.topic:
                operations.append(self.topic)
            active = sum(x['state'] in ('running', 'waiting_telegram') for x in operations)
            route.fulfill(json={'active': active, 'operations': operations, 'next': 20})
        return True


def open_center(page, base, path='/olympus'):
    page.goto(base + path, wait_until='load')
    toggle = page.get_by_role('button', name='Operações (2)', exact=True)
    toggle.focus()
    toggle.press('Enter')
    dialog = page.get_by_role('dialog', name='Central de Operações')
    expect(dialog).to_be_visible()
    expect(dialog.get_by_role('heading', name='Primary topic inventory · Running')).to_be_visible()
    return dialog


def controls(s, base, reader, snapshot=None):
    page = s.page
    dialog = open_center(page, base)
    first = dialog.locator('[data-list] > li').first
    expect(dialog.get_by_role('status')).to_have_text('2 active · 1 waiting · 0 recoverable · 0 failed')
    expect(first.get_by_role('progressbar')).to_be_visible()
    if snapshot is not None:
        snapshot('running', dialog)
    reader.start_fault = True
    start = dialog.get_by_role('button', name='Scan primary topics')
    start.click()
    expect(start).to_be_enabled()
    start.click()
    expect(start).to_be_enabled()
    first_start, retry = reader.posts
    assert first_start == retry and first_start['origin'] == 'primary'
    backup = dialog.get_by_role('button', name='Scan backup topics')
    backup.click()
    expect(backup).to_be_enabled()
    assert reader.posts[-1]['origin'] == 'backup' and reader.posts[-1]['key'] != retry['key']
    for action, state in [('Pause', 'Paused'), ('Resume', 'Running'), ('Cancel', 'Cancelled'), ('Retry', 'Running')]:
        first.get_by_role('button', name=action, exact=True).focus()
        first.get_by_role('button', name=action, exact=True).press('Enter')
        expect(first.get_by_role('heading', name='Primary topic inventory · ' + state)).to_be_visible()
        assert reader.posts[-1] == {'action': action.lower(), 'id': PRIMARY, 'runId': RUN}
    first.get_by_role('button', name='Cancel', exact=True).click()
    first.get_by_role('button', name='Dismiss', exact=True).click()
    expect(dialog.get_by_role('heading', name='Primary topic inventory · Cancelled')).to_have_count(0)
    assert reader.posts[-1] == {'action': 'dismiss', 'id': PRIMARY, 'runId': RUN}
    page.keyboard.press('Escape')
    expect(dialog).to_be_hidden()
    expect(page.locator('[data-operations-center] [data-open]')).to_be_focused()
    s.assert_clean()


def results(s, base, reader, snapshot=None):
    page = s.page
    dialog = open_center(page, base, '/olympus/arquivos')
    first = dialog.locator('[data-list] > li').first
    first.locator('summary').click()
    first.get_by_role('button', name='View results').click()
    expect(first.get_by_role('list', name='Stored inventory results')).to_contain_text(
        'Previously confirmed · Synthetic topic b1c1/0')
    reader.conflict = True
    first.get_by_role('button', name='Show more results').click()
    expect(dialog.get_by_role('status')).to_have_text(
        'The results changed. Showing the current results from the first page.')
    expect(first.get_by_text('Synthetic topic b1c1/0', exact=False)).to_have_count(0)
    first.get_by_role('button', name='View results').click()
    expect(first.get_by_text('Synthetic topic b2c1/0', exact=False)).to_be_visible()
    first.get_by_role('button', name='Show more results').click()
    expect(first.get_by_role('list', name='Stored inventory results')).to_contain_text(
        'Current traversal · Synthetic topic b2c1/1')
    pages = [(q['view'][0], q['page'][0]) for q in reader.queries if 'page' in q]
    assert pages == [('b1c1', '0'), ('b1c1', '1'), ('b2c1', '0'), ('b2c1', '1')], pages
    first.get_by_role('button', name='Scan publications in Synthetic topic b2c1/0').click()
    topic = dialog.locator('[data-list] > li').filter(has_text='Topic inventory · Completed')
    expect(topic).to_be_visible()
    assert reader.posts[-1]['topicId'] == 7 and reader.posts[-1]['origin'] == 'primary'
    topic.locator('summary').click()
    topic.get_by_role('button', name='View results').click()
    expect(topic.get_by_text('No records in this verified scope.')).to_be_visible()
    dialog.get_by_role('button', name='Show older operations').click()
    expect(dialog.get_by_role('button', name='Show older operations')).to_be_hidden()
    older = dialog.locator('[data-list] > li').filter(has_text='Primary topic inventory · Completed')
    older.locator('summary').click()
    expect(older.get_by_text('exported for rollback, read-only', exact=False)).to_be_visible()
    assert older.locator('[data-action]').count() == 0
    reader.primary.update(state='waiting_connector', version=reader.primary['version'] + 1)
    page.clock.run_for(3600)
    expect(first.get_by_role('heading', name='Primary topic inventory · Waiting connector')).to_be_visible()
    expect(older).to_be_visible()
    if snapshot is not None:
        snapshot('results', dialog)
    s.assert_clean()


def published(s, base, reader):
    page = s.page
    dialog = open_center(page, base)
    page.evaluate("""() => document.dispatchEvent(new CustomEvent('rhea:published-collection-status', {
        detail: {
            sources: [{ origin: 'primary', indexed: true, historyPending: true }],
            operations: [{ type: 'registry', origin: 'primary', state: 'waiting_connector', records: 2 }],
            synthetic: true,
        },
    }))""")
    section = dialog.get_by_role('region', name='Published collection')
    expect(section.get_by_text('Primary archive (A) · Published · Registry reconciliation pending')).to_be_visible()
    expect(section.get_by_text('Registry reconciliation · Primary · Waiting connector · 2 records')).to_be_visible()
    expect(dialog.get_by_role('button', name='Scan primary topics')).to_be_hidden()
    reader.reader_error = 'unsupported_reader'
    page.evaluate("dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))")
    expect(dialog.get_by_role('status')).to_have_text('Inventory controls are unavailable on this reader.')
    expect(section).to_be_visible()
    s.assert_clean()


def unavailable(s, base, reader):
    page = s.page
    dialog = open_center(page, base)
    reader.reader_error = 'unavailable'
    page.evaluate("dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))")
    expect(dialog.get_by_role('status')).to_have_text('The operation list is temporarily unavailable.')
    reader.reader_error = 'unsupported_reader'
    page.clock.run_for(16000)
    expect(page.locator('[data-operations-center]')).to_be_hidden()
    # The dialog's close event can perform one final refresh before polling stops.
    page.wait_for_load_state('networkidle')
    count = len(reader.queries)
    page.clock.run_for(60000)
    assert len(reader.queries) == count
    s.assert_clean()


def held_read(s, base, reader, transition):
    page = s.page
    dialog = open_center(page, base)
    first = dialog.locator('[data-list] > li').first
    first.locator('summary').click()
    page.evaluate("""() => {
        const fetcher = window.fetch;
        window.fetch = async (url, options) => {
            if (!String(url).includes('/operations?') || !String(url).includes('page=')) {
                return fetcher(url, options);
            }
            window.fetch = fetcher;
            const response = await fetcher(url, options);
            const data = await response.json();
            return new Promise(resolve => {
                window.releaseInventory = () => resolve(Response.json(data));
                document.documentElement.dataset.inventoryHeld = 'true';
            });
        };
    }""")
    first.get_by_role('button', name='View results').click()
    expect(page.locator('html')).to_have_attribute('data-inventory-held', 'true')
    if transition == 'close':
        page.keyboard.press('Escape')
        expect(dialog).to_be_hidden()
        page.get_by_role('button', name='Operações (2)', exact=True).click()
        expect(dialog).to_be_visible()
    else:
        page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))")
        count = len(reader.queries)
        page.clock.run_for(36000)
        assert len(reader.queries) == count
    page.evaluate("async () => { releaseInventory(); await new Promise(resolve => requestAnimationFrame(resolve)); }")
    expect(first.get_by_role('button', name='View results')).to_be_enabled()
    expect(first.get_by_role('list', name='Stored inventory results').locator('li')).to_have_count(0)
    if transition != 'close':
        page.evaluate("dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))")
    first.get_by_role('button', name='View results').click()
    expect(first.get_by_text('Synthetic topic b1c1/0', exact=False)).to_be_visible()
    s.assert_clean()


def check_operations(harness, viewport, *, lifecycle=True, snapshot=None):
    for case in (controls, results, published, unavailable):
        reader = Operations()
        with harness.scenario('Operations Center ' + case.__name__, viewport, api=reader) as scenario:
            if case in (controls, results):
                case(scenario, harness.base, reader, snapshot)
            else:
                case(scenario, harness.base, reader)
    if lifecycle:
        for transition in ('close', 'restore'):
            reader = Operations()
            with harness.scenario('Operations Center ' + transition, viewport, api=reader) as scenario:
                held_read(scenario, harness.base, reader, transition)
