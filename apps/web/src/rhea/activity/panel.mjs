import { driveClient } from '../gdrive/api.mjs';
import { activityChange, dailyReport, localDay, readActivity } from './journal.mjs';

const dates = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const dayOnly = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' });
const hourOnly = new Intl.DateTimeFormat('pt-BR', { timeStyle: 'short' });
const number = new Intl.NumberFormat('pt-BR');
const pageSize = 12;
const actionTitles = {
  'iris-drive': 'Ilustrações no Meu Drive', zip: 'Download do ZIP solicitado',
  move: 'Movimentação no Meu Drive', undo: 'Desfazer movimentação', organize: 'Organização por artista',
  'workspace-move': 'Movimentação na pasta de trabalho',
  'iris-duplicates': 'Duplicatas enviadas à lixeira', 'iris-trash': 'Envio à lixeira',
};
const traits = { confirmed: 'Confirmado', failed: 'Falha', skipped: 'Já estava no destino', requested: 'Solicitado' };

const make = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
const amount = (value, one, many) => number.format(value) + ' ' + (value === 1 ? one : many);
const title = action => actionTitles[action.type] ?? 'Atividade';
const searchable = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
const pathFor = receipt => receipt.from && receipt.to ? receipt.from + ' → ' + receipt.to : receipt.to || receipt.from;

function actionMatch(action, words) {
  if (!words.length) return true;
  const text = [title(action), action.label, ...action.receipts.flatMap(receipt =>
    [receipt.name, receipt.from, receipt.to, receipt.note, traits[receipt.result]])].map(searchable).join(' ');
  return words.every(word => text.includes(word));
}

function appendDetails(cell, action) {
  if (action.label) cell.append(make('p', action.label));
  if (action.scheduledAt) cell.append(make('p', 'Horário programado ' + dates.format(action.scheduledAt)));
  if (action.type === 'iris-drive') {
    const groups = new Map();
    for (const receipt of action.receipts) {
      if (receipt.result === 'confirmed' && receipt.to) groups.set(receipt.to, (groups.get(receipt.to) ?? 0) + (receipt.count ?? 1));
    }
    if (groups.size) {
      const destinations = document.createElement('ul');
      for (const [path, count] of groups) destinations.append(make('li', path + ' · ' + amount(count, 'ilustração', 'ilustrações')));
      cell.append(make('h3', 'Pastas atualizadas'), destinations);
    }
  }
  const receipts = document.createElement('ul');
  for (const receipt of action.receipts) {
    receipts.append(make('li', [hourOnly.format(receipt.at), traits[receipt.result], receipt.name,
      pathFor(receipt), receipt.note].filter(Boolean).join(' · ')));
  }
  cell.append(make('h3', 'Arquivos e pastas'), receipts);
}

function resultLabels(action) {
  let files = 0, folders = 0, failures = 0, already = 0, requested = 0;
  for (const receipt of action.receipts) {
    if (receipt.result === 'confirmed') {
      if (receipt.folder) folders += receipt.count ?? 1;
      else files += receipt.count ?? 1;
    }
    if (receipt.result === 'failed') failures++;
    if (receipt.result === 'skipped') already++;
    if (receipt.result === 'requested') requested += receipt.count ?? 1;
  }
  const totals = [
    ['confirmed', files, 'arquivo confirmado', 'arquivos confirmados'],
    ['confirmed', folders, 'pasta confirmada', 'pastas confirmadas'],
    ['failed', failures, 'falha', 'falhas'],
    ['skipped', already, 'já no destino', 'já no destino'],
    ['requested', requested, 'download solicitado', 'downloads solicitados'],
  ];
  return totals.filter(([, count]) => count > 0).map(([result, count, one, many]) => {
    const label = make('span', amount(count, one, many));
    label.className = 'activity-result';
    label.dataset.result = result;
    return label;
  });
}

function actionRows(action, expanded) {
  const row = document.createElement('tr');
  const cell = document.createElement('td');
  const time = make('time', dayOnly.format(action.updatedAt));
  time.dateTime = new Date(action.updatedAt).toISOString();
  time.append(make('span', hourOnly.format(action.updatedAt)));
  cell.append(time);

  const heading = document.createElement('th');
  heading.scope = 'row';
  const toggle = make('button', title(action));
  const indicator = make('span', '');
  indicator.setAttribute('aria-hidden', 'true');
  toggle.append(indicator);
  toggle.className = 'activity-open';
  toggle.type = 'button';
  heading.append(toggle);
  const result = document.createElement('td');
  result.append(...resultLabels(action));
  row.append(cell, heading, result);

  const detail = document.createElement('tr');
  detail.className = 'activity-detail';
  const body = document.createElement('td');
  body.colSpan = 3;
  detail.append(body);
  const paint = () => {
    const open = expanded.has(action.id);
    detail.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    indicator.textContent = open ? ' ▾' : ' ▸';
    if (open && !body.childNodes.length) appendDetails(body, action);
  };
  toggle.addEventListener('click', () => {
    if (expanded.has(action.id)) expanded.delete(action.id);
    else expanded.add(action.id);
    paint();
  });
  paint();
  return [row, detail];
}

