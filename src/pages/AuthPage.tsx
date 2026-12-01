import React, { useState } from "react";
import { Navigate } from "react-router-dom";
import { Film, Loader2, Mail, Lock } from "lucide-react";
import { toast } from "sonner";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/primitives";

type AuthMode = "signin" | "signup" | "forgot";

export function AuthPage() {
  const { user, loading } = useAuth();
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (!loading && user) {
    return <Navigate to="/" replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseConfigured) {
      toast.error("Configure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env first.");
      return;
    }

    setSubmitting(true);
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        toast.success("Signed in successfully");
      } else if (mode === "signup") {
        const { error } = await supabase.auth.signUp({ email, password });
        if (error) throw error;
        toast.success("Account created! Check your email to confirm if verification is enabled.");
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/auth`,
        });
        if (error) throw error;
        toast.success("Password reset email sent.");
        setMode("signin");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!isSupabaseConfigured) {
      toast.error("Supabase is not configured.");
      return;
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin },
    });
    if (error) {
      if (error.message.toLowerCase().includes("provider is not enabled")) {
        toast.error(
          "Google sign-in is not enabled in Supabase Auth yet. Use Email/Password sign-up below, or enable Google in Supabase Dashboard → Authentication → Providers."
        );
      } else {
        toast.error(error.message);
      }
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="h-12 w-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Film className="h-6 w-6" />
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-zinc-100">
            CineSentinel
          </h1>
          <p className="text-sm text-zinc-400">
            Star Cineplex Bangladesh · Real-Time Ticket Availability Monitor
          </p>
        </div>

        <Card className="border-zinc-800 bg-zinc-900/80">
          <CardHeader>
            <CardTitle>
              {mode === "signin"
                ? "Sign in to your monitor"
                : mode === "signup"
                ? "Create your account"
                : "Reset password"}
            </CardTitle>
            <CardDescription>
              {mode === "signin"
                ? "Track Avengers: Doomsday and get instant alerts when tickets go live."
                : mode === "signup"
                ? "Your Avengers: Doomsday monitor is automatically provisioned on signup."
                : "Enter your email to receive a password reset link."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Email</label>
                <div className="relative">
                  <Mail className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                  <Input
                    type="email"
                    required
                    placeholder="you@example.com"
                    className="pl-9"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              </div>

              {mode !== "forgot" && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Password</label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                    <Input
                      type="password"
                      required
                      minLength={6}
                      placeholder="••••••••"
                      className="pl-9"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {mode === "signin"
                  ? "Sign In"
                  : mode === "signup"
                  ? "Create Account"
                  : "Send Reset Link"}
              </Button>
            </form>

            {mode !== "forgot" && import.meta.env.VITE_ENABLE_GOOGLE_AUTH === "true" && (
              <>
                <div className="relative flex items-center py-1">
                  <div className="flex-grow border-t border-zinc-800" />
                  <span className="mx-3 text-xs text-zinc-500">or</span>
                  <div className="flex-grow border-t border-zinc-800" />
                </div>

                <Button type="button" variant="outline" className="w-full" onClick={handleGoogleSignIn}>
                  Continue with Google
                </Button>
              </>
            )}

            <div className="flex items-center justify-between pt-2 text-xs text-zinc-400">
              {mode === "signin" ? (
                <>
                  <button type="button" onClick={() => setMode("signup")} className="hover:text-zinc-200">
                    Need an account? Sign up
                  </button>
                  <button type="button" onClick={() => setMode("forgot")} className="hover:text-zinc-200">
                    Forgot password?
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setMode("signin")} className="hover:text-zinc-200">
                  Back to sign in
                </button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
