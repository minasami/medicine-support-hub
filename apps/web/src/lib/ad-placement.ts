/** Deny by default. New routes must never silently inherit advertising. */
export function allowsAndroidBanner(path: string, publicPage: boolean, search = "", hash = "") {
  return publicPage && (path === "/about" || path === "/manifesto") && !search && !hash;
}
