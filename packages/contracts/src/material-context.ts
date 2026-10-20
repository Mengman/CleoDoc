export interface MaterialContextChunk {
  readonly chunkId: string;
  readonly content: string;
}

export interface MaterialChunkContext {
  readonly sourceId: string;
  readonly sourceTitle: string;
  readonly targetChunkId: string;
  readonly chunks: readonly MaterialContextChunk[];
}
