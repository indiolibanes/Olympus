// The home screens are written in Portuguese; a double tap (or double click) on an
// empty part of the page switches them to English and back, as on the public site.
// Text that is not in the table stays as written.
import { gather, mountHomeMotion, scatter } from './home-motion';

const english: Record<string, string> = {
  'Olá, eu sou a Rhea.': "Hi, I'm Rhea.",
  'Suas bibliotecas digitais em um só lugar.': 'Your digital libraries in one place.',
  'A RHEA cuida das suas bibliotecas digitais: arquivos do Google Drive e do MEGA, ilustrações da Íris, a biblioteca e a nuvem do Telegram, os backups do Scrinium e o cofre rápido da Arca. Ela vive no Olympus, o workspace que reúne tudo.':
    'RHEA looks after your digital libraries: Google Drive and MEGA files, Íris illustrations, the Telegram library and cloud, Scrinium backups and the Arca quick vault. She lives in Olympus, the workspace that brings it all together.',
  'Olympus é um workspace autohospedado para organizar bibliotecas privadas. Ele reúne arquivos do Google Drive e do MEGA, descobertas da Íris, publicações e armazenamento no Telegram e backups cifrados do Scrinium, além da Arca para guardar senhas e arquivos pequenos, com um servidor MCP para assistentes que você autoriza.':
    'Olympus is a self-hosted workspace for organizing private libraries. It brings together Google Drive and MEGA files, Íris discoveries, Telegram publishing and storage and Scrinium encrypted backups, plus Arca for passwords and small files, with an MCP server for the assistants you authorize.',
  'Entrar': 'Sign in',
  'Início do Olympus': 'Olympus home',
  'Conhecer a RHEA': 'Meet RHEA',
  'Baixar APK para Android (alpha)': 'Download the Android APK (alpha)',
  'As ferramentas exigem login e autorização do responsável.': "The tools require sign-in and the owner's authorization.",
  'Módulos': 'Modules',
  'Descoberta visual, reconhecimento de personagens e arquivos ZIP organizados por artista.':
    'Visual discovery, character recognition and ZIP files organized by artist.',
  'Organize a pasta autorizada e, com um consentimento separado, consulte o Meu Drive.':
    'Organize the authorized folder and, with separate consent, browse My Drive.',
  'Explore pastas compartilhadas em modo somente leitura.': 'Browse shared folders, read only.',
  'Biblioteca catalogada e armazenamento em fóruns privados, com publicação controlada.':
    'Catalogued library and storage in private forums, with controlled publishing.',
  'Nuvem': 'Cloud',
  'Tópicos de um fórum privado do Telegram usados como pastas de armazenamento.':
    'Topics of a private Telegram forum used as storage folders.',
  'Cópias cifradas do cofre do Obsidian no Google Drive.': 'Encrypted copies of the Obsidian vault in Google Drive.',
  'Senhas, chaves e arquivos pequenos, cifrados no navegador, sem instalar nada.':
    'Passwords, keys and small files, encrypted in the browser, with nothing to install.',
  'Assistentes via MCP': 'Assistants via MCP',
  'Princípios': 'Principles',
  'Seus dados, sua infraestrutura': 'Your data, your infrastructure',
  'Você implanta o Olympus na própria conta. Ele não guarda seus arquivos em um serviço de terceiros.':
    'You deploy Olympus to your own account. It does not keep your files in a third-party service.',
  'Permissão explícita': 'Explicit permission',
  'Cada assistente recebe um acesso revogável, com ferramentas e escopo que você escolhe.':
    'Each assistant gets revocable access, with the tools and scope you choose.',
  'Ação controlada': 'Controlled action',
  'Publicações e organizações têm prévia e aprovação antes de qualquer escrita.':
    'Publishing and organizing are previewed and approved before anything is written.',
  'Olympus é software de código aberto sob licença MIT.': 'Olympus is open source software under the MIT license.',
  ', a face do projeto, vive no Olympus.': ', the face of the project, lives in Olympus.',
  'Em desenvolvimento': 'In development',
  'O MEGA ainda está no forno': 'MEGA is still in the oven',
  'Este módulo está indisponível por enquanto. Ele chega assim que passar nos testes.':
    'This module is unavailable for now. It arrives once it passes the tests.',
  'Toque na Sophia para espiar o código.': 'Tap Sophia to peek at the code.',
  'Voltar ao Olympus': 'Back to Olympus',
  'Pular para o conteúdo': 'Skip to content',
  'Operações': 'Operations',
  'Abrir o MEGA oficial ↗': 'Open official MEGA ↗',
  'RHEA, Íris, Scrinium, Arca e Nuvem': 'RHEA, Íris, Scrinium, Arca and Cloud',
};

const key = 'rhea.lang';
const interactive = 'a, button, input, textarea, select, summary, label, pre, code, [contenteditable]';
const originals = new Map<Text, string>();
let current = 'pt';
let lastAt = -Infinity;

function apply(next: string) {
  current = next;
  document.documentElement.lang = next === 'en' ? 'en' : 'pt-BR';
  if (next === 'en') {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const written = node.data;
      const translated = english[written.trim()];
      if (translated === undefined) continue;
      originals.set(node, written);
      node.data = written.replace(written.trim(), translated);
    }
  } else {
    for (const [node, written] of originals) node.data = written;
    originals.clear();
  }
  for (const node of document.querySelectorAll<HTMLElement>('[aria-label]')) {
    const written = node.dataset.pt ?? node.getAttribute('aria-label') ?? '';
    if (english[written] === undefined) continue;
    node.dataset.pt = written;
    node.setAttribute('aria-label', next === 'en' ? english[written] : written);
  }
}

function toggle() {
  const now = performance.now();
  if (now - lastAt < 700) return;
  lastAt = now;
  getSelection()?.removeAllRanges();
  scatter();
  apply(current === 'en' ? 'pt' : 'en');
  gather();
  try { localStorage.setItem(key, current); } catch { /* The choice just lasts for this page. */ }
}

const onBackground = (event: Event) => !event.defaultPrevented && event.target instanceof Element &&
  !event.target.closest(interactive);

addEventListener('dblclick', event => { if (onBackground(event)) toggle(); });
// Touch browsers do not all report dblclick: two quick, nearby taps count too.
let start: { x: number; y: number; at: number } | undefined;
let tapped: { x: number; y: number; at: number } | undefined;
addEventListener('pointerdown', event => {
  start = event.pointerType !== 'mouse' && event.isPrimary && onBackground(event)
    ? { x: event.clientX, y: event.clientY, at: event.timeStamp } : undefined;
}, { passive: true });
addEventListener('pointercancel', () => { start = tapped = undefined; }, { passive: true });
addEventListener('pointerup', event => {
  if (!start) return;
  const here = { x: event.clientX, y: event.clientY, at: event.timeStamp };
  const tap = here.at - start.at < 350 && Math.hypot(here.x - start.x, here.y - start.y) < 16;
  start = undefined;
  if (tap && tapped && here.at - tapped.at < 350 && Math.hypot(here.x - tapped.x, here.y - tapped.y) < 40) {
    tapped = undefined;
    toggle();
  } else tapped = tap ? here : undefined;
}, { passive: true });

try { if (localStorage.getItem(key) === 'en') apply('en'); } catch { /* Stays in Portuguese. */ }

mountHomeMotion();
