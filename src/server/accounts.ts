import "server-only";
import { appUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { hashToken, newToken } from "@/lib/auth/tokens";
import { sendMail } from "@/lib/mailer";
import { ValidationError } from "./errors";

const RESET_TTL_MS = 1000 * 60 * 60; // 1 hour

let dummy: Promise<string> | undefined;
/** A real bcrypt hash to compare against when the email is unknown. */
function dummyHash() {
  dummy ??= hashPassword("not-a-real-password");
  return dummy;
}

export function normaliseEmail(email: string) {
  return email.trim().toLowerCase();
}

/** Creates the shared account, its first user and both closets in one transaction. */
export async function registerAccount(email: string, password: string) {
  const normalised = normaliseEmail(email);
  const existing = await db.user.findUnique({ where: { email: normalised } });
  if (existing) throw new ValidationError("An account with this email already exists.");
  const passwordHash = await hashPassword(password);

  return db.$transaction(async (tx) => {
    const account = await tx.account.create({ data: {} });
    await tx.closet.createMany({
      data: [
        { accountId: account.id, ownerType: "HIS", name: "His closet" },
        { accountId: account.id, ownerType: "HER", name: "Her closet" },
      ],
    });
    return tx.user.create({ data: { email: normalised, passwordHash, accountId: account.id } });
  });
}

/** Returns the user on success, null otherwise. Always runs bcrypt to keep timing flat. */
export async function authenticate(email: string, password: string) {
  const user = await db.user.findUnique({ where: { email: normaliseEmail(email) } });
  const ok = await verifyPassword(password, user?.passwordHash ?? (await dummyHash()));
  return user && ok ? user : null;
}

/** Emails a one-hour reset link. Silent when the email is unknown (no account enumeration). */
export async function requestPasswordReset(email: string) {
  const user = await db.user.findUnique({ where: { email: normaliseEmail(email) } });
  if (!user) return;
  const token = newToken();
  await db.passwordResetToken.create({
    data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_TTL_MS) },
  });
  const link = `${appUrl()}/reset-password?token=${token}`;
  await sendMail({
    to: user.email,
    subject: "Reset your password for the hanger",
    text: `Someone asked to reset the password for your account on the hanger.\n\nReset it here (link valid for 1 hour):\n${link}\n\nIf this was not you, ignore this email.`,
  });
}

/** Consumes a reset token, sets the new password and signs out every existing session. */
export async function resetPassword(token: string, newPassword: string) {
  const record = await db.passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!record || record.usedAt || record.expiresAt < new Date()) {
    throw new ValidationError("This reset link is invalid or has expired.");
  }
  const passwordHash = await hashPassword(newPassword);
  await db.$transaction([
    db.user.update({ where: { id: record.userId }, data: { passwordHash } }),
    db.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    db.session.deleteMany({ where: { userId: record.userId } }),
  ]);
  return record.userId;
}
