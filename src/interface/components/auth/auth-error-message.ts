export function humanizeAuthError(input?: string | null): string {
  const message = (input || "").trim()
  if (!message) return "Something went wrong. Please try again."

  const lower = message.toLowerCase()

  if (
    lower.includes("password should contain at least one character")
    || lower.includes("password should contain")
  ) {
    return "Use at least 8 characters with an uppercase letter, lowercase letter, and number."
  }

  if (lower.includes("invalid login credentials")) {
    return "Email or password is incorrect."
  }

  if (lower.includes("email not confirmed")) {
    return "Please verify your email before signing in."
  }

  if (lower.includes("user already registered")) {
    return "This email is already registered. Try signing in instead."
  }

  if (lower.includes("otp") && lower.includes("expired")) {
    return "This code has expired. Ask for a new one."
  }

  if (lower.includes("invalid otp") || lower.includes("token has expired")) {
    return "That code isn't right. Check it, or ask for a new one."
  }

  if (lower.includes("signups not allowed")) {
    return "We couldn't send a code to that email. Check the spelling, or create an account."
  }

  if (lower.includes("rate limit") || lower.includes("too many requests")) {
    return "Too many attempts. Please wait a moment and try again."
  }

  // Browsers word a lost connection differently: Chrome, Safari and the server in turn.
  if (["network", "failed to fetch", "load failed", "fetch failed"].some((words) => lower.includes(words))) {
    return "We couldn't connect. Check your internet and try again."
  }

  return message
}

