import "server-only";

type Mail = { to: string; subject: string; text: string; html?: string };

/**
 * Sends transactional email through Resend when RESEND_API_KEY is set.
 * Without a key (local dev) the message is printed to the server log instead.
 */
export async function sendMail(mail: Mail): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (process.env.NODE_ENV === "production") {
      console.error("[mailer] RESEND_API_KEY is not set; email to %s was not sent.", mail.to);
      return;
    }
    console.info("\n[mailer:dev] To: %s\nSubject: %s\n\n%s\n", mail.to, mail.subject, mail.text);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.MAIL_FROM ?? "The Hanger <onboarding@resend.dev>",
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    }),
  });
  if (!res.ok) console.error("[mailer] Resend responded %d: %s", res.status, await res.text());
}
