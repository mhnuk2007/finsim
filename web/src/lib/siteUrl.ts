/** The public website, without a slash at its end. */
export const PUBLIC_SITE_URL = (
  import.meta.env.VITE_SITE_URL || "https://finsim.mhnuk2007.tech"
).replace(/\/+$/, "");
