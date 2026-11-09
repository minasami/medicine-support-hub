/**
 * Appwrite permission-string rules used by claim and contribution tests.
 * Label identifiers are alphanumeric. User and team ids use Appwrite's
 * custom-id charset: start with a letter or digit, then letters, digits,
 * period, hyphen, or underscore, at most 36 characters.
 */
import assert from "node:assert/strict";

export const LABEL_ID = /^[A-Za-z0-9]+$/;
export const RESOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;

const PERMISSION = /^(read|update|delete|create)\("([^"]*)"\)$/;

export function permissionRoleError(permission) {
  const match = String(permission).match(PERMISSION);
  if (!match) return `unparseable permission: ${permission}`;
  const role = match[2];
  if (role === "any" || role === "guests" || role === "users") return null;
  if (role === "users/verified" || role === "users/unverified") return null;

  const label = role.match(/^label:(.*)$/);
  if (label) return LABEL_ID.test(label[1]) ? null : `invalid label identifier: ${label[1]}`;

  const user = role.match(/^user:([^/]+)(?:\/(verified|unverified))?$/);
  if (user) return RESOURCE_ID.test(user[1]) ? null : `invalid user id: ${user[1]}`;

  const team = role.match(/^team:([^/]+)(?:\/([^/]+))?$/);
  if (team) {
    if (!RESOURCE_ID.test(team[1])) return `invalid team id: ${team[1]}`;
    if (team[2] && !RESOURCE_ID.test(team[2])) return `invalid team role: ${team[2]}`;
    return null;
  }

  const member = role.match(/^member:(.+)$/);
  if (member) return RESOURCE_ID.test(member[1]) ? null : `invalid member id: ${member[1]}`;

  return `unknown role: ${role}`;
}

export function assertAppwritePermissions(permissions) {
  assert.ok(Array.isArray(permissions), "permissions must be an array");
  for (const permission of permissions) {
    const error = permissionRoleError(permission);
    assert.equal(error, null, `${permission} — ${error}`);
  }
}
