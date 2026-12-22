export interface FavoriteViewport {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A complete, reusable drawing. Model data stays in the share-link encoding. */
export interface DrawingFavorite {
  schemaVersion: 1;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  model: string;
  nodes: number;
  elements: number;
  viewer: Record<string, unknown>;
  drawing: {
    units: Record<string, unknown>;
    numberStyle: string;
    axisConvention: string;
  };
  viewport?: FavoriteViewport;
}
