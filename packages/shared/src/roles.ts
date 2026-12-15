/** Rôles d'un utilisateur au sein d'un producteur (cahier des charges, M1). */
export const ROLES = ['owner', 'grower', 'packer', 'driver', 'customer', 'accountant'] as const;
export type Role = (typeof ROLES)[number];

/** Rôles internes à la ferme (accès à la production). */
export const STAFF_ROLES: readonly Role[] = ['owner', 'grower', 'packer', 'driver'];

export function canManageCatalog(role: Role): boolean {
  return role === 'owner' || role === 'grower';
}
