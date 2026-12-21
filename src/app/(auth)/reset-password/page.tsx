import { Metadata } from "next"
import { ResetPasswordForm } from "@/interface/components/auth/ResetPasswordForm"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Choose a new password",
  description: "Set a new password for your account.",
}

export default function ResetPasswordPage() {
  return <ResetPasswordForm />
}
