import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Capacitor } from "@capacitor/core";
import { lookupCompanyProfileBySlug } from "@/lib/company-subdomain-lookup";
import {
  companyCanonicalUrl,
  parseCompanySubdomainHost,
  resolveCompanySubdomain,
  type CompanySubdomainResolution,
} from "@/lib/company-subdomain";

export type CompanySubdomainState =
  | { status: "idle" }
  | { status: "pending"; label: string }
  | CompanySubdomainResolution;

function readInitialSubdomainState(): CompanySubdomainState {
  if (typeof window === "undefined") return { status: "idle" };
  if (Capacitor.isNativePlatform()) return { status: "not-tenant" };
  const parsed = parseCompanySubdomainHost(window.location.hostname);
  if (parsed.kind === "not-tenant") return { status: "not-tenant" };
  return { status: "pending", label: parsed.label };
}

const CompanySubdomainContext = createContext<CompanySubdomainState>({ status: "idle" });

export function useCompanySubdomain(): CompanySubdomainState {
  return useContext(CompanySubdomainContext);
}

export function isCompanySubdomainHomePath(pathname: string): boolean {
  const path = String(pathname || "").split("?")[0].split("#")[0];
  return path === "/" || path === "";
}

export function CompanySubdomainProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<CompanySubdomainState>(readInitialSubdomainState);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (Capacitor.isNativePlatform()) {
      setState({ status: "not-tenant" });
      return;
    }
    const parsed = parseCompanySubdomainHost(window.location.hostname);
    if (parsed.kind === "not-tenant") {
      setState({ status: "not-tenant" });
      return;
    }
    let cancelled = false;
    setState({ status: "pending", label: parsed.label });
    void resolveCompanySubdomain(window.location.hostname, lookupCompanyProfileBySlug)
      .then((result) => {
        if (!cancelled) setState(result);
      })
      .catch(() => {
        if (!cancelled) {
          setState({ status: "not-found", label: parsed.label, attemptedSlug: parsed.label });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo(() => state, [state]);
  return (
    <CompanySubdomainContext.Provider value={value}>
      {children}
    </CompanySubdomainContext.Provider>
  );
}

export function companySubdomainCanonical(state: CompanySubdomainState): string | null {
  if (state.status !== "resolved") return null;
  return companyCanonicalUrl(state.slug);
}
