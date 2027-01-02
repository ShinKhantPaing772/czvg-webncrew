import { NextResponse } from "next/server";
import {
  normalizeEmail,
  requestPasswordResetOtp,
  resetPassword,
  verifyPasswordResetOtp,
} from "@/lib/auth/password-reset";
import { clearLoginAttempts } from "@/lib/auth/login-rate-limit";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const email = normalizeEmail(body.email);

    if (!email) {
      return NextResponse.json({ error: "Email is required" }, { status: 400 });
    }

    switch (body.action) {
      case "request":
        return requestPasswordResetOtp(email);
      case "verify":
        return verifyPasswordResetOtp(email, body.otp);
      case "reset": {
        const response = await resetPassword(email, body.otp, body.password);
        // Too many wrong passwords must not block the new one.
        if (response.ok) await clearLoginAttempts(email, request);
        return response;
      }
      default:
        return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }
  } catch (error) {
    console.error("Forgot password error:", error);
    return NextResponse.json({ error: "An error occurred" }, { status: 500 });
  }
}
