import assert from "node:assert/strict";
import test from "node:test";
import { getAccess } from "./lib/access.ts";

for (const [name, user, role, error, status] of [
  ["anonymous", null, true, null, 401],
  ["ordinary", {id:"u"}, false, null, 403],
  ["missing profile", {id:"u"}, undefined, null, 403],
  ["string flag", {id:"u"}, "true", null, 403],
  ["profile error", {id:"u"}, true, {}, 403],
  ["superadmin", {id:"u"}, true, null, 200],
]) {
  test(name, async () => {
    const client = {
      auth: { getUser: async () => ({data:{user}}) },
      from(table) { assert.equal(table, "profiles"); return this; },
      select(field) { assert.equal(field, "is_superadmin"); return this; },
      eq(field, id) { assert.equal(field, "id"); assert.equal(id, "u"); return this; },
      single: async () => ({data: role === undefined ? null : {is_superadmin:role}, error}),
    };
    const result = await getAccess(client);
    assert.equal(result.status, status);
    assert.equal(result.client, status === 200 ? client : undefined);
  });
}
