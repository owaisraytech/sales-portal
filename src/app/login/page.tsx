import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <div className="flex min-h-screen items-center justify-center bg-forest p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-7">
        <div className="text-[22px] font-bold tracking-[-0.04em]">
          <span className="text-primary">◢</span> GDB <span className="font-normal">Operations</span>
        </div>
        <p className="muted mb-5">Private portal for GDB Landscaping and Edmonton Landscape Centre</p>
        <LoginForm next={next ?? ""} />
      </div>
    </div>
  );
}
