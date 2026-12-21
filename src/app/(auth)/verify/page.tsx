import { Metadata } from "next"
import { VerifyOtpForm } from "@/interface/components/auth/VerifyOtpForm"
import { redirect } from "next/navigation"
import { sanitizeNextPath } from "@/core/utils/security/safe-redirect"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Enter your code",
  description: "Enter the code we emailed you.",
}

export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; next?: string; mode?: string }>
}) {
  const params = await searchParams
  const email = params.email?.trim().toLowerCase()

  if (!email) {
    redirect("/login")
  }

  // The link can be edited, so never forward anyone to another site after they sign in.
  const nextPath = sanitizeNextPath(params.next, "/dashboard")
  const mode = params.mode === "signup" ? "signup" : "signin"

  return <VerifyOtpForm email={email} nextPath={nextPath} mode={mode} />
}

