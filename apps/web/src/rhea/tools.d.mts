// The typed catalog uses only the existing request and JSON transport.
export function request(endpoint: string, options?: RequestInit): Promise<Response>;
export function json(endpoint: string, options?: RequestInit): Promise<unknown>;
