import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findPilot: vi.fn(),
  updatePilot: vi.fn(),
  findPermissions: vi.fn(),
  editor: { id: 1, email: "staff@example.com", permissions: ["users"] },
}));

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.mock("@/lib/server-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server-auth")>()),
  requirePermission: async () => ({ ok: true, token: "token", user: mocks.editor }),
}));
vi.mock("@/lib/database", () => ({ default: {} }));
vi.mock("@/lib/models", () => ({
  models: {
    Pilot: { findByPk: mocks.findPilot, findOne: vi.fn() },
    Permission: { findAll: mocks.findPermissions },
  },
}));

import { PUT } from "./route";

describe("PUT /api/admin/users for someone with more access than the editor", () => {
  const editPilot = async (
    fields: Record<string, unknown>,
    { permissions = ["admin"], status = 1 } = {},
  ) => {
    const values: Record<string, unknown> = { id: 42, email: "Boss@Example.com", status };
    mocks.findPilot.mockResolvedValue({
      get: (key: string) => values[key],
      update: mocks.updatePilot,
    });
    mocks.findPermissions.mockResolvedValue(permissions.map((name) => ({ name })));
    return PUT(
      new Request("http://localhost/api/admin/users", {
        method: "PUT",
        body: JSON.stringify({ id: 42, ...fields }),
      }),
    );
  };

  beforeEach(() => {
    mocks.editor.permissions = ["home", "users"];
    mocks.updatePilot.mockReset().mockResolvedValue(undefined);
  });

  it.each([
    ["changing a Super Admin's email", { email: "other@example.com" }, {}],
    ["rejecting a Super Admin", { status: 2 }, {}],
    ["deactivating a Super Admin", { status: 3 }, {}],
    ["rejecting an inactive Super Admin", { status: 2 }, { status: 3 }],
    ["changing a permissions manager's email", { email: "other@example.com" }, { permissions: ["home", "permissions"] }],
  ])("refuses %s", async (_case, fields, target) => {
    const response = await editPilot(fields, target);
    expect(response.status).toBe(403);
    expect((await response.json()).message).toContain("permissions you don't have");
    expect(mocks.updatePilot).not.toHaveBeenCalled();
  });

  it.each([
    ["other details, sent along with an unchanged email and status", { name: "New Name", email: "boss@example.com", status: 1 }, {}],
    ["other details of someone inactive", { name: "New Name", status: 3 }, { status: 3 }],
    ["reactivation", { status: 1 }, { status: 3 }],
    ["the decision on an application", { status: 2 }, { status: 0 }],
    ["a pilot without permissions", { email: "other@example.com", status: 3 }, { permissions: [] }],
    ["someone with the same permissions", { email: "other@example.com" }, { permissions: ["home", "users"] }],
  ])("allows %s", async (_case, fields, target) => {
    expect((await editPilot(fields, target)).status).toBe(200);
    expect(mocks.updatePilot).toHaveBeenCalledWith(fields);
  });

  it("allows a Super Admin to change another one", async () => {
    mocks.editor.permissions = ["admin"];
    expect((await editPilot({ email: "other@example.com", status: 3 })).status).toBe(200);
    expect(mocks.updatePilot).toHaveBeenCalledOnce();
  });
});
