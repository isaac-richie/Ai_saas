import { LoginForm } from "@/interface/components/auth/LoginForm";
import { sanitizeNextPath } from "@/core/utils/security/safe-redirect";
import { Metadata } from "next";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
    title: "Sign in",
    description: "Sign in to your Visiowave studio.",
};

export default async function LoginPage({
    searchParams,
}: {
    searchParams?: Promise<{ next?: string | string[] }>;
}) {
    const resolved = await searchParams;
    const nextValue = Array.isArray(resolved?.next) ? resolved?.next[0] : resolved?.next;
    const nextPath = sanitizeNextPath(nextValue, "/dashboard");
    return <LoginForm nextPath={nextPath} />;
}