function mount(panel) {
  const scope = panel.dataset.activity;
  const collection = panel.hasAttribute('data-activity-collection');
  const iris = scope === 'iris';
  const get = id => panel.querySelector('[data-activity-' + id + ']');
  const status = get('status'), list = get('list'), search = get('search'), type = get('type'), sort = get('sort');
  const pages = get('pages'), pageNumber = get('page-number'), prev = get('prev'), next = get('next');
  const period = get('period'), reference = get('date'), table = get('table'), download = get('export');
  const dayStatus = get('day-status'), total = get('total');
  const expanded = new Set();
  if (reference) reference.value = reference.max = localDay(Date.now());
  let account = '', revision = 0, page = 0, ascending = false;
  let actions = [], days = {}, report = [];

  function paintActions() {
    const words = searchable(search.value).trim().split(/\s+/).filter(Boolean);
    const filtered = actions.filter(action => (!type.value || action.type === type.value) && actionMatch(action, words));
    if (ascending) filtered.reverse();
    const max = Math.max(1, Math.ceil(filtered.length / pageSize));
    page = Math.min(page, max - 1);
    pages.hidden = max === 1;
    prev.disabled = page === 0;
    next.disabled = page + 1 >= max;
    pageNumber.textContent = 'Página ' + number.format(page + 1) + ' de ' + number.format(max);
    const rows = filtered.slice(page * pageSize, (page + 1) * pageSize).flatMap(action => actionRows(action, expanded));
    if (!rows.length) {
      const row = document.createElement('tr');
      const empty = make('td', actions.length ? 'Nenhuma atividade corresponde aos filtros.' : 'Nenhuma atividade registrada.');
      empty.colSpan = 3;
      row.append(empty);
      rows.push(row);
    }
    list.replaceChildren(...rows);
  }

  function paintDaily() {
    if (!iris) return;
    const day = reference.value ? new Date(reference.value + 'T12:00:00') : new Date();
    report = account ? dailyReport(days, period.value, day) : [];
    table.hidden = download.disabled = !report.length;
    dayStatus.textContent = report.length ? ''
      : account ? 'Nenhum dia disponível no período.' : 'Conecte o Meu Drive para consultar os totais desta conta.';
    table.tBodies[0].replaceChildren(...report.map(item => {
      const row = document.createElement('tr');
      const day = make('th', item.day.split('-').reverse().join('/'));
      day.scope = 'row';
      row.append(day, make('td', number.format(item.count)));
      return row;
    }));
    total.textContent = number.format(report.reduce((sum, day) => sum + day.count, 0));
  }

  async function refresh() {
    const current = ++revision;
    try {
      const [connected, browser] = await Promise.all([
        account ? readActivity(scope, account) : { actions: [], days: {} }, readActivity(scope),
      ]);
      if (current !== revision) return;
      actions = [...connected.actions, ...browser.actions]
        .filter(action => !collection || action.area === 'iris-collection')
        .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 100);
      days = connected.days;
      const selected = type.value;
      type.replaceChildren(new Option('Todas', ''), ...[...new Set(actions.map(action => action.type))]
        .map(value => new Option(actionTitles[value] ?? 'Atividade', value)));
      if ([...type.options].some(item => item.value === selected)) type.value = selected;
      status.textContent = actions.length
        ? 'Última atividade em ' + dates.format(actions[0].updatedAt) + '. Histórico deste navegador.'
        : 'Sem atividades registradas neste navegador.';
      paintActions();
      paintDaily();
    } catch {
      if (current === revision) status.textContent = 'Não foi possível ler o histórico deste navegador.';
    }
  }

  const filter = () => { page = 0; paintActions(); };
  search.addEventListener('input', filter);
  type.addEventListener('change', filter);
  prev.addEventListener('click', () => { page--; paintActions(); });
  next.addEventListener('click', () => { page++; paintActions(); });
  sort.addEventListener('click', () => {
    ascending = !ascending;
    sort.closest('th').setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
    sort.querySelector('span').textContent = ascending ? '↑' : '↓';
    filter();
  });
  for (const button of panel.querySelectorAll('[data-activity-view]')) {
    button.addEventListener('click', () => {
      for (const view of panel.querySelectorAll('[data-activity-view]')) view.setAttribute('aria-pressed', String(view === button));
      for (const section of panel.querySelectorAll('[data-activity-page]')) section.hidden = section.dataset.activityPage !== button.dataset.activityView;
    });
  }

  document.addEventListener(activityChange, event => {
    if (event.detail.scope === scope && (!event.detail.account || event.detail.account === account)) void refresh();
  });
  document.addEventListener('rhea:activity-account', event => {
    account = event.detail.account ?? '';
    expanded.clear();
    void refresh();
  });
  period?.addEventListener('change', paintDaily);
  reference?.addEventListener('change', paintDaily);
  download?.addEventListener('click', () => {
    if (!report.length) return;
    const body = '\uFEFFData;Ilustrações confirmadas no Drive\r\n' + report.map(row => row.day + ';' + row.count).join('\r\n');
    const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'iris-' + (period.value === 'month' ? 'mensal' : 'semanal') + '-' + report[0].day + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  if (iris) driveClient().session().then(session => {
    account = session.connected ? session.account : '';
    return refresh();
  }).catch(() => {});
  void refresh();
}

for (const panel of document.querySelectorAll('[data-activity]')) mount(panel);
