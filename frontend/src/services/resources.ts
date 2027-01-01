import { api } from "../lib/api";
import { asArray } from "../lib/array";
import type { Agency, City, Resource, ResourceKind } from "../types";

export interface ResourceInput {
  name: string;
  kind: ResourceKind;
  location?: string;
  description?: string;
  capacity?: string;
  device?: number | null;
  agency?: number | null;
  product?: string;
  exposure_limit_minutes?: number | null;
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

export async function listCities(): Promise<City[]> {
  return asArray<City>(await api.get("/cities/", { page_size: 500 }));
}
export async function listAgencies(): Promise<Agency[]> {
  return asArray<Agency>(await api.get("/agencies/", { page_size: 500 }));
}
export const createCity = (input: { code: string; name: string }) => api.post<City>("/cities/", input);
export const createAgency = (input: { code: string; name: string; city: number; address: string }) =>
  api.post<Agency>("/agencies/", input);
export const deleteCity = (id: number) => api.delete(`/cities/${id}/`);
export const deleteAgency = (id: number) => api.delete(`/agencies/${id}/`);
