// Indexing is a public-site publishing decision, never service authority.
const candidate = process.env.GIGZLK_PUBLIC_SITE_ORIGIN;
function verifiedOrigin(): string | undefined {
  if (
    !candidate ||
    process.env.GIGZLK_PUBLIC_INDEXING !== "approved" ||
    process.env.NODE_ENV !== "production"
  )
    return;
  try {
    const url = new URL(candidate);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      url.hostname === "localhost" ||
      !url.hostname.includes(".") ||
      /^\d+(\.\d+){3}$/.test(url.hostname) ||
      url.hostname.endsWith(".invalid") ||
      url.hostname.endsWith(".test")
    )
      return;
    return url.origin;
  } catch {
    return;
  }
}
export const publicOrigin = verifiedOrigin();
