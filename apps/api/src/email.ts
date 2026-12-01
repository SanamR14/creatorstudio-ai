export async function sendVerificationEmail(
  email: string,
  verificationUrl: string
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;

  if (!apiKey || !from) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Email service is not configured");
    }

    console.log("LOCAL verification link:");
    console.log(verificationUrl);
    return;
  }

  const response = await fetch(
    "https://api.resend.com/emails",
    {
      method: "POST",

      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },

      body: JSON.stringify({
        from,
        to: [email],
        subject: "Verify your CreatorStudio AI account",

        text: `Welcome to CreatorStudio AI!

Verify your email address and claim your
100 free credits.

${verificationUrl}

If you did not create this account,
you can ignore this email.`,
      }),

      signal: AbortSignal.timeout(15000),
    }
  );

  if (!response.ok) {
    console.error(
      "Email delivery failed:",
      response.status
    );

    throw new Error("Unable to send verification email");
  }
}