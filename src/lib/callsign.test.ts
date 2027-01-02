import { col, fn, Op, where as sqlWhere } from "sequelize";
import { describe, expect, it, vi } from "vitest";
import {
  CALLSIGN_PATTERN,
  CallsignPoolExhaustedError,
  findActiveCallsignOwner,
  generateUniqueCallsign,
  REJECTED_PILOT_STATUS,
} from "./callsign";

describe("callsign helpers", () => {
  it("checks case-insensitive callsign ownership excluding rejected pilots", async () => {
    const findOne = vi.fn().mockResolvedValue(null);

    await findActiveCallsignOwner({ findOne }, "China Southern 123VG", 42);

    expect(findOne).toHaveBeenCalledWith({
      where: {
        [Op.and]: [
          sqlWhere(fn("lower", col("callsign")), "china southern 123vg"),
          { status: { [Op.ne]: REJECTED_PILOT_STATUS } },
          { id: { [Op.ne]: 42 } },
        ],
      },
    });
  });

  it("generates a valid unique callsign and skips occupied numbers", async () => {
    const findOne = vi
      .fn()
      .mockResolvedValueOnce({ id: 1 })
      .mockResolvedValueOnce(null);

    const callsign = await generateUniqueCallsign({ findOne });

    expect(callsign).toMatch(CALLSIGN_PATTERN);
    expect(findOne).toHaveBeenCalledTimes(2);
  });

  it("throws CallsignPoolExhaustedError instead of looping forever when all 900 callsigns are occupied", async () => {
    const findOne = vi.fn().mockResolvedValue({ id: 1 });

    await expect(generateUniqueCallsign({ findOne })).rejects.toBeInstanceOf(
      CallsignPoolExhaustedError,
    );
    expect(findOne).toHaveBeenCalledTimes(900);
  });
});
