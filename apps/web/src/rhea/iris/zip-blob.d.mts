export declare function blobCrc(blob: Blob, signal?: AbortSignal): Promise<number>;
export declare function storedZip(entries: { name: string; blob: Blob; crc: number }[], createdAt: number): Blob;
