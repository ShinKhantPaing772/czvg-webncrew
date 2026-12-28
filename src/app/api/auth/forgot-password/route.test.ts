import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resetPassword: vi.fn(), clearLoginAttempts: vi.fn() }));
vi.mock("@/lib/auth/password-reset", () => ({
  normalizeEmail: (email: string) => email.trim().toLowerCase(),
  requestPasswordResetOtp: vi.fn(),
  resetPassword: mocks.resetPassword,
  verifyPasswordResetOtp: vi.fn(),
}));
vi.mock("@/lib/auth/login-rate-limit", () => ({ clearLoginAttempts: mocks.clearLoginAttempts }));

import { POST } from "./route";

const reset = () => new Request("http://localhost/api/auth/forgot-password", {
  method: "POST",
  body: JSON.stringify({ action: "reset", email: " Pilot@Example.com ", otp: "123456", password: "new-password" }),
});

describe("resetting a password after too many login attempts", () => {
  beforeEach(() => { mocks.clearLoginAttempts.mockReset(); });

  it("lets the pilot log in with the new password at once", async () => {
    mocks.resetPassword.mockResolvedValue(NextResponse.json({ message: "Password reset successfully" }));
    const request = reset();
    expect((await POST(request)).status).toBe(200);
    expect(mocks.clearLoginAttempts).toHaveBeenCalledExactlyOnceWith("pilot@example.com", request);
  });

  it("keeps the login limit when the reset is refused", async () => {
    mocks.resetPassword.mockResolvedValue(NextResponse.json({ error: "Invalid OTP" }, { status: 400 }));
    expect((await POST(reset())).status).toBe(400);
    expect(mocks.clearLoginAttempts).not.toHaveBeenCalled();
  });
});
