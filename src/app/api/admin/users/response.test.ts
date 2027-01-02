import { expect, it, vi } from "vitest";

vi.mock("@/lib/server-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server-auth")>()),
  requirePermission: async () => ({
    ok: true,
    token: "token",
    user: { id: 1, email: "staff@example.com", permissions: ["users"] },
  }),
}));
// The real models without a connection: as JSON, a record has every column.
vi.mock("@/lib/database", async () => {
  const { Sequelize } = await import("sequelize");
  return { default: new Sequelize({ dialect: "postgres", logging: false }) };
});

import { models } from "@/lib/models";
import { PUT } from "./route";

it("saves a user without answering with their password hash", async () => {
  const password = "$2b$10$made.up.hash.for.this.test";
  const pilot = models.Pilot.build(
    { id: 42, name: "Old Name", email: "pilot@example.com", password, status: 1 },
    { isNewRecord: false },
  );
  vi.spyOn(models.Pilot, "findByPk").mockResolvedValue(pilot);
  const save = vi.spyOn(pilot, "save").mockResolvedValue(pilot);

  const response = await PUT(
    new Request("http://localhost/api/admin/users", {
      method: "PUT",
      body: JSON.stringify({ id: 42, name: "New Name" }),
    }),
  );
  const answer = await response.text();

  expect(JSON.parse(answer)).toMatchObject({ success: true });
  expect(pilot.name).toBe("New Name");
  expect(save).toHaveBeenCalledOnce();
  expect(answer).not.toContain(password);
});
