import type { Api, UpdateState } from "../shared/types";

type FullApi = Api & { onNavigate(cb: (page: string) => void): () => void; getUpdateState(): Promise<UpdateState> };

declare global {
  interface Window { api: FullApi }
}

export const api: FullApi = window.api;
