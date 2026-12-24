export const host: Readonly<{
  api: string;
  publishedCollectionRoute?: boolean;
  arca?: boolean;
  header: string;
  storage: string;
  tools: string;
  name: string;
  context: string;
  home: string;
  homeLabel: string;
  title: string;
  intro: string;
}>;

export function apiPath(action: string): string;
export function headerName(suffix: string): string;
export function pageTitle(page?: string): string;
