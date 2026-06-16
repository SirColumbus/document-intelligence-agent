import { BrandLogo } from "@/components/brand-logo";

type SupabaseSetupPanelProps = {
  variant?: "dark" | "landing" | "auth" | "database" | "storage";
};

export function SupabaseSetupPanel({ variant = "dark" }: SupabaseSetupPanelProps): JSX.Element {
  if (variant === "auth") {
    return (
      <div className="w-full max-w-[380px]">
        <BrandLogo className="mx-auto" size="md" />
        <h1 className="mt-5 text-center text-3xl font-semibold tracking-normal text-[#f3f3f3]">
          Add Supabase keys to run protected workflows
        </h1>
        <p className="mt-3 text-center text-sm leading-6 text-[#a7a7a7]">
          Authentication is required before uploads, document libraries, extraction jobs, and audit events can be tied to a workspace owner.
        </p>
        <div className="mt-10 border border-white/15 bg-[#1a1a1a] p-4">
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-[#a7a7a7]">Required local env vars</p>
          <pre className="mt-3 overflow-auto border border-white/10 bg-[#101010] p-4 text-sm leading-6 text-[#f3f3f3]/80">
            NEXT_PUBLIC_SUPABASE_URL=&quot;https://...supabase.co&quot;{"\n"}
            NEXT_PUBLIC_SUPABASE_ANON_KEY=&quot;ey...&quot;
          </pre>
        </div>
        <p className="mt-5 text-center text-xs leading-5 text-[#a7a7a7]">
          Add them to <span className="bg-white/10 px-1.5 py-0.5 font-mono text-[#f3f3f3]">.env.local</span>, then restart <span className="bg-white/10 px-1.5 py-0.5 font-mono text-[#f3f3f3]">npm run dev</span>.
        </p>
      </div>
    );
  }

  if (variant === "landing") {
    return (
      <section className="mx-auto flex min-h-screen w-full max-w-5xl items-center px-4 py-8 md:px-8">
        <div className="w-full border border-[#161616]/15 bg-[#f8f8f1]/90 p-6 md:p-8">
          <p className="w-fit max-w-full bg-[#3DE9A0]/20 px-2 py-1.5 font-mono text-[10px] font-medium uppercase leading-6 tracking-[0.12em] text-[#35404a]/85">
            Authentication setup required
          </p>
          <h1 className="mt-5 max-w-3xl text-4xl font-black leading-none tracking-normal text-[#161616] md:text-5xl">
            Add Supabase keys to run protected workflows
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-[#161616]/64">
            Upload, library, document detail, and API routes require Supabase Auth because user ownership checks are part of the product security model.
          </p>
          <div className="mt-7 border border-[#161616]/15 bg-white p-4">
            <p className="text-xs font-bold uppercase tracking-[0.24em] text-[#161616]/45">Required local env vars</p>
            <pre className="mt-4 overflow-auto border border-[#161616] bg-[#161616] p-4 text-sm leading-6 text-[#f8f8f1]">
              NEXT_PUBLIC_SUPABASE_URL=&quot;https://...supabase.co&quot;{"\n"}
              NEXT_PUBLIC_SUPABASE_ANON_KEY=&quot;ey...&quot;
            </pre>
          </div>
          <p className="mt-5 text-sm leading-6 text-[#161616]/58">
            After adding them to <span className="bg-[#3DE9A0]/20 px-1.5 py-0.5 font-mono text-xs text-[#161616]">.env.local</span>, restart <span className="bg-[#3DE9A0]/20 px-1.5 py-0.5 font-mono text-xs text-[#161616]">npm run dev</span>.
          </p>
        </div>
      </section>
    );
  }

  if (variant === "database") {
    return (
      <section className="mx-auto w-full max-w-4xl px-4 py-8 md:px-8">
        <div className="w-full rounded-3xl border border-sky-300/20 bg-[#202020] p-6 shadow-2xl shadow-black/25 md:p-8">
          <p className="text-sm font-medium text-sky-200">Database setup required</p>
          <h1 className="mt-3 text-2xl font-semibold tracking-[-0.02em] text-white">Add a database connection before opening document operations</h1>
          <p className="mt-3 max-w-2xl text-sm leading-7 text-white/55">
            Dashboard, library, uploads, extraction state, and audit-backed document workflows require a configured Postgres database.
          </p>
          <div className="mt-6 rounded-2xl border border-white/10 bg-[#181818] p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-white/35">Required local env var</p>
            <pre className="mt-3 overflow-auto text-sm leading-6 text-white/75">
              DATABASE_URL=&quot;postgresql://...&quot;
            </pre>
          </div>
          <p className="mt-4 text-sm leading-6 text-white/45">
            Add it to <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-xs text-white/70">.env.local</span>, then restart <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-xs text-white/70">npm run dev</span>.
          </p>
        </div>
      </section>
    );
  }

  if (variant === "storage") {
    return (
      <section className="mx-auto w-full max-w-4xl px-4 py-8 md:px-8">
        <div className="w-full rounded-3xl border border-emerald-300/20 bg-[#202020] p-6 shadow-2xl shadow-black/25 md:p-8">
          <p className="text-sm font-medium text-emerald-200">Storage setup required</p>
          <h1 className="mt-3 text-2xl font-semibold tracking-[-0.02em] text-white">Add private storage before uploading documents</h1>
          <p className="mt-3 max-w-2xl text-sm leading-7 text-white/55">
            Uploads require Supabase Storage and a service role key so files can be written to a private bucket without exposing public file URLs.
          </p>
          <div className="mt-6 rounded-2xl border border-white/10 bg-[#181818] p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-white/35">Required local env vars</p>
            <pre className="mt-3 overflow-auto text-sm leading-6 text-white/75">
              SUPABASE_SERVICE_ROLE_KEY=&quot;ey...&quot;{"\n"}
              SUPABASE_STORAGE_BUCKET=&quot;documents&quot;
            </pre>
          </div>
          <p className="mt-4 text-sm leading-6 text-white/45">
            Add them to <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-xs text-white/70">.env.local</span>, then restart <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-xs text-white/70">npm run dev</span>.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto w-full max-w-4xl px-4 py-8 md:px-8">
      <div className="w-full rounded-3xl border border-amber-300/20 bg-[#202020] p-6 shadow-2xl shadow-black/25 md:p-8">
        <p className="text-sm font-medium text-amber-200">Authentication setup required</p>
        <h1 className="mt-3 text-2xl font-semibold tracking-[-0.02em] text-white">Add Supabase keys to run protected workflows</h1>
        <p className="mt-3 max-w-2xl text-sm leading-7 text-white/55">
          Upload, library, document detail, and API routes require Supabase Auth because user ownership checks are part of the product security model.
        </p>
        <div className="mt-6 rounded-2xl border border-white/10 bg-[#181818] p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-white/35">Required local env vars</p>
          <pre className="mt-3 overflow-auto text-sm leading-6 text-white/75">
            NEXT_PUBLIC_SUPABASE_URL=&quot;https://...supabase.co&quot;{"\n"}
            NEXT_PUBLIC_SUPABASE_ANON_KEY=&quot;ey...&quot;
          </pre>
        </div>
        <p className="mt-4 text-sm leading-6 text-white/45">
          After adding them to <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-xs text-white/70">.env.local</span>, restart <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-xs text-white/70">npm run dev</span>.
        </p>
      </div>
    </section>
  );
}
