// Next awaits register before serving requests. Keep Node-only host loading out
// of Edge/client bundles and leave production/unconfigured startup untouched.
export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NODE_ENV === "development"
  ) {
    const { startLocalBff } = await import("./server/auth/local-startup.ts");
    await startLocalBff();
  }
}
