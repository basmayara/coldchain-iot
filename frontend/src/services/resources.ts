import { api } from "../lib/api";
import { asArray } from "../lib/array";
import type { Resource, ResourceKind } from "../types";

export interface ResourceInput {
  name: string;
  kind: ResourceKind;
  location?: string;
  description?: string;
  capacity?: string;
  device?: number | null;
  is_active?: boolean;
}

export async function listResources(): Promise<Resource[]> {
  return asArray<Resource>(await api.get("/resources/", { page_size: 500 }));
}

export function createResource(input: ResourceInput): Promise<Resource> {
  return api.post<Resource>("/resources/", input);
}

export function updateResource(id: number, input: Partial<ResourceInput>): Promise<Resource> {
  return api.patch<Resource>(`/resources/${id}/`, input);
}

export function deleteResource(id: number) {
  return api.delete(`/resources/${id}/`);
}
