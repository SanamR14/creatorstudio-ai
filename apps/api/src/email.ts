
export async function sendVerificationEmail(
  email: string,
  verificationUrl: string
): Promise<void> {

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  const prod = process.env.NODE_ENV === "production";

  console.log("Email service triggered", {
    production: prod,
    apiKeyConfigured: Boolean(apiKey),
    senderConfigured: Boolean(from)
  });

  if (!apiKey || !from) {
    if (prod) {
      throw new Error("Email service is not configured");
    }

    console.log("LOCAL verification link:", verificationUrl);
    return;
  }

  console.log("Sending verification email via Resend...");

  const response = await fetch(
    "https://api.resend.com/emails",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from,
        to: [email],
        subject: "Verify your CreatorStudio AI account",
        html: `
          <h2>Welcome to CreatorStudio AI!</h2>

          <p>Thank you for creating your account.</p>

          <p>Verify your email address to claim your
          100 free credits.</p>

          <a href="${verificationUrl}"
             style="
               background-color: #6366f1;
               color: white;
               padding: 12px 24px;
               text-decoration: none;
               border-radius: 6px;
               display: inline-block;
             ">
            Verify Email
          </a>

          <p>This verification link expires in 24 hours.</p>

          <p>If you did not create this account,
          please ignore this email.</p>
        `
      }),
      signal: AbortSignal.timeout(15000)
    }
  );

  const result = await response.json() as {
    id?: string;
    name?: string;
    message?: string;
  };

  console.log("Resend API response:", {
    status: response.status,
    id: result.id,
    error: result.name
  });

  if (!response.ok) {
    throw new Error(
      `Resend email delivery failed: ${response.status} ${result.name || ""}`
    );
  }

  console.log("Verification email sent successfully", {
    emailId: result.id
  });
}
