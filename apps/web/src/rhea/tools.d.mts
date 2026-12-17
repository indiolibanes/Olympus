// Keep the typed interface bound to the existing transport.
export { openOnDrive } from './drive-tools';
export function request(endpoint: string, options?: RequestInit): Promise<Response>;
export function json(endpoint: string, options?: RequestInit): Promise<unknown>;
