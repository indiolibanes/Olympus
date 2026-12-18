import { createRoot, type Root } from 'react-dom/client';

const reasons = {
  deleted: 'Publicação marcada como excluída na origem, sem original disponível para a Íris.',
  deleted_available: 'Publicação marcada como excluída na origem. Ative a inclusão de excluídas para tentar baixar o original.',
  restricted: 'Publicação restrita na origem.',
  unknown_rating: 'Classificação desconhecida.',
  missing_original: 'A fonte não disponibilizou o arquivo original.',
  invalid_original: 'O endereço do original não é aceito pela Íris.',
  unsupported_format: 'O formato do original não é suportado.',
  adult_filter: 'Ocultada pelo filtro de conteúdo adulto ou sensível.',
  ai_filter: 'Ocultada pelo filtro de ilustrações marcadas como IA na origem.',
  file_limit: 'O original excede o limite de 60 MB por arquivo.',
};

type Omission = {
  reason: keyof typeof reasons;
  postId?: number;
  name?: string;
  page?: string;
};

export function mountOmissionsList(container: HTMLElement) {
  let root: Root | undefined;

  return (items: Omission[]) => {
    if (!root && !items.length) return;
    root ??= createRoot(container);
    root.render(items.map((item, index) => {
      const label = item.postId ? `#${item.postId}` : item.name;
      return (
        <li key={`${label}:${index}`}>
          {item.page ? <a href={item.page} target="_blank" rel="noopener noreferrer">{label}</a> : label}
          {' · ' + reasons[item.reason]}
        </li>
      );
    }));
  };
}
