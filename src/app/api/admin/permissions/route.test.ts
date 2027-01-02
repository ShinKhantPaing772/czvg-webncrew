import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actor = vi.hoisted(() => ({ id: 7, email: "staff@example.com", permissions: [] as string[] }));
vi.mock("@/lib/server-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server-auth")>()),
  requirePermission: async () => ({ ok: true, token: "token", user: actor }),
}));

import sequelize from "@/lib/database";
import { models } from "@/lib/models";
import { DELETE, POST, PUT } from "./route";

const URL = "http://localhost/api/admin/permissions";
const send = (method: string, body: unknown) => new Request(URL, { method, body: JSON.stringify(body) });
const setPermissions = (id: number, permissions: string[]) => PUT(send("PUT", { id, permissions }));
const giveRole = (id: number, role: string) => POST(send("POST", { email: `pilot${id}@example.com`, role }));
const removeAccess = (id: number) => DELETE(new Request(`${URL}?id=${id}`, { method: "DELETE" }));

const transaction = { LOCK: { UPDATE: "UPDATE" } };
let statuses: Record<number, number>;
let superAdmins: number[];

describe("Super Admin access", () => {
  beforeEach(() => {
    statuses = { 1: 1, 2: 1, 3: 1, 7: 1 };
    superAdmins = [1, 2];
    vi.spyOn(sequelize, "transaction").mockImplementation((async (run: (t: unknown) => unknown) => run(transaction)) as never);
    vi.spyOn(models.Permission, "findAll").mockImplementation((async () => superAdmins.map((userid) => ({ userid }))) as never);
    vi.spyOn(models.Permission, "destroy").mockResolvedValue(1);
    vi.spyOn(models.Permission, "bulkCreate").mockResolvedValue([]);
    vi.spyOn(models.Pilot, "findAll").mockImplementation((async ({ where }: { where: { id: number[] } }) =>
      where.id.map((id) => ({ status: statuses[id] }))) as never);
    vi.spyOn(models.Pilot, "findByPk").mockImplementation((async (id: number) => ({ id })) as never);
    vi.spyOn(models.Pilot, "findOne").mockImplementation((async ({ where }: { where: { logic: string } }) =>
      ({ id: Number(where.logic.match(/\d+/)?.[0]) })) as never);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  const expectNoChange = () => {
    expect(models.Permission.destroy).not.toHaveBeenCalled();
    expect(models.Permission.bulkCreate).not.toHaveBeenCalled();
  };

  describe("for staff who only manage permissions", () => {
    beforeEach(() => { actor.permissions = ["home", "permissions"]; });

    it.each([
      ["give it to themselves", () => setPermissions(7, ["admin"])],
      ["give it to someone as a role", () => giveRole(3, "super_admin")],
      ["change a Super Admin's permissions", () => setPermissions(1, ["home"])],
      ["replace a Super Admin's role", () => giveRole(1, "pirep_manager")],
      ["remove a Super Admin", () => removeAccess(1)],
    ])("cannot %s", async (_action, change) => {
      const response = await change();
      expect(response.status).toBe(403);
      expect((await response.json()).message).toContain("Only a Super Admin");
      expectNoChange();
    });

    it("still manage everyone else", async () => {
      expect((await setPermissions(3, ["home", "pireps"])).status).toBe(200);
      expect(models.Permission.destroy).toHaveBeenCalledWith({ where: { userid: 3 }, transaction });
      expect(models.Permission.bulkCreate).toHaveBeenCalledWith(
        [{ name: "home", userid: 3 }, { name: "pireps", userid: 3 }],
        { transaction },
      );
      expect((await giveRole(3, "route_manager")).status).toBe(200);
      expect((await removeAccess(3)).status).toBe(200);
    });
  });

  describe("for a Super Admin", () => {
    beforeEach(() => { actor.permissions = ["admin"]; });

    it("can be given, changed and removed while another active one remains", async () => {
      expect((await setPermissions(3, ["admin"])).status).toBe(200);
      expect((await setPermissions(1, ["home"])).status).toBe(200);
      expect((await removeAccess(1)).status).toBe(200);
    });

    it.each([
      ["removing them", () => removeAccess(1)],
      ["changing their permissions", () => setPermissions(1, ["home"])],
      ["giving them another role", () => giveRole(1, "admin")],
    ])("keeps the last active one when %s", async (_action, change) => {
      statuses[2] = 3; // the other Super Admin's account is inactive
      const response = await change();
      expect(response.status).toBe(409);
      expect((await response.json()).message).toContain("only active Super Admin");
      expectNoChange();
    });

    it("counts Super Admins under a lock, so two cannot remove each other at once", async () => {
      await removeAccess(1);
      expect(models.Permission.findAll).toHaveBeenCalledWith(
        expect.objectContaining({ where: { name: "admin" }, transaction, lock: "UPDATE" }),
      );
    });
  });
});
