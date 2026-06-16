"use client";

import type { Session } from "@supabase/supabase-js";
import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import {
  AUTH_EMAIL_LABEL,
  AUTH_EMAIL_PLACEHOLDER,
  AUTH_FULL_NAME_LABEL,
  AUTH_FULL_NAME_PLACEHOLDER,
  AUTH_PASSWORD_LABEL,
  AUTH_PASSWORD_PLACEHOLDER,
  authFormClasses
} from "@/components/auth/auth-design";
import { createSupabaseBrowserClient } from "@/lib/auth/supabase-browser";
import type { SupabasePublicConfig } from "@/lib/env";

type AuthFormProps = {
  config: SupabasePublicConfig;
  mode: "login" | "signup";
};

const emailSchema = z.string().trim().email("Enter a valid email address.");
const signInInputSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password.").max(128, "Password must be 128 characters or fewer.")
});

const signUpInputSchema = z.object({
  email: emailSchema,
  fullName: z.string().trim().min(2, "Enter your full name.").max(100, "Full name must be 100 characters or fewer."),
  password: z.string()
    .min(12, "Password must be at least 12 characters.")
    .max(128, "Password must be 128 characters or fewer.")
    .regex(/[a-z]/, "Password must include a lowercase letter.")
    .regex(/[A-Z]/, "Password must include an uppercase letter.")
    .regex(/[0-9]/, "Password must include a number.")
    .regex(/[^A-Za-z0-9]/, "Password must include a symbol."),
  confirmPassword: z.string().min(1, "Confirm your password.")
}).refine((input) => input.password === input.confirmPassword, {
  message: "Passwords must match.",
  path: ["confirmPassword"]
});

const sessionSyncResponseSchema = z.object({
  ok: z.literal(true)
});

type SessionSyncPayload = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
};

async function syncSupabaseSession(accessToken: string, refreshToken: string, expiresIn: number): Promise<void> {
  const payload: SessionSyncPayload = {
    accessToken,
    refreshToken,
    expiresIn
  };

  const response = await fetch("/api/auth/session", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    credentials: "same-origin",
    body: JSON.stringify(payload)
  });

  const responsePayload: unknown = await response.json().catch(() => null);
  if (!response.ok || !sessionSyncResponseSchema.safeParse(responsePayload).success) {
    throw new Error("Could not start your secure session. Please try again.");
  }
}

async function finalizeSignedInState(router: ReturnType<typeof useRouter>, session: Session): Promise<void> {
  await syncSupabaseSession(session.access_token, session.refresh_token, session.expires_in);
  router.push("/dashboard");
  router.refresh();
}

function getAuthFailureMessage(mode: AuthFormProps["mode"]): string {
  return mode === "login" ? "Invalid email or password." : "Could not create the account. Please check the details and try again.";
}

function getUnexpectedAuthMessage(mode: AuthFormProps["mode"]): string {
  return mode === "login" ? "Could not complete sign in. Please try again." : "Could not complete sign up. Please try again.";
}

function getEmailRedirectTo(): string {
  return new URL("/auth?mode=login", window.location.origin).toString();
}

export function AuthForm({ config, mode }: AuthFormProps): JSX.Element {
  const router = useRouter();
  const supabase = useMemo(() => createSupabaseBrowserClient(config), [config]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSignUp = mode === "signup";

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    const formData = new FormData(event.currentTarget);
    const rawInput = {
      email: formData.get("email"),
      fullName: formData.get("fullName"),
      password: formData.get("password"),
      confirmPassword: formData.get("confirmPassword")
    };
    const parsed = (isSignUp ? signUpInputSchema : signInInputSchema).safeParse(rawInput);

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check your email and password.");
      return;
    }

    setIsSubmitting(true);

    try {
      if (isSignUp && "fullName" in parsed.data) {
        const signUpResult = await supabase.auth.signUp({
          email: parsed.data.email,
          password: parsed.data.password,
          options: {
            emailRedirectTo: getEmailRedirectTo(),
            data: {
              full_name: parsed.data.fullName
            }
          }
        });

        if (signUpResult.error) {
          setError(getAuthFailureMessage(mode));
          return;
        }

        if (!signUpResult.data.session) {
          setSuccess("If a new account was created, check your email to confirm it, then log in.");
          return;
        }

        await finalizeSignedInState(router, signUpResult.data.session);
        return;
      }

      const credentials = signInInputSchema.parse(parsed.data);
      const signInResult = await supabase.auth.signInWithPassword({
        email: credentials.email,
        password: credentials.password
      });

      if (signInResult.error || !signInResult.data.session) {
        setError(getAuthFailureMessage(mode));
        return;
      }

      await finalizeSignedInState(router, signInResult.data.session);
    } catch (authError) {
      const isSessionStartFailure =
        authError instanceof Error && authError.message === "Could not start your secure session. Please try again.";
      setError(isSessionStartFailure ? authError.message : getUnexpectedAuthMessage(mode));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} noValidate>
      <div className={authFormClasses.fieldGroup}>
        <label className={authFormClasses.fieldLabel} htmlFor="email">
          {AUTH_EMAIL_LABEL}
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder={AUTH_EMAIL_PLACEHOLDER}
          disabled={isSubmitting}
          className={authFormClasses.fieldInput}
          required
        />
      </div>

      {isSignUp ? (
        <div className={authFormClasses.fieldGroup}>
          <label className={authFormClasses.fieldLabel} htmlFor="fullName">
            {AUTH_FULL_NAME_LABEL}
          </label>
          <input
            id="fullName"
            name="fullName"
            type="text"
            autoComplete="name"
            placeholder={AUTH_FULL_NAME_PLACEHOLDER}
            disabled={isSubmitting}
            className={authFormClasses.fieldInput}
            required
          />
        </div>
      ) : null}

      <div className={authFormClasses.fieldGroup}>
        <label className={authFormClasses.fieldLabel} htmlFor="password">
          {AUTH_PASSWORD_LABEL}
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete={isSignUp ? "new-password" : "current-password"}
          placeholder={AUTH_PASSWORD_PLACEHOLDER}
          disabled={isSubmitting}
          className={authFormClasses.fieldInput}
          required
        />
      </div>

      {isSignUp ? (
        <div className={authFormClasses.fieldGroup}>
          <label className={authFormClasses.fieldLabel} htmlFor="confirmPassword">
            Confirm password
          </label>
          <input
            id="confirmPassword"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            placeholder="Re-enter your password"
            disabled={isSubmitting}
            className={authFormClasses.fieldInput}
            required
          />
        </div>
      ) : null}

      {error ? <p className={authFormClasses.error}>{error}</p> : null}
      {success ? <p className={authFormClasses.success}>{success}</p> : null}

      <button type="submit" disabled={isSubmitting} className={authFormClasses.primaryButton}>
        {isSubmitting ? "Please wait..." : isSignUp ? "Sign Up" : "Login"}
      </button>
    </form>
  );
}
