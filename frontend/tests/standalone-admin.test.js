import assert from "node:assert/strict";
import test from "node:test";
import { homeForRole, safeUser } from "../src/auth/standaloneAccess.js";

const admin = { _id: "admin-id", username: "platform-admin", email: "admin@example.test", role: "ADMIN" };
const owner = { _id: "owner-id", username: "shop-owner", email: "owner@example.test", role: "OWNER", shopId: "shop-id" };

test("standalone mode rejects platform-admin renderer state and redirects it to sign-in", () => {
  assert.equal(safeUser(admin, admin, true), null);
  assert.equal(homeForRole("ADMIN", true), "/login");
});

test("standalone mode retains shop-owner rendering and backup navigation", () => {
  assert.deepEqual(safeUser(owner, { ...owner, shopName: "Synthetic shop" }, true), {
    _id: owner._id,
    username: owner.username,
    email: owner.email,
    avatar: undefined,
    role: "OWNER",
    shopName: "Synthetic shop",
  });
  assert.equal(homeForRole("OWNER", true), "/owner");
});

test("hosted mode keeps platform-admin role routing intact", () => {
  assert.equal(safeUser(admin, admin, false).role, "ADMIN");
  assert.equal(homeForRole("ADMIN", false), "/admin/shops");
});
