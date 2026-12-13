import { driveClient } from '../gdrive/api.mjs';
import { activityChange, dailyReport, localDay, readActivity } from './journal.mjs';

const dates = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const number = new Intl.NumberFormat('pt-BR');
const actionTitles = {
  'iris-drive': 'Ilustrações no Meu Drive', zip: 'Download do ZIP solicitado',
  move: 'Movimentação no Meu Drive', undo: 'Desfazer movimentação', organize: 'Organização por artista',
  'workspace-move': 'Movimentação na pasta de trabalho',
};
const traits = {
  confirmed: 'Confirmado', failed: 'Falha', skipped: 'Já estava no destino', requested: 'Solicitado',
};

const make = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
const amount = (value, one, many) => number.format(value) + ' ' + (value === 1 ? one : many);

function details(action) {
  const row = document.createElement('li');
  const block = document.createElement('details');
  const confirmed = action.receipts.filter(receipt => receipt.result === 'confirmed');
  const files = confirmed.reduce((count, receipt) => count + Number(!receipt.folder), 0);
  const folders = confirmed.length - files;
  const failures = action.receipts.filter(receipt => receipt.result === 'failed').length;
  const already = action.receipts.filter(receipt => receipt.result === 'skipped').length;
  const requested = action.receipts.filter(receipt => receipt.result === 'requested')
    .reduce((sum, receipt) => sum + receipt.count, 0);
  const summary = [dates.format(action.updatedAt), actionTitles[action.type],
    files && amount(files, 'arquivo', 'arquivos'), folders && amount(folders, 'pasta', 'pastas'),
    requested && amount(requested, 'arquivo solicitado', 'arquivos solicitados'),
    failures && amount(failures, 'falha', 'falhas'), already && amount(already, 'já no destino', 'já no destino'),
  ].filter(Boolean).join(' · ');
  block.append(make('summary', summary));
  if (action.label) block.append(make('p', action.label));
  if (action.scheduledAt) block.append(make('p', 'Horário programado ' + dates.format(action.scheduledAt)));
  if (action.type === 'iris-drive') {
    const groups = new Map();
    for (const receipt of confirmed) groups.set(receipt.to, (groups.get(receipt.to) ?? 0) + 1);
    const destinations = document.createElement('ul');
    for (const [path, count] of groups) destinations.append(make('li', path + ' · ' + amount(count, 'ilustração', 'ilustrações')));
    block.append(destinations);
  }
  const receipts = document.createElement('ul');
  for (const receipt of action.receipts) {
    receipts.append(make('li', [dates.format(receipt.at), traits[receipt.result], receipt.name,
      receipt.from && receipt.to ? receipt.from + ' → ' + receipt.to : receipt.to || receipt.from,
      receipt.note].filter(Boolean).join(' · ')));
  }
  block.append(receipts);
  row.append(block);
  return row;
}

for (const panel of document.querySelectorAll('[data-activity]')) {
  const scope = panel.dataset.activity;
  const iris = scope === 'iris';
  const status = panel.querySelector('[data-activity-status]');
  const list = panel.querySelector('[data-activity-list]');
  const period = panel.querySelector('[data-activity-period]');
  const reference = panel.querySelector('[data-activity-date]');
  if (reference) reference.value = reference.max = localDay(Date.now());
  const table = panel.querySelector('[data-activity-table]');
  const download = panel.querySelector('[data-activity-export]');
  let account = '';
  let revision = 0;
  let report = [];

  async function refresh() {
    const current = ++revision;
    try {
      const connected = account ? await readActivity(scope, account) : { actions: [], days: {} };
      const browser = await readActivity(scope);
      if (current !== revision) return;
      const actions = [...connected.actions, ...browser.actions].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 100);
      status.textContent = actions.length
        ? 'Última atividade em ' + dates.format(actions[0].updatedAt) + '. Histórico deste navegador.'
        : 'Sem atividades registradas neste navegador.';
      list.replaceChildren(...actions.map(details));
      if (!iris) return;
      const date = reference.value ? new Date(reference.value + 'T12:00:00') : new Date();
      report = dailyReport(connected.days, period.value, date);
      table.hidden = !account;
      download.disabled = !account || !report.length;
      table.tBodies[0].replaceChildren(...report.map(item => {
        const row = document.createElement('tr');
        const day = make('th', item.day.split('-').reverse().join('/'));
        day.scope = 'row';
        row.append(day, make('td', number.format(item.count)));
        return row;
      }));
    } catch { if (current === revision) status.textContent = 'Não foi possível ler o histórico deste navegador.'; }
  }

  document.addEventListener(activityChange, event => {
    if (event.detail.scope === scope && (!event.detail.account || event.detail.account === account)) void refresh();
  });
  document.addEventListener('rhea:activity-account', event => {
    account = event.detail.account ?? '';
    void refresh();
  });
  period?.addEventListener('change', () => void refresh());
  reference?.addEventListener('change', () => void refresh());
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
