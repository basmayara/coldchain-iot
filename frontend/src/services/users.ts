import { api } from "../lib/api";
import { asArray } from "../lib/array";
import type { Role, User } from "../types";

export interface UserInput {
  username: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  role: Role;
  is_active?: boolean;
  password?: string;
}

export async function listUsers(): Promise<User[]> {
  return asArray<User>(await api.get("/users/", { page_size: 500 }));
}

export function createUser(input: UserInput): Promise<User> {
  return api.post<User>("/users/", input);
}

export function updateUser(id: number, input: Partial<UserInput>): Promise<User> {
  return api.patch<User>(`/users/${id}/`, input);
}

export function deleteUser(id: number) {
  return api.delete(`/users/${id}/`);
}
