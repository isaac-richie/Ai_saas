import { notFound } from "next/navigation"
import { CorrectionPreview } from "./CorrectionPreview"

export const metadata = { title: "Corrected take preview" }

/** Local-only preview of "Request a corrected take" with image and video attachments; never served in production. */
export default function DevCorrectionPage() {
  if (process.env.NODE_ENV === "production") notFound()
  return <CorrectionPreview />
}
