import type { AccessControl } from '../types';

export function normalizeAccessControl(
  input?: Partial<AccessControl> | null,
): AccessControl {
  const allowedUsers = Array.isArray(input?.allowedUsers)
    ? input!.allowedUsers.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
  const allowedGroups = Array.isArray(input?.allowedGroups)
    ? input!.allowedGroups.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

  const uniqueUsers = Array.from(new Set(allowedUsers.map((item) => item.trim())));
  const uniqueGroups = Array.from(new Set(allowedGroups.map((item) => item.trim())));

  return {
    isPublic: input?.isPublic ?? true,
    allowedUsers: uniqueUsers,
    allowedGroups: uniqueGroups,
  };
}
